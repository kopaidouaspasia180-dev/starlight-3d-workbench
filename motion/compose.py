# Starlight project -> isolated Blender document. Only local templates execute.
import struct,re,bpy,sys,os,json,math,subprocess,shutil
from mathutils import Vector,Quaternion
from mathutils.bvhtree import BVHTree
from bpy_extras.object_utils import world_to_camera_view
base=sys.argv[sys.argv.index('--')+1]
D=json.load(open(base+'.json'))
op=D['op']
def xyz(v):return Vector((v[0],-v[2],v[1]))
def activate(o):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active=o
bpy.ops.wm.read_factory_settings(use_empty=True)
s=bpy.context.scene
s.render.engine='CYCLES'
s.cycles.samples=D['samples']
s.cycles.use_denoising=True
# Prefer Apple Metal when Blender exposes it, keep CPU rendering available.
try:
    prefs=bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type='METAL'
    prefs.refresh_devices()
    if any(dev.type=='METAL' for dev in prefs.devices):
        for dev in prefs.devices:dev.use=dev.type=='METAL'
        s.cycles.device='GPU'
except (TypeError,RuntimeError,AttributeError,KeyError):
    s.cycles.device='CPU'
s.render.resolution_x,s.render.resolution_y=D['size']
s.render.resolution_percentage=100
s.render.fps=round(D['fps'])
s.render.fps_base=s.render.fps/D['fps']
s.frame_start=1;s.frame_end=D['count']
s.world=bpy.data.worlds.new('Workshop')
s.world.color=(.36,.39,.45)
roots={};groups={};arms={};issues=[];bound=0
def transform(o,i):
    o.location=xyz(i['position'])
    o.rotation_mode='YZX'
    o.rotation_euler=[math.radians(x) for x in xyz(i['rotation'])]
    a,b,c=i['scale'];o.scale=(a,c,b)
def color(m,i):
    m.use_nodes=True
    b=m.node_tree.nodes.get('Principled BSDF')
    if not b:return
    col=tuple((int(i['color'][k:k+2],16)/255)**2.2 for k in (1,3,5))+(1,)
    b.inputs['Base Color'].default_value=col
    b.inputs['Metallic'].default_value=i['metalness']
    b.inputs['Roughness'].default_value=i['roughness']
    b.inputs['Alpha'].default_value=i['opacity']
def add(i):
    uid=i['id'];kind=i['type']
    root=bpy.data.objects.new(i.get('name',uid),None)
    s.collection.objects.link(root)
    root['sl_id']=uid;roots[uid]=root
    if kind=='model':
        before=set(s.objects)
        bpy.ops.import_scene.gltf(filepath=i['path'])
        bpy.context.view_layer.update()
        objects=set(s.objects)-before
        if any(o.type=='ARMATURE' for o in objects):arms[uid]=next(o for o in objects if o.type=='ARMATURE')
        for o in objects:
            if o.type in ['LIGHT','CAMERA']:o.hide_render=True
        top=[o for o in objects if o.parent not in objects]
        corners=[o.matrix_world@Vector(c) for o in objects if o.type=='MESH' for c in o.bound_box]
        offset=Vector((0,0,0))
        if i.get('grounded') and corners:
            lo,hi=[Vector([func(p[k] for p in corners) for k in range(3)]) for func in [min,max]]
            offset=(lo+hi)*.5;offset.z=lo.z
        for o in top:o.location-=offset;o.parent=root
    else:
        a,b,c=i['size']
        mesh=bpy.ops.mesh
        if kind=='cylinder':mesh.primitive_cylinder_add(vertices=48,radius=a/2,depth=b)
        elif kind=='sphere':mesh.primitive_uv_sphere_add(radius=a/2)
        elif kind=='cone':mesh.primitive_cone_add(radius1=a/2,depth=b)
        elif kind=='torus':mesh.primitive_torus_add(major_radius=max(.001,(a-min(b,a/2))/2),minor_radius=min(b,a/2)/2)
        elif kind=='capsule':
            mesh.primitive_uv_sphere_add(radius=a/2)
            for v in bpy.context.object.data.vertices:v.co.z+=math.copysign(max(0,b-a)/2,v.co.z)
        else:
            mesh.primitive_cube_add()
            bpy.context.object.dimensions=(a,c,.004 if kind=='plane' else b)
            bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
        o=bpy.context.object;o.parent=root;objects={o}
    groups[uid]=[o for o in objects if o.type=='MESH']
    for o in groups[uid]:
        if kind!='model' or i.get('paint'):
            m=bpy.data.materials.new('Surface');color(m,i)
            o.data.materials.clear();o.data.materials.append(m)
        if i.get('bevel'):
            mod=o.modifiers.new('Edge finish','BEVEL');mod.width=i['bevel'];mod.segments=3
        if i.get('reduce',1)<1:
            mod=o.modifiers.new('Reduce','DECIMATE');mod.ratio=i['reduce']
    transform(root,i)
    for key in i['keys']:
        transform(root,key)
        for path in ['location','rotation_euler','scale']:root.keyframe_insert(data_path=path,frame=key['frame']+1)
    if i.get('physics'):
        bpy.context.view_layer.update()
        pts=[root.matrix_world.inverted()@o.matrix_world@Vector(c) for o in groups[uid] for c in o.bound_box]
        if not pts:raise RuntimeError('碰撞物没有网格')
        lo,hi=[Vector([func(p[k] for p in pts) for k in range(3)]) for func in [min,max]]
        bpy.ops.mesh.primitive_cube_add()
        proxy=bpy.context.object;proxy.name='Collision '+uid
        proxy.location=root.matrix_world@((lo+hi)/2);proxy.rotation_euler=root.rotation_euler.copy()
        proxy.scale=[max(.002,(hi[k]-lo[k])*root.scale[k]*.5) for k in range(3)]
        bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
        proxy.hide_render=True;proxy.display_type='WIRE'
        bpy.ops.rigidbody.object_add()
        rb=proxy.rigid_body;rb.collision_shape='BOX';rb.mass=i['mass'];rb.friction=i['friction'];rb.restitution=i['bounce']
        rb.use_margin=True;rb.collision_margin=.001
        if i['physics']=='passive':rb.type='PASSIVE'
        else:
            if i['release']>0:
                rb.kinematic=True;rb.keyframe_insert('kinematic',frame=i['release'])
                rb.kinematic=False;rb.keyframe_insert('kinematic',frame=i['release']+1)
        root.parent=proxy;root.matrix_parent_inverse=proxy.matrix_world.inverted()
    return root
for item in D['items']:add(item)
if s.rigidbody_world:
    s.rigidbody_world.point_cache.frame_end=s.frame_end
    s.rigidbody_world.substeps_per_frame=12
    s.rigidbody_world.solver_iterations=25
    bpy.ops.mesh.primitive_cube_add(location=(0,0,-.05))
    floor=bpy.context.object;floor.dimensions=(300,300,.1)
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    floor.hide_render=True;floor.display_type='WIRE'
    bpy.ops.rigidbody.object_add();floor.rigid_body.type='PASSIVE';floor.rigid_body.collision_shape='BOX'
# Place light panels inside the building, below roof beams.
top=max([v.z for i in D['items'] if not i.get('grounded') and i['type']=='model' for o in groups[i['id']] for c in o.bound_box for v in [o.matrix_world@Vector(c)]] or [6])
height=max(2.5,min(top-.85,8))
for x in [-5,0,5]:
    for y in [-3,3]:
        bpy.ops.object.light_add(type='AREA',location=(x,y,height))
        l=bpy.context.object.data;l.energy=940*D['light'];l.size=4.5
bpy.ops.object.camera_add()
cam=s.camera=bpy.context.object
cam.data.sensor_fit='VERTICAL';cam.data.clip_start=.02;cam.data.clip_end=2000
def setcam(c):
    cam.location=xyz(c['position'])
    cam.rotation_euler=(xyz(c['target'])-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.lens=cam.data.sensor_height/(2*math.tan(math.radians(c['fov'])/2))
    cam['distance']=(cam.location-xyz(c['target'])).length
setcam(D['camera'])
for k in D['camKeys']:
    setcam(k)
    for prop in ['location','rotation_euler']:cam.keyframe_insert(data_path=prop,frame=k['frame']+1)
    cam.data.keyframe_insert(data_path='lens',frame=k['frame']+1)
# Match humanoid bones by VRM humanoid index when available, then by common rig names.
uid=D.get('performer')
samples=D.get('poses',[])
if uid and samples:
    arm=arms.get(uid)
    if not arm:raise RuntimeError('所选角色没有可用的骨骼')
    import re
    def norm(name):return re.sub('[^a-z0-9]','',name.lower().replace('mixamorig','').replace('j_bip_',''))
    byname={norm(b.name):b for b in arm.pose.bones}
    # VRM 1.0 stores the actual rig names through the glTF node index.
    src=next(i['path'] for i in D['items'] if i['id']==uid)
    with open(src,'rb') as stream:
        if stream.read(4)==b'glTF':
            stream.seek(12)
            length=struct.unpack('<I',stream.read(4))[0]
            if stream.read(4)==b'JSON' and length<32000000:
                meta=json.loads(stream.read(length))
                bones=meta.get('extensions',{}).get('VRMC_vrm',{}).get('humanoid',{}).get('humanBones',{})
                for name,v in bones.items():
                    node=meta['nodes'][v['node']].get('name','')
                    if node in arm.pose.bones:byname[name.lower()]=arm.pose.bones[node]
    matches=[]
    for n,side in enumerate(['left','right']):
        for part,a,short in [('upperarm',4+3*n,'arm'),('lowerarm',5+3*n,'forearm'),('upperleg',10+3*n,'upleg'),('lowerleg',11+3*n,'leg')]:
            opts=[side+part,side+short,side[0]+part,part+side[0],side[0]+short,short+side[0]]
            b=next((byname[k] for k in opts if k in byname),None)
            if b:matches.append((b,a))
    bound=len(matches)
    if not bound:raise RuntimeError('未匹配标准人体骨骼，请先绑定或调整骨骼名')
    previous={}
    for sample in samples:
        f=sample['frame']+1
        if f>s.frame_end:break
        s.frame_set(f)
        pts=[Vector(p[:3]) for p in sample['points']]
        for b,a in matches:
            direction=pts[a+1]-pts[a]
            if direction.length<.01:continue
            v=arm.matrix_world.to_3x3().inverted()@(cam.matrix_world.to_quaternion()@direction)
            b.rotation_mode='QUATERNION'
            b.rotation_quaternion=Quaternion()
            bpy.context.view_layer.update()
            b.rotation_quaternion=Vector((0,1,0)).rotation_difference(b.matrix.to_quaternion().inverted()@v)
            if b.name in previous:b.rotation_quaternion.make_compatible(previous[b.name])
            previous[b.name]=b.rotation_quaternion.copy()
            b.keyframe_insert(data_path='rotation_quaternion',frame=f)
    s.frame_set(1)
for i in D['items']:
    if i.get('grip') in arms:
        hand=next((b for b in arms[i['grip']].pose.bones if re.search(r'(right|_r_).*hand|hand[._]r$',b.name,re.I)),None)
        if i['grip']==uid and samples:hand=byname.get('righthand',hand)
        if hand:
            con=roots[i['id']].constraints.new('CHILD_OF')
            con.target=arms[i['grip']];con.subtarget=hand.name
            con.inverse_matrix=(con.target.matrix_world@hand.matrix).inverted()
            for f,val in [(i['grab']-1,0),(i['grab'],1),(i['drop']-1,1),(i['drop'],0)]:
                con.influence=val;con.keyframe_insert('influence',frame=f+1)
        else:issues.append('找不到右手骨骼')
for obj in list(bpy.data.objects)+[cam.data]:
    ad=obj.animation_data
    if ad and ad.action:
        for layer in ad.action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for fc in bag.fcurves:
                        for point in fc.keyframe_points:point.interpolation='LINEAR'
s.frame_set(1)
if op=='movie' and D.get('automatic'):
    data={i['id']:i for i in D['items']}
    moving={k for k,i in data.items() if i.get('keys') or i.get('physics')=='active' or i.get('grip') or k==uid}
    for item in data.values():
        if item.get('grip') and item['grip'] not in arms:issues.append('抓握角色缺少骨架')
    probes={1+round((s.frame_end-1)*j/16) for j in range(17)}
    for item in [*data.values(),dict(keys=D['camKeys'])]:
        probes.update(k['frame']+1 for k in item['keys'])
        probes.update(item[k]+1 for k in ['grab','drop','release'] if k in item)
    def box_overlap(x,y):
        # Separating axis test handles containment and aligned faces missed by triangle contact.
        def basis(key):
            o=groups[key][0].evaluated_get(dg)
            axes=[o.matrix_world.to_3x3().col[j].normalized() for j in range(3)]
            pts=[o.matrix_world@Vector(c) for c in o.bound_box]
            return axes,pts
        a,p=basis(x);b,q=basis(y)
        for axis in a+b+[i.cross(j) for i in a for j in b]:
            if axis.length<1e-6:continue
            axis.normalize()
            l=[v.dot(axis) for v in p];r=[v.dot(axis) for v in q]
            if min(max(l),max(r))-max(min(l),min(r))<.01:return False
        return True
    for f in range(1,s.frame_end+1):
        if f not in probes and not s.rigidbody_world:continue
        s.frame_set(f)
        if f not in probes:continue
        dg=bpy.context.evaluated_depsgraph_get()
        bounds={};trees={};seen=False
        def tree(obj):
            if obj not in trees:
                o=obj.evaluated_get(dg);m=o.to_mesh()
                trees[obj]=BVHTree.FromPolygons([o.matrix_world@v.co for v in m.vertices],[list(p.vertices) for p in m.polygons])
                o.to_mesh_clear()
            return trees[obj]
        for key,meshes in groups.items():
            pts=[o.matrix_world@Vector(c) for obj in meshes for o in [obj.evaluated_get(dg)] for c in o.bound_box]
            if not pts:raise RuntimeError(data[key]['name']+' 没有可见网格')
            screen=[world_to_camera_view(s,cam,p) for p in pts]
            if max(p.z for p in screen)>0 and all(max(p[k] for p in screen)>0 and min(p[k] for p in screen)<1 for k in [0,1]):seen=True
            bounds[key]=[[fn(p[k] for p in pts) for k in range(3)] for fn in [min,max]]
        if not seen:issues.append('第 %d 帧物件全部离开画面'%f)
        for a,(lo,hi) in bounds.items():
            for b,(l,h) in bounds.items():
                if a>=b or (a not in moving and b not in moving):continue
                if any(data[x].get('grip')==y and data[x]['grab']<=f-1<=data[x]['drop'] for x,y in [(a,b),(b,a)]):continue
                if any(min(hi[k],h[k])-max(lo[k],l[k])<.01 for k in range(3)):continue
                boxes=data[a]['type']==data[b]['type']=='box' and not (data[a].get('bevel') or data[b].get('bevel'))
                if (box_overlap(a,b) if boxes else any(tree(x).overlap(tree(y)) for x in groups[a] for y in groups[b])):issues.append('第 %d 帧 '%f+data[a]['name']+' 与 '+data[b]['name']+' 相交，请检查轨迹')
        if issues:break
    json.dump(dict(samples=len(probes),errorCount=len(issues),errors=issues[:5]),open(base+'.audit.json','w'))
    if issues:raise RuntimeError(issues[0])
    s.frame_set(1)
if op in ('preview','audit','tune'):
    for f in range(1,D['frame']+2):s.frame_set(f)
    dg=bpy.context.evaluated_depsgraph_get()
    bounds={}
    for key,meshes in groups.items():
        if not meshes:continue
        points=[o.matrix_world@Vector(c) for obj in meshes for o in [obj.evaluated_get(dg)] for c in o.bound_box]
        low,high=[Vector([func(p[k] for p in points) for k in range(3)]) for func in [min,max]]
        screen=[world_to_camera_view(s,cam,p) for p in points]
        bounds[key]=[list(low),list(high),[min(p.x for p in screen),1-max(p.y for p in screen),max(p.x for p in screen),1-min(p.y for p in screen)]]
    if op=='audit':
        trees={}
        def tree(obj):
            if obj not in trees:
                o=obj.evaluated_get(dg);m=o.to_mesh()
                trees[obj]=BVHTree.FromPolygons([o.matrix_world@v.co for v in m.vertices],[list(p.vertices) for p in m.polygons])
                o.to_mesh_clear()
            return trees[obj]
        for a,(lo,hi,_) in bounds.items():
            for b,(l,h,_) in bounds.items():
                if a>=b or any(min(hi[k],h[k])-max(lo[k],l[k])<.002 for k in range(3)):continue
                if any(tree(x).overlap(tree(y)) for x in groups[a] for y in groups[b]):issues.append(a+' ↔ '+b+' 网格相交')
    json.dump(dict(issues=issues,bounds=bounds,bones=bound),open(base+'.report','w'))
    s.render.image_settings.file_format='JPEG'
    s.render.filepath=base+'.jpg'
    bpy.ops.render.render(write_still=True)
else:
    if s.rigidbody_world and op in ('ue','save'):
        bpy.ops.ptcache.bake_all(bake=True)
    bpy.ops.wm.save_as_mainfile(filepath=base+'.blend')
    if op=='ue':
        bpy.ops.export_scene.fbx(filepath=base+'.fbx',axis_forward='-Y',axis_up='Z',add_leaf_bones=False,bake_anim=True,bake_anim_use_all_actions=False,bake_anim_use_nla_strips=False,bake_anim_simplify_factor=0,path_mode='COPY',embed_textures=True)
    if op=='movie':
        s.render.image_settings.file_format='PNG'
        s.render.filepath=base+'.png'
        cmd=[D['ffmpeg'],'-v','error','-nostdin','-n','-f','image2pipe','-framerate',str(D['fps']),'-vcodec','png','-i','-']
        if D.get('audio'):cmd+=['-i',D['audio'],'-map','0:v','-map','1:a:0?','-c:a','aac','-t',str(s.frame_end/D['fps'])]
        cmd+=['-c:v','libx264','-pix_fmt','yuv420p','-crf','17','-movflags','+faststart',base+'.mp4']
        proc=subprocess.Popen(cmd,stdin=subprocess.PIPE)
        try:
            for f in range(1,s.frame_end+1):
                if shutil.disk_usage(os.path.dirname(base)).free<1500*1024**2:raise RuntimeError('可用空间不足')
                s.frame_set(f);bpy.ops.render.render(write_still=True)
                with open(s.render.filepath,'rb') as stream:shutil.copyfileobj(stream,proc.stdin)
                with open(base+'.progress','w') as fp:fp.write(str(f))
        finally:
            proc.stdin.close();code=proc.wait()
            if os.path.isfile(s.render.filepath):os.unlink(s.render.filepath)
        if code:raise RuntimeError('FFmpeg 编码失败')

