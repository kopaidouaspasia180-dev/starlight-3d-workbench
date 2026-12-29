"""Re-stage the approved lifting take for the fixed-camera ten-rules cut."""
import bpy as b, sys, math, random, json, hashlib
from pathlib import Path
from mathutils import Vector
import numpy as np
d=Path(b.data.filepath).parent
s=b.context.scene
assert s.get('safety_lesson') and s.frame_end==531 and s.render.fps==25
assert hashlib.sha256(Path(b.data.filepath).read_bytes()).hexdigest()==json.loads((d/'base.json').read_text())['receipt']['sha256']
s.frame_set(1)
s.render.fps=30
s.frame_end=480
cam=s.camera
cam.animation_data_clear()
cam.data.animation_data_clear()
cam.location=(-.38,-13.3,7.08)
cam.rotation_euler=(Vector((.20,0,1.08))-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.shift_x=0
cam.data.lens=47
s.render.resolution_x,s.render.resolution_y=720,1280
s.render.resolution_percentage=100
# Frame 160 cuts back to the beginning of the approach, with a stretched
# interval around the release. Never interpolate across the two takes.
def clock(n):
    if n<2:return 100
    if n<160:return np.interp(n,[2,56,77,110,159],[33,91,110,132,147])
    return np.interp(n,[160,249,325,377,479],[46,91,101,111,133])
times=np.array([clock(i)+1 for i in range(480)])
# Re-sample orientations on the sphere. Linear interpolation of Euler
# components can turn a +pi/-pi wrap into a second flip during impact.
from mathutils import Euler
slab=s.objects['翻落钢板']
action=slab.animation_data.action
channels={(fc.data_path,fc.array_index):fc for layer in action.layers for strip in layer.strips for bag in strip.channelbags for fc in bag.fcurves}
def pose(k):
    xyz=lambda name:tuple(channels[name,j].evaluate(k) for j in range(3))
    return Vector(xyz('location')),Euler(xyz('rotation_euler'),slab.rotation_mode).to_quaternion()
poses={k:pose(k) for k in range(1,150)}
slab.animation_data_clear()
slab.rotation_mode='QUATERNION'
last=None
clearance=[]
for i,t in enumerate(times):
    j=math.floor(t)
    a,qa=poses[j];z,qz=poses[j+1]
    q=qa.slerp(qz,float(t-j))
    if last is not None and q.dot(last)<0:q.negate()
    if i not in (0,2,160) and q.rotation_difference(last).angle>.4:raise ValueError('钢板角速度突变 '+str(i))
    last=q.copy()
    loc=a.lerp(z,float(t-j))
    radius=sum(abs(q.to_matrix()[2][k])*r for k,r in enumerate((.925,2.09,.031)))
    loc.z=max(loc.z,radius+.004)
    clearance.append(loc.z-radius)
    slab.location=loc;slab.rotation_quaternion=q
    for key in ('location','rotation_quaternion'):slab.keyframe_insert(data_path=key,frame=i+1)
s['replay_min_clearance']=min(clearance)
for o in list(s.objects):
    if o==slab:continue
    if not o.animation_data or not o.animation_data.action:continue
    act=o.animation_data.action
    for layer in act.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                for fc in bag.fcurves:
                    coords=np.empty(2*len(fc.keyframe_points),dtype='f')
                    fc.keyframe_points.foreach_get('co',coords)
                    values=np.interp(times,coords[::2],coords[1::2])
                    if fc.data_path=='hide_render':values=values>.5
                    fc.keyframe_points.clear()
                    fc.keyframe_points.add(480)
                    fc.keyframe_points.foreach_set('co',np.column_stack((np.arange(1,481),values)).astype('f').ravel())
                    fc.update()
# A used plate yard beyond the lift aisle, with two runs of mill scale,
# loose flats, cribbing, a painted floor plate and a gantry at frame right.
rng=random.Random(273)
def mat(name,c,metal=.1):
    m=b.data.materials.new(name)
    m.use_nodes=True
    shader=m.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value=(*c,1)
    shader.inputs['Metallic'].default_value=metal
    shader.inputs['Roughness'].default_value=.59
    return m
ochre=mat('行车黄漆',(.72,.36,.05))
iron=mat('切割边',(.14,.172,.215),.52)
dark=mat('轧钢',(.072,.095,.119),.52)
scale=b.data.materials['钢板氧化面']
raw=b.data.materials['15 堆垛钢板 · 轧痕']
wood=b.data.materials['PalletWood']
# Full-light concrete floor and worn lifting gear.
floor=b.data.images['ConcreteWear']
buf=np.empty(len(floor.pixels),dtype='f')
floor.pixels.foreach_get(buf)
buf.reshape(-1,4)[:,:3]*=2.25
floor.pixels.foreach_set(buf);floor.update();floor.pack()
oxide=b.data.images.get('PlateScale')
if oxide:
    buf=np.empty(len(oxide.pixels),dtype='f')
    oxide.pixels.foreach_get(buf)
    px=buf.reshape(-1,4)
    px[:,:3]=np.clip(px[:,:3]*[2.05,2.10,1.14],0,1)
    oxide.pixels.foreach_set(buf)
    oxide.update()
    oxide.pack()
def box(name,pt,size,m,angle=0):
    import bmesh
    bm=bmesh.new()
    bm.loops.layers.uv.new('UVMap')
    bmesh.ops.create_cube(bm,size=1,calc_uvs=True)
    bmesh.ops.scale(bm,vec=Vector(size),verts=bm.verts[:])
    me=b.data.meshes.new(name)
    bm.to_mesh(me);bm.free()
    o=b.data.objects.new(name,me);s.collection.objects.link(o)
    o.location=pt;o.rotation_euler.z=angle
    me.materials.append(m)
    return o
for x,y,layers in [(-3.8,-3.9,3),(-4.3,4,6),(-1,4.5,4),(2.4,4.7,5)]:
    for i in range(layers):
        box('余料',(x+rng.uniform(-.1,.1),y,.025+i*.05),(2.32,1.68,.045),rng.choice([raw,dark,iron]),rng.uniform(-.065,.065))
    for i in range(19):
        box('下料边条',(x+rng.uniform(-.7,.7),y+rng.uniform(-.5,.5),.04+layers*.05+i*.025),(rng.uniform(.44,1.7),rng.uniform(.03,.20),.025),rng.choice([dark,raw,iron]),rng.uniform(-1,1))
for i in range(4):
    for j in range(5):box('木方',(1.1+j*.18,3.45,.028+i*.10),(.13,.81,.05),wood)
    for j in [-.31,.31]:box('木枕',(1.46,3.45+j,.079+i*.10),(.85,.10,.05),wood)
box('地面垫板',(2.87,-3.49,.022),(1.75,2.35,.04),scale,.04)
for x,y,a in [(-.15,-3.87,.02),(-1.37,-5.02,-.10),(.73,-4.61,.46),(-2.95,-2.57,-.22)]:
    box('余料条',(x,y,.022),(1.04,.068,.043),iron,a)
for y in (-1.44,-.95):
    box('门架横梁',(.5,y,6.05),(11.2,.24,.58),ochre)
    box('门架翼板',(.5,y,5.76),(11.3,.32,.063),iron)
box('立柱',(4.29,-1.20,2.9),(.42,.7,5.8),ochre)
box('立柱底座',(4.29,-1.20,.18),(.65,.94,.36),dark)
for i in range(8):box('柱脚螺栓',(4.01+i%2*.56,-1.58+i//2*.25,.40),(.06,.06,.08),iron)
# Keep the overhead rails in view throughout the accident and replay.
for o in s.objects:
    if o.get('lift_roof'):
        o.animation_data_clear()
        o.hide_render=False
# Walk the second worker in from the right. Preserve the rig, planted
# height and helmet offset on the original warning and recoil poses.
from mathutils import Quaternion
rig=s.objects['Supervisor'];hat=s.objects['SupervisorCap']
head=rig.pose.bones['head']
s.frame_set(3)
bind=(rig.matrix_world@head.matrix).inverted()@hat.matrix_world
for start,stop in [(2,50),(160,235)]:
    for n in range(start,stop):
        s.frame_set(n+1)
        u=(n-start)/(stop-start)
        p=u*math.pi*4
        weight=min(1,(1-u)*5)
        rig.location.x+=1.48*(1-u)
        rig.location.y-=.32*(1-u)
        rig.location.z+=.027*abs(math.sin(p))*weight
        rig.keyframe_insert(data_path='location')
        for side,k in [('L',1),('R',-1)]:
            for part,a in [('upper_leg',.33*k*math.cos(p)),('lower_leg',.46*max(0,k*math.sin(p))),('upper_arm',-.20*k*math.cos(p))]:
                bone=rig.pose.bones[part+'.'+side]
                bone.rotation_quaternion=bone.rotation_quaternion@Quaternion((1,0,0),a*weight)
                bone.keyframe_insert(data_path='rotation_quaternion')
        b.context.view_layer.update()
        hat.matrix_world=rig.matrix_world@head.matrix@bind
        hat.keyframe_insert(data_path='location')
        hat.keyframe_insert(data_path='rotation_quaternion')
s.timeline_markers.clear()
for f,label in [(1,'翻落瞬间'),(3,'现场'),(57,'脱落'),(78,'落地'),(161,'慢放回看'),(250,'脱落慢放'),(378,'落地慢放')]:
    s.timeline_markers.new(label,frame=f)
s['replay_source_frames']=480
s.frame_set(1)
s.render.filepath='//render/'
b.ops.wm.save_as_mainfile(filepath=str(d/'visual.blend'),compress=True,relative_remap=False)
out=d/'visual.blend'
digest=hashlib.sha256(out.read_bytes()).hexdigest()
s.render.resolution_x,s.render.resolution_y=288,512
s.cycles.samples=3
for i in [9,56,69,77,93,129,167,248,314,354,389,448]:
    s.frame_set(i+1)
    s.render.filepath=str(d/f'{i:04d}.png')
    b.ops.render.render(write_still=True)
(d/'approved.json').write_text(json.dumps({'receipt':{'sha256':digest},'fps':30,'count':480,'visualReview':False}))
