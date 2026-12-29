"""Art direction for the workshop lesson. Only operates on the job's Blender copy."""
import bpy as b
import numpy as np
from mathutils import Vector

def texture(name,rgb):
    h,w=rgb.shape[:2]
    img=b.data.images.new(name,w,h,alpha=False)
    rgba=np.ones((h,w,4),dtype='f')
    rgba[:,:,:3]=np.clip(rgb,0,1)
    img.pixels.foreach_set(rgba.ravel())
    img.update()
    img.pack()
    return img

def surface(mat,img,rough,metal=0):
    tree=mat.node_tree
    tree.nodes.clear()
    tex=tree.nodes.new('ShaderNodeTexImage')
    tex.image=img
    skin=tree.nodes.new('ShaderNodeBsdfPrincipled')
    skin.inputs['Roughness'].default_value=rough
    skin.inputs['Metallic'].default_value=metal
    tree.links.new(tex.outputs['Color'],skin.inputs['Base Color'])
    tree.links.new(skin.outputs[0],tree.nodes.new('ShaderNodeOutputMaterial').inputs['Surface'])
    mat['lesson_map']=img.name

def costume(people,edits):
    for i,(rig,body,hat,bind,mats) in enumerate(people):
        if body.data.users>1:
            # Stock workers are linked mesh instances. A per-actor slot must be independent.
            body.data=body.data.copy()
        if body.get('cast_source'):
            # A GLB may carry unlit shaders. Keep its actual colours but restore scene lighting.
            for mat in body.data.materials:
                tex=next((n.image for n in mat.node_tree.nodes if n.type=='TEX_IMAGE' and n.image and n.image.colorspace_settings.name=='sRGB'),None)
                if not tex:raise ValueError('缺少人物基础色贴图 '+mat.name)
                surface(mat,tex,.73)
            # The known crew GLB contains the hard hat as part of the head.
            # Don't hide the extra cap on unrecognized bare-headed casts.
            if body.get('integrated_helmet'):
                hat['built_in_shell']=True
                hat.hide_render=True
                hat.hide_viewport=True
        color=edits.get(('far' if i else 'near')+'Coat',i)
        if color:
            # Tint only the navy fabric of the stock spotter. Preserve skin, gloves and reflective bands.
            for j,mat in enumerate(body.data.materials):
                if mat.name!='T_Crew02' and 'upper_body_basecolor' not in mat.get('lesson_map',''):continue
                src=next(n.image for n in mat.node_tree.nodes if n.type=='TEX_IMAGE')
                img=src.copy()
                img.scale(2048,2048)
                buf=np.empty(2048*2048*4,dtype='f')
                img.pixels.foreach_get(buf)
                rgb=buf.reshape(2048,2048,4)[:,:,:3]
                r,g,blue=rgb.transpose(2,0,1)
                mask=np.clip((blue-np.maximum(r,g)*1.19)/(.003+.26*blue),0,1)[:,:,None]
                shades=([[2.6,.50,.083],[.1,1.12,.98],[1.88,2.03,.13]] if i else
                        [[.09,.32,1.71],[.14,.78,1.42],[.29,.41,.86]])
                cloth=(blue**.87)[:,:,None]*np.array(shades[color-1],dtype='f')
                own=mat.copy()
                own.name='SignalJacket'
                body.data.materials[j]=own
                surface(own,texture('SignalOrange' if i else 'CrewCloth',rgb*(1-mask)+mask*cloth),.77)
                b.data.images.remove(img)
    b.context.view_layer.update()

def fingers(rig,mats,amount,f,key):
    from mathutils import Quaternion
    for side in ['L','R']:
        for digit,weight in [('index',.65),('middle',.88),('ring',1.),('little',1.08)]:
            for part,bend in [('proximal',.33),('intermediate',.48),('distal',.19)]:
                name=digit+'_'+part+'.'+side
                bone=rig.pose.bones[name]
                bone.rotation_quaternion=mats[name][0]@Quaternion((1,0,0),-bend*weight*amount)
                key(bone,'rotation_quaternion',f)

def wear(floor,plate,steel,paint,oxidation):
    # UV maps travel with the FBX. Fine rolling lines, patches of mill scale,
    # mottled concrete, scuffs and wheel tracks use repeatable local noise.
    rng=np.random.default_rng(529)
    n=1024
    axis=np.arange(n,dtype='f')/n
    x,y=np.meshgrid(axis,axis)
    def noise(a,c):
        t=rng.standard_normal((a,c),dtype='f')
        def expand(t,k):
            v=axis*k
            i=v.astype(int)
            u=v-i
            u=(u*u*(3-2*u)).astype('f')
            return t[:,i]*(1-u)+t[:,(i+1)%k]*u
        return expand(expand(t,c).T,a).T
    grain=noise(880,880)
    base=noise(7,7)*.15+noise(27,27)*.09+noise(130,130)*.065+grain*.069
    track=np.minimum(abs(x-.2),abs(x-.49))
    scuffs=np.clip(1-(track/.025)**2,0,1)*np.clip(.31+.14*noise(26,15)+.06*grain,0,.68)
    pits=np.clip((noise(53,53)+.7*grain-1.32)*.24,0,.68)
    concrete=np.clip(1+base-scuffs-pits,.15,1.8)
    for _ in range(180):
        a,c=rng.random(2)
        length=rng.uniform(.004,.08)
        v=rng.uniform(-1.4,1.4)
        start=int(max(0,(a-length)*n))
        end=int(min(n,(a+length)*n))
        xi=np.arange(start,end)
        yi=((c+v*(xi/n-a))*n).astype(int)%n
        concrete[yi,xi]*=rng.uniform(.43,.86)
    surface(floor.data.materials[0],texture('ConcreteWear',concrete[:,:,None]*[.126,.126,.117]),.82)
    uv=floor.data.uv_layers.new(name='UVMap')
    for loop in floor.data.loops:
        p=floor.matrix_world@floor.data.vertices[loop.vertex_index].co
        uv.data[loop.index].uv=(p.x/6+.51,p.y/6+.5)
    roll=noise(410,5)*.064+noise(900,22)*.047
    mill=np.clip(.87+base+roll,.18,1.6)
    rust=np.clip(.34+noise(7,6)*.25+noise(26,34)*.13+grain*.055+roll,0,1)[:,:,None]
    iron=np.array([.077,.087,.098],dtype='f')
    oxide=np.array([oxidation,.34*oxidation,.105*oxidation],dtype='f')
    surface(plate,texture('PlateScale',mill[:,:,None]*(iron*(1-rust)+rust*oxide)),.6,.39)
    surface(steel,texture('RolledSteel',mill[:,:,None]*[.093,.122,.15]),.51,.46)
    chips=np.clip((noise(21,58)+.7*grain-1.57)*.64,0,.83)
    surface(paint,texture('Enamel',((1-chips)*(.86+base*.53))[:,:,None]*[.79,.334,.028]),.54,.28)

def workshop(cube,rod,material,dark,steel,white,black,paint):
    green=material('墙裙绿',(.047,.142,.139),rough=.8)
    red=material('管线红',(.4,.041,.016),rough=.53)
    lit=material('灯管',(.91,.96,1),emit=4.)
    # Clear of the seven model-controlled bays and of the animated corridor.
    cube('墙裙',(0,11.49,.8),(17.7,.1,1.6),green)
    cube('压条',(0,11.4,1.61),(17.7,.08,.055),dark)
    for z,r,m in [(.44,.047,red),(.63,.024,steel),(6.42,.067,red)]:
        rod((-8.8,11.31,z),(8.8,11.31,z),r,m)
        for x in [-8,-6,-4,-2,0,2,4,6,8]:
            rod((x-.041,11.31,z),(x+.041,11.31,z),r+.02,dark)
    for x in [-7,-3,3,7]:
        cube('配电箱',(x,11.16,1.14),(.56,.27,.73),steel,.017)
        cube('箱门',(x,11,1.14),(.51,.034,.68),white,.009)
        cube('箱锁',(x+.17,10.975,1.13),(.033,.03,.125),dark,.004)
        for i in range(4):cube('箱门百叶',(x,10.971,1.32+.029*i),(.27,.022,.012),dark)
        rod((x,11.17,.05),(x,11.17,.84),.018,dark)
    for xx in [-8.68,8.68]:
        cube('侧墙裙',(xx,1,.8),(.08,21,1.6),green)
        rod((xx*.994,-9,1.46),(xx*.994,11,1.46),.052,red)
        for y in range(-8,12,4):
            cube('窗下散热器',(xx*.975,y,.73),(.19,2,.8),steel,.016)
            for i in range(14):cube('散热片',(xx*.963,y-.95+i*.145,.73),(.045,.043,.78),dark)
    for x in [-3.15,3.1]:
        for y in [-6,0,6,9]:
            for dx in [-.65,.65]:rod((x+dx,y,7.33),(x+dx,y,7.79),.013,dark)
            cube('灯罩',(x,y,7.29),(1.78,.29,.103),dark,.018)
            cube('日光灯',(x,y,7.22),(1.63,.23,.048),lit,.015)
    for y in (1.4,1.96):
        for i in range(13):cube('横梁肋板',(-4.03+i*.73,y-.139,5.69),(.048,.07,.418),paint,.004)
    # A single keyed mesh keeps the last-shot demonstration out of the accident shots.
    sections=[]
    def rail(pt,size,mat):sections.append(cube('隔离栏',pt,size,mat))
    for y in (-2.32,-.8,.72,2.24):
        rail((3.27,y,.57),(.087,.087,1.13),paint)
        rail((3.27,y,.039),(.44,.2,.078),black)
        rail((3.27,y,1.145),(.095,.095,.072),black)
    for i in range(24):
        rail((3.27,-2.32+(i+.5)*.19,1.04),(.085,.19,.096),paint if i%2==0 else black)
    rail((3.27,-.04,.51),(.065,4.56,.067),paint)
    b.ops.object.select_all(action='DESELECT')
    for obj in sections:obj.select_set(True)
    b.context.view_layer.objects.active=sections[0]
    b.ops.object.join()
    rail=b.context.object
    rail.name='示范隔离栏'
    for frame,hidden in [(1,True),(384,False)]:
        rail.hide_render=hidden
        rail.keyframe_insert(data_path='hide_render',frame=frame)
    return rail

def corner_path(camera_samples,corners,framing,ue):
    # Reproject the same physical corner into the current camera, including the
    # UE camera's rotated optical axis in place of Blender's horizontal shift.
    lens=framing[3]['lens']/30
    shift=framing[3]['shift']
    traces=[]
    for index,(origin,axes) in enumerate(camera_samples):
        side,up,forward=axes.col[0],axes.col[1],-axes.col[2]
        if ue:
            forward=(forward+side*(shift/lens)).normalized()
            side=forward.cross(up).normalized()
        trail=[]
        for world in corners[:index+1]:
            v=world-origin
            z=v.dot(forward)
            if z<=0:raise ValueError('俯视机位无效')
            x=.5+lens*v.dot(side)/z-(0 if ue else shift)
            y=.5+(9/16)*lens*v.dot(up)/z
            if not (.01<x<.99 and .04<y<.96):raise ValueError('板角轨迹出画')
            trail.append([round(x,5),round(y,5)])
        traces.append(trail)
    return traces

def centres(cores,framing,ue):
    result=[]
    for f,(origin,axes,pt) in enumerate(cores):
        shot=next(s for s in framing if s['start']<=f<s['end'])
        lens=shot['lens']/30
        side,up,forward=axes.col[0],axes.col[1],-axes.col[2]
        if ue:
            forward=(forward+side*(shot['shift']/lens)).normalized()
            side=forward.cross(up).normalized()
        v=pt-origin
        z=v.dot(forward)
        x=.5+lens*v.dot(side)/z-(0 if ue else shot['shift'])
        y=.5-(9/16)*lens*v.dot(up)/z
        if not (.02<x<.98 and .02<y<.98):raise ValueError('近处工人躯干出画 '+str(f))
        result.append([round(x,6),round(y,6)])
    return result

def detail_frame(label):
    return 112 if label.startswith('far') else 36

def detail_views(scene,folder,design,sites,only=None):
    # Separate preview camera in the live proof session only. The saved production
    # file and its animated camera remain untouched.
    original=scene.camera
    camera=b.data.objects.new('微调检查',b.data.cameras.new('微调检查'))
    scene.collection.objects.link(camera)
    scene.camera=camera
    camera.data.sensor_fit='HORIZONTAL'
    camera.data.lens=46
    scene.render.resolution_x=720
    scene.render.resolution_y=720
    scene.cycles.samples=5
    shots=[('near',(1.34,.31,1.326),(.82,-.91,1.55)),
           ('far',(3.31,1.73,1.30),(2.46,.66,1.53))]
    if design.get('equipment'):
        asset=design['equipment']
        x,y=sites[asset['bay']]
        size=asset['size']
        target=Vector((x,y,.40*size))
        shots.append(('device',target,target+Vector((.51,-1.68,.61))*size))
    if only=='workshop':
        camera.data.lens=23
        shots.append((only,(0,2,2.1),(0,-9.7,5.1)))
    elif only and '-' in only:
        actor,part=only.split('-')
        scene.frame_set(detail_frame(only)+1)
        rig=scene.objects['Helper' if actor=='near' else 'Supervisor']
        name={'head':'head','left':'hand.L','right':'hand.R'}[part]
        bone=rig.pose.bones[name]
        target=rig.matrix_world@bone.head.lerp(bone.tail,.58)
        if part=='head':
            offset=Vector((-.55,-.42,-.21 if actor=='near' else -.09))
        else:
            offset=Vector((-.37,-.42 if part=='left' else .42,.17))
        shots.append((only,target,target+offset))
    try:
        for label,target,position in shots:
            if only and label!=only:continue
            scene.frame_set(detail_frame(label)+1)
            camera.location=position
            camera.rotation_euler=(Vector(target)-camera.location).to_track_quat('-Z','Y').to_euler()
            scene.render.filepath=str(folder/('detail-'+label+'.png'))
            b.ops.render.render(write_still=True)
    finally:
        scene.camera=original
        b.data.objects.remove(camera,do_unlink=True)
