"""Animate an industrial plate drop from the approved training-case blocking.
Only 3-D models and procedural materials are accepted. No movie input.
"""
import bpy as b, numpy as np, math,json,sys,random
from mathutils import Vector, Matrix, Quaternion
from math import sin,cos,pi
from pathlib import Path
base=Path(sys.argv[sys.argv.index('--')+1]);d=base.parent
params=json.loads(base.with_suffix('.json').read_text())
sys.dont_write_bytecode=True
sys.path.insert(0,str(Path(__file__).resolve().parent))
design=globals().get('design')
focus=globals().get('focus')
edits=params.get('edits') or {}
lesson=params.get('safetyLesson',False)
if lesson:import lift_lesson
if '--mcp' in sys.argv and not design:raise ValueError('缺少模型搭景指令')
look=params.get('look',dict(zoom=[1.06,1.02,1.13,1,1.03],fill=1.15,exposure=.12))
proof='--proof' in sys.argv
s=b.context.scene;s.frame_set(101);s.timeline_markers.clear();s.animation_data_clear()
def R(a,axis):return Matrix.Rotation(a,4,axis)
def clamp(x):return max(0,min(1,x))
def smooth(x):
 x=clamp(x);return x*x*(3-2*x)
def lerp(a,c,t):return Vector(a).lerp(Vector(c),t)
# Preserve both armatures, clothing, tool belts and hard hats. Remove the mill and old actions.
people=[];floor=b.data.objects['Floor'];keep=[floor]
for name in ('Helper','Supervisor'):
 rig,body,hat=[b.data.objects[name+part]for part in ('','_Crew1','Cap')]
 if design and (d/(name+'.glb')).exists():
  from lift_cast import attach
  body=attach(d/(name+'.glb'),rig,body)
 keep.extend([rig,body,hat])
 bind=(rig.matrix_world@rig.pose.bones['head'].matrix).inverted()@hat.matrix_world
 mats={p.name:(p.rotation_quaternion.copy(),p.matrix.to_quaternion()) for p in rig.pose.bones}
 for o in [rig,body,hat]:o.animation_data_clear()
 rig.rotation_mode=hat.rotation_mode='QUATERNION'
 people.append((rig,body,hat,bind,mats))
for o in list(b.data.objects):
 if o not in keep:b.data.objects.remove(o,do_unlink=True)
floor.location.x=0;floor.scale.x*=2;floor.scale.y*=2
# Legacy viewport characters used camera-only emission and were invisible to shadows.
# Preserve packed UV maps, restore diffuse lighting, floor contact and reflections.
for m in {m for _,body,_,_,_ in people for m in body.data.materials}:
 if not m.name.startswith('T_Crew'):continue
 tree=m.node_tree
 tex=next(n for n in tree.nodes if n.type=='TEX_IMAGE')
 out=next(n for n in tree.nodes if n.type=='OUTPUT_MATERIAL')
 skin=tree.nodes.new('ShaderNodeBsdfPrincipled')
 tree.links.new(tex.outputs['Color'],skin.inputs['Base Color'])
 skin.inputs['Roughness'].default_value=.72
 tree.links.new(skin.outputs[0],out.inputs['Surface'])
for _,body,hat,_,_ in people:
 for o in (body,hat):o.visible_shadow=True;o.visible_diffuse=True
if lesson:
 s['safety_lesson']=True
 lift_lesson.costume(people,edits)
hq=params['size'][0]>=1080 and not proof
s.render.engine='CYCLES';s.cycles.samples=16 if hq else 3;s.cycles.max_bounces=5 if hq else 3;s.cycles.use_denoising=True
s.cycles.use_adaptive_sampling=False;s.cycles.seed=77;s.cycles.use_animated_seed=False
s.render.use_motion_blur=False;s.render.resolution_x,s.render.resolution_y=params['size'];s.render.resolution_percentage=100
s.render.use_persistent_data=False;s.render.fps=25
s.render.image_settings.file_format='PNG';s.render.image_settings.compression=8;s.render.use_compositing=False;s.render.film_transparent=False
s.world=b.data.worlds.new('天光');s.world.color=(.34,.41,.5)
s.view_settings.view_transform='AgX';s.view_settings.look='AgX - Medium High Contrast';s.view_settings.exposure=look['exposure']
def material(name,rgb,metal=0,rough=.45,emit=0):
 m=b.data.materials.new(name);m.use_nodes=True;nt=m.node_tree;p=nt.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(*rgb,1)
 p.inputs['Metallic'].default_value=metal;p.inputs['Roughness'].default_value=rough
 if emit:p.inputs['Emission Color'].default_value=(*rgb,1);p.inputs['Emission Strength'].default_value=emit
 return m
steel=material('轧制钢',(.114,.151,.19),.55)
black=material('吊带',(.025,.034,.043))
yellow=material('行车黄',(.95,.44,.024),.2)
chalk=material('白漆',(.8,.85,.85))
red=material('翻落范围',(1,.068,.01),emit=.55)
gold=material('位置标识',(1,.68,.03),emit=.8)
plate=material('钢板氧化面',(.49,.23,.09),.42)
nt=plate.node_tree;p=nt.nodes.get('Principled BSDF')
n=nt.nodes.new('ShaderNodeTexNoise');n.inputs['Scale'].default_value=5;n.inputs['Detail'].default_value=7
r=nt.nodes.new('ShaderNodeValToRGB');r.color_ramp.elements[0].position=.3;r.color_ramp.elements[0].color=(.051,.072,.09,1);r.color_ramp.elements[1].position=.66;r.color_ramp.elements[1].color=(.77,.34,.055,1)
nt.links.new(n.outputs[0],r.inputs[0]);nt.links.new(r.outputs[0],p.inputs['Base Color'])
# For a single still, batch primitives without re-evaluating the entire scene
# after each operator. Keep the production path and its object origins unchanged.
def primitive(name,pt,size=None,radius=None,depth=None):
 import bmesh
 bm=bmesh.new()
 try:
  bm.loops.layers.uv.new('UVMap')
  if size:
   bmesh.ops.create_cube(bm,size=1,calc_uvs=True)
   bmesh.ops.scale(bm,vec=Vector(size),verts=bm.verts[:])
  else:
   bmesh.ops.create_cone(bm,cap_ends=True,cap_tris=False,segments=20,radius1=radius,radius2=radius,depth=depth,calc_uvs=True)
  bm.normal_update()
  mesh=b.data.meshes.new(name)
  bm.to_mesh(mesh)
 finally:bm.free()
 mesh.update()
 o=b.data.objects.new(name,mesh);s.collection.objects.link(o);o.location=pt
 return o
def cube(name,pt,size,mat,edge=0):
 if focus:o=primitive(name,pt,size)
 else:
  b.ops.mesh.primitive_cube_add(size=1,location=pt)
  o=b.context.object;o.name=name;o.dimensions=size;b.ops.object.transform_apply(location=False,rotation=False,scale=True)
 o.data.materials.append(mat)
 if edge:mod=o.modifiers.new('倒角','BEVEL');mod.width=edge;mod.segments=3
 return o
def rod(a,z,r,m):
 v=Vector(z)-Vector(a);pt=(Vector(a)+Vector(z))/2
 if focus:o=primitive('Cylinder',pt,radius=r,depth=v.length)
 else:
  b.ops.mesh.primitive_cylinder_add(vertices=20,radius=r,depth=v.length,location=pt)
  o=b.context.object
 o.rotation_euler=v.to_track_quat('Z','Y').to_euler();o.data.materials.append(m);return o
def ring(pt,r,w,m):
 b.ops.mesh.primitive_torus_add(major_radius=r,minor_radius=w,major_segments=72,minor_segments=10,location=pt);o=b.context.object;o.data.materials.append(m);return o
steel=b.data.materials['15 堆垛钢板 · 轧痕']
dark=b.data.materials['04 烤蓝钢 · 磨损']
white=b.data.materials['11 粉化的水泥灰墙']
blue=b.data.materials['08 旧蓝漆']
wood=b.data.materials['PalletWood']
glass=material('天窗',(.84,.95,1),emit=2.8)
paint=material('天车橙黄',(.86,.36,.013),.28)
def finish_metal():
 n.inputs['Scale'].default_value=8
 r.color_ramp.elements[1].color=(.52,.205,.037,1)
 speck=nt.nodes.new('ShaderNodeTexNoise');speck.inputs['Scale'].default_value=120
 bump=nt.nodes.new('ShaderNodeBump');bump.inputs['Strength'].default_value=.43;bump.inputs['Distance'].default_value=.012
 nt.links.new(speck.outputs[0],bump.inputs['Height']);nt.links.new(bump.outputs[0],p.inputs['Normal'])
finish_metal()
if design:
 s['industrial_set']=json.dumps(design,sort_keys=True)
 r.color_ramp.elements[1].color=(design['oxidation'],design['oxidation']*.48,design['oxidation']*.19,1)
 glass.node_tree.nodes.get('Principled BSDF').inputs['Emission Strength'].default_value=design['windowGlow']
random.seed(234)
for i in range(-6,7):
 cube('切缝',(i*3+.4,0,.0001),(.008,26,.0001),black)
 cube('切缝',(0,i*3+.2,.0001),(24,.01,.0001),black)
for x in (-3.5,4.45):
 for offset,w,m in [(0,.086,chalk if design and design["aislePaint"]=="white" else yellow),(.08,.041,black)]:cube('通道线',(x+offset,0,.002),(w,28,.002),m)
 for y in (-12,4.3,10.3):
  xx=x+(-1 if x<0 else 1)*.82
  cube('行车立柱',(xx,y,3.3),(.45,.46,6.6),paint,.02)
  cube('钢柱基座',(xx,y,.2),(.68,.68,.4),dark,.015)
  for j in range(4):cube('警戒条纹',(xx,y,.48+j*.16),(.464,.474,.076),black)
  for off in (-.26,.26):cube('加劲',(xx+off,y,3.4),(.08,.53,6.2),yellow,.01)
 cube('天车轨道',(xx,0,6.4),(.38,28,.41),dark,.02)
preRoof=set(b.data.objects)
for x in (-7.7,-4.1,-.55,3.1,6.7):
 cube('顶棚',(x,0,8.55),(3.19,31,.15),white)
 cube('天光带',(x+1.74,0,8.53),(.38,31,.106),glass)
for y in range(-9,14,3):
 cube('钢桁架',(0,y,7.78),(18,.075,.14),dark)
 for i in range(-9,9):
  rod((i,y,7.8),(i+.5,y,8.4),.034,dark)
  rod((i+.5,y,8.4),(i+1,y,7.8),.034,dark)
roof=set(b.data.objects)-preRoof
for o in roof:
 o["lift_roof"]=True
 for i,val in [(1,False),(230,True),(384,False)]:
  o.hide_render=val;o.keyframe_insert(data_path='hide_render',frame=i)
for y in [11.8]:
 cube('车间墙',(0,y,3.5),(32,.24,7),white)
 bays=design['backWindows'] if design else 7
 for x in [(k-(bays-1)*.5)*4 for k in range(bays)]:
  cube('采光窗',(x,y-.15,3.8),(3.53,.05,4.7),glass)
  for h in range(4):cube('窗框',(x,y-.22,2.3+h*.92),(3.6,.052,.038),dark)
  for h in range(5):cube('窗框',(x+(h-2)*.66,y-.22,3.8),(.034,.052,4.71),dark)
  cube('水泥柱',(x+2,y-.31,3.5),(.48,.59,7),white,.02)
for x in [-9,9]:
 cube('墙',(x,2,3.5),(.3,22,7),white)
 for y in range(-8,12,4):
  xx=x*.973
  cube('侧窗',(xx,y,3.9),(.035,3.6,4.5),glass)
  for h in range(6):cube('窗格',(xx*.99,y+(h-2.5)*.6,3.9),(.05,.036,4.51),dark)
  for h in range(4):cube('窗格',(xx*.99,y,2.43+h*.98),(.05,3.6,.035),dark)
def stock(x,y,c):
 for k in [-1.3,1.3]:cube('枕木',(x,y+k,.075),(1.8,.15,.15),wood,.006)
 for j in range(c):
  o=cube('钢板堆',(x+random.uniform(-.045,.045),y,.18+j*.061),(1.64,3.22,.059),steel if j<c-1 or x<0 else plate,.006);o.rotation_euler.z=random.uniform(-.024,.024)
if design:
 from lift_set import assemble,install_equipment
 if 'equipment' in design:install_equipment(d/'equipment.glb',design['equipment'],sites)
 assemble(design,sites,stock,cube,rod,steel,dark,blue,wood)
else:
 for x,y,c in [(-4.68,-.2,14),(5.95,.5,7),(-2.3,5.3,13),(1.6,6.7,7),(-2.3,-5.7,4),(1.8,-6.4,6),(-.38,8,14),(-6,6,12),(6.8,6,4)]:stock(x,y,c)
for i in range(7):
 x=-3.15+i*.155
 for z in [.021,.145]:cube('工字钢',(x,.73,z),(.138,3.9,.021),dark,.004)
 cube('工字钢腹板',(x,.73,.08),(.018,3.9,.12),steel)
for i in range(2):cube('地轨',(0,-3.12+i*.13,.004),(18,.061,.007),dark)
if not design:
 for i in range(9):
  x=-5+i*.98
  cube('工具柜',(x,10.5,.74),(.95,.61,1.48),blue,.02)
  cube('柜顶',(x,10.5,1.49),(.967,.63,.043),steel,.008)
  for k in [-.24,.24]:cube('拉手',(x+k,10.18,.82),(.038,.055,.23),dark,.004)
 for x,y in [(-3,7),(3.91,8),(-5,3.7)]:
  for k in range(4):
   rod((x+.24*k,y-1,.115),(x+.24*k,y+1,.115),.108,steel)
for y in (1.4,1.96):
 cube('行车横梁',(.4,y,5.7),(10,.24,.48),yellow,.014)
 cube('横梁下沿',(.4,y,5.42),(10,.36,.09),dark,.01)
cube('行车小车',(0,1.68,5.25),(.89,.92,.31),dark,.02)
# The suspension assembly stays in view through release.
for x in (-.082,.082):rod((x,1.65,3.61),(x,1.65,5.15),.016,black)
cube('吊钩滑轮',(0,1.65,3.73),(.3,.2,.36),yellow,.034)
for i in range(3):cube('警示',(0,1.546,3.61+i*.107),(.27,.018,.053),black)
ring((0,1.65,3.46),.098,.028,dark).rotation_euler.x=pi/2
cables=[(sign,rod((0,0,0),(0,0,1),.023,black),cube('板夹',(0,0,0),(.12,.18,.21),dark,.021))for sign in [-1,1]]
slab=cube('翻落钢板',(0,0,1.42),(1.85,4.18,.062),plate,.011)
slab.data.materials.append(steel)
for poly in slab.data.polygons:
 if poly.normal.z<.7:poly.material_index=1
rings=[ring((x,y,.013),.385,.024,gold)for x,y in [(1.49,.43),(2.96,1.33)]]
if lesson:
 barrier=lift_lesson.workshop(cube,rod,material,dark,steel,white,black,yellow)
 lift_lesson.wear(floor,plate,steel,yellow,design['oxidation'] if design else .28)
 for obj in b.context.scene.objects:
  if obj.name.startswith(('灯罩','日光灯')) or (obj.name.startswith('Cylinder') and obj.location.z>7.3):
   obj['lift_roof']=True
   for i,hidden in [(1,False),(230,True),(384,False)]:
    obj.hide_render=hidden;obj.keyframe_insert(data_path='hide_render',frame=i)
def aim(o,xyz):o.rotation_euler=(Vector(xyz)-o.location).to_track_quat('-Z','Y').to_euler()
for pt,power,sz,col in [((-5,-2,7),1450,4.5,(1,.925,.84)),((5,6,7),1250,4,(.77,.87,1)),((3,-5,4),370,4,(.86,.92,1))]:
 if design and pt[2]==7:
  power=design['keyWatts' if pt[0]<0 else 'rimWatts']
  if design['keySide']=='right':pt=(-pt[0],pt[1],pt[2])
 b.ops.object.light_add(type='AREA',location=pt);o=b.context.object;o.data.energy=power*(look['fill'] if pt[2]==4 else 1);o.data.shape='DISK';o.data.size=sz;o.data.color=col;aim(o,(0,0,0))
b.ops.object.camera_add();cam=b.context.object;s.camera=cam;cam.data.lens=45;cam.data.sensor_fit='HORIZONTAL';cam.data.sensor_width=30
def key(o,k,f):o.keyframe_insert(data_path=k,frame=f+1)
def move(o,f):
 key(o,'location',f);key(o,'rotation_quaternion' if o.rotation_mode=='QUATERNION' else 'rotation_euler',f)
def framing(f):
 # Four synchronized angles and a final exclusion-zone reminder. Seconds relative to loss of support.
 if f<64:
  u=f/64;pt=lerp((5.8,-8.3,4.25),(4.65,-7.2,3.48),smooth(u));target=(.76,.36,1.56);t=-3.96+f/25
 elif f<148:
  u=(f-64)/84;pt=lerp((1.35,-9.82,5.46),(2,-9.46,5.05),u);target=(1.57,.18,1.25);t=(f-91)/25
 elif f<229:
  u=(f-148)/81;pt=lerp((3.52,-7.01,2.61),(2.65,-7.33,3.04),u);target=lerp((1.12,.24,1.34),(2.34,.18,1.06),smooth(u));t=-.45+u*1.67
 elif f<383:
  u=(f-229)/154;pt=lerp((1.65,-5.26,10.78),(1.25,-3.02,10.45),smooth(u));target=(1.49,.16,.7);t=(f-294)/85
 else:
  u=(f-383)/148;pt=lerp((-1.9,-9.2,4.12),(-4.53,-10.45,5.43),smooth(u));target=(1,.2,1.44);t=-1.75+u*1.66
 if lesson and f<64:
  pt=lerp((.58,-1.11,1.63),(1.15,-.93,1.45),smooth(u))
  target=lerp((1.245,.3,1.36),(1.25,.27,1.22),smooth(u))
 if lesson and f>=383:
  pt=lerp((6.5,-6.65,5.16),(8.13,-5.75,3.14),smooth(u))
  target=(1.77,.13,1.24)
 if (design or lesson) and 148<=f<229:
  # Follow the near worker in the replay. Wide shots retain the whole load and both people.
  u=smooth((t-.12)/.95)
  target=lerp((1.42,.42,1.08),(2.87,.1,.59),u)
  pt=target+Vector((1.02,-5.35,1.13))
 slot=sum(f>=k for k in (64,148,229,383))
 cam.data.lens=45*look['zoom'][slot];key(cam.data,'lens',f)
 cam.location=pt;aim(cam,target);move(cam,f)
 for o in rings:
  o.hide_render=not (229<=f<=304);key(o,'hide_render',f)
 return t
def plate_pose(t,f):
 q=clamp(t/.72)
 a=math.radians(32)*(1-smooth(q))
 spin=pi*(.67*q+.33*q*q)
 sway=.04*sin(min(t,0)*1.6)
 bounce=sin(pi*clamp((t-.72)/.115))
 slab.rotation_euler=(R(spin+.028*bounce,'Y')@R(a,'X')).to_euler()
 extent=sum(abs(slab.rotation_euler.to_matrix()[2][j])*r for j,r in enumerate([.925,2.09,.031]))
 slab.location=(sway+1.27*q+.075*smooth((t-.72)/.25),-.56*q,max(extent+.004,1.42-4.905*max(t,0)**2)+.029*bounce)
 move(slab,f)
 for sign,cable,cl in cables:
  v=clamp(t/.6);u=smooth(v)
  top=Vector((0,1.65,3.45));a=(.713-.53*u-.18*sin(2*pi*v)+.09*sin(max(0,t-.6)*7)*math.exp(-max(t-.6,0)*2))
  cl.location=(sway+sign*1.37*sin(a),1.65,3.45-1.37*cos(a))
  cl.rotation_euler.y=-sign*a*.34;move(cl,f)
  cable.location=(cl.location+top)/2
  cable.rotation_euler=(top-cl.location).to_track_quat('Z','Y').to_euler()
  cable.scale.z=(top-cl.location).length;move(cable,f);key(cable,'scale',f)
 return extent
def vertices(obj):
 ev=obj.evaluated_get(b.context.evaluated_depsgraph_get())
 v=np.empty(len(ev.data.vertices)*3,dtype='f')
 ev.data.vertices.foreach_get('co',v)
 m=np.array(ev.matrix_world,dtype='f')
 return v.reshape(-1,3)@m[:3,:3].T+m[:3,3]
# Project the animated mesh and load into the lens plane. One fit for the
# entire take avoids frame-to-frame zoom pumping or a change after proof.
cuts=(0,64,148,229,383,531)
bounds=[[1e6,-1e6] for _ in cuts[:-1]]
def protect(points,f):
 m=np.array(cam.rotation_euler.to_matrix(),dtype='f')
 rel=(points-np.array(cam.location,dtype='f'))@m
 if np.any(rel[:,2]>=0):raise ValueError('主体在镜头后方')
 x=rel[:,0]/(-rel[:,2])
 pair=bounds[sum(f>=k for k in cuts[1:-1])]
 pair[0]=min(pair[0],float(x.min()))
 pair[1]=max(pair[1],float(x.max()))
def fit_camera():
 results=[]
 for j,(start,end) in enumerate(zip(cuts,cuts[1:])):
  lo,hi=bounds[j]
  lens=min((69 if (design or lesson) and j==2 else 45)*look['zoom'][j],.84*cam.data.sensor_width/(hi-lo))
  shift=(lo+hi)*.5*lens/cam.data.sensor_width
  for i in range(start,end):
   cam.data.lens=lens;cam.data.shift_x=shift
   key(cam.data,'lens',i);key(cam.data,'shift_x',i)
  results.append(dict(start=start,end=end,lens=lens,shift=shift,margin=.5-(hi-lo)*.5*lens/cam.data.sensor_width))
 write('framing.json',results)
 return results
def animate(idx,t,f):
 rig,body,hat,bind,mats=people[idx]
 prefix='far' if idx else 'near'
 def angle(name):return math.radians(edits.get(prefix+name,0))
 def turn(name,x=0,y=0,z=0):
  bone=rig.pose.bones[name];rest,axes=mats[name]
  bone.rotation_quaternion=rest@axes.inverted()@Quaternion((1,0,0),x)@Quaternion((0,1,0),y)@Quaternion((0,0,1),z)@axes
  key(bone,'rotation_quaternion',f)
 action=design['motion']['far' if idx else 'near'] if design else dict(reaction=.14+.12*idx,strideScale=1,pace=1,guard=1)
 delay=action['reaction']-(.14+.12*idx)
 t-=delay
 shock=smooth((t-.14-.12*idx)/.23)*action['guard'];fall=smooth((t-.32)/.71) if idx==0 else 0
 reaching=(1-smooth((t+.11)/.22))*(.69+.06*sin(t*2))
 start=.19 if idx==0 else .28
 step=clamp((t-start)*action['pace']/(.47 if idx==0 else .78))
 phase=pi*(1 if not idx else 2)*step
 recover=smooth((t-1.06)/.66)
 # Recoil is driven by a common clock in both camera angles. Hips drop before the shoulder.
 landing=idx==0 and t>.46
 if landing:
  impact=smooth((t-.65)/.29)
  relax=smooth((t-.99)/.49)
  rebound=sin(pi*clamp((t-.97)/.17))
  recoil=smooth((t-.46)/.23)
  tuck=recoil*(1-relax)
  roll=smooth((t-.79)/.46)
  sit=smooth((t-.46)/.38)*(1-smooth((t-.83)/.27))
 tilt=-1.535*fall+.085*shock*(1-fall)
 if landing:tilt+=.11*rebound+.19*sit-.016*relax
 yaw=-pi*.5+(.12 if not idx else .43)+.21*fall
 if idx:
  x=2.96+.36*action['strideScale']*smooth(step);y=1.33+.45*action['strideScale']*smooth(step)
  yaw+=.56*recover;tilt=.17*recover
 else:
  x=1.49+.055*sin(min(t,0)*1.66)+.17*smooth((t+.08)/.35)+.88*action['strideScale']*smooth(step)+.53*fall+.035*recover
  y=.43-.32*fall
 if landing:
  # Reduce the heel-pivot translation as the support changes from boots to hip and back.
  x-=.19*impact
  y-=.115*roll
  yaw-=.32*roll
 demo=lesson and f>=383
 if lesson:
  if demo:
   x=4.11+.09*idx;y=-.63+1.76*idx;yaw=-1.36-.32*idx
   reaching=0
  elif not idx:
   # Keep the stance planted before the release, rather than sliding with the load.
   x-=.055*sin(min(t,0)*1.66)+.36*smooth((t-.33)/.46)
   reaching=(.62+.27*smooth((t+3.72)/1.57))*(1-smooth((t+.12)/.29))
  lift_lesson.fingers(rig,mats,(.89+.29*idx-.42*shock+.39*fall)*edits.get(prefix+'Grip',100)/100,f,key)
 rig.location=(x,y,0)
 rig.rotation_quaternion=(R(yaw,'Z')@R(tilt,'X')@R(-.23*fall+(.13*roll if landing else 0),'Y')).to_quaternion()
 turn('chest',.04+.12*fall+.024*sin(3*t)+(.39*sit-.13*relax if landing else 0),0,-.18*fall+(.43*roll if landing else 0))
 turn('head',.16*shock-.23*reaching+.26*recover+(.16*tuck-.30*relax if landing else 0),.045*sin(t*4),.18*sin(t*1.8)+(.42*roll if landing else 0))
 if lesson and not landing:
  # Separate the spotter's line of sight from the worker looking down along the plate.
  scan=smooth((t+3.74)/1.52)-smooth((t+1.39)/1.02)
  turn('head',angle('Pitch')+(.055+.28*scan if not idx else -.07)+.2*shock+.33*recover,.043*sin(t*2.35),angle('Yaw')+(.095+.14*scan if not idx else .16+.36*recover)+.05*sin(t*3))
  turn('chest',.048+.073*reaching+.027*sin(2.6*t+idx),.041*reaching,.076*reaching-.14*idx*recover)
 for side,k in [('L',1),('R',-1)]:
  swing=sin(phase)*k
  if landing:
   arm=smooth((t-(.48 if k==1 else .56))/.26)
   drop=smooth((t-(1.06 if k==1 else .89))/.41)
   turn('upper_arm.'+side,-.08-(.43 if k==1 else .27)*shock+.34*fall-.59*arm+.87*drop,-k*(.12+.33*shock+.15*fall+.50*arm-.22*drop),k*(.06+.32*drop))
   turn('lower_arm.'+side,-.09-.22*shock+.19*fall-.37*arm+.28*drop)
   flex=(.90 if k==1 else .64)*sit+(.42 if k==1 else .13)*impact
   fold=(1.08 if k==1 else .83)*sit+(.78 if k==1 else .20)*impact
   turn('upper_leg.'+side,-.17*shock-.37*swing-(.41 if k==1 else .11)*fall-flex+.16*relax,-k*.16*recoil)
   turn('lower_leg.'+side,.28*shock+.33*max(0,swing)+(.54 if k==1 else .14)*fall+fold-.13*relax)
   turn('foot.'+side,.1*shock-.30*tuck,k*.17*relax)
   continue
  turn('upper_arm.'+side,-.08-(.89 if k==1 and not idx else -.04)*reaching-(.43 if k==1 else .27)*shock+.34*fall+.45*idx*recover,-k*(.12+.33*shock+.15*fall),k*.06)
  turn('lower_arm.'+side,-.09-.29*reaching-.22*shock+.19*fall)
  turn('upper_leg.'+side,-.17*shock-.37*swing-(.41 if k==1 else .11)*fall)
  turn('lower_leg.'+side,.28*shock+.33*max(0,swing)+(.54 if k==1 else .14)*fall)
  turn('foot.'+side,.1*shock)
  if lesson:
   alert=(smooth((t-.23)/.4)*(1-smooth((t-1.28)/.81)) if not demo else smooth((f-388)/27)*(1-smooth((f-469)/42)))
   reach=reaching if not idx and k==1 else 0
   signal=alert if idx and k==1 else 0
   turn('upper_arm.'+side,-.05-.84*reach-.34*signal-(.32+.11*k)*shock+.07*sin(t*3+idx+k),-k*(.106+.25*shock+.2*signal),k*.047)
   turn('lower_arm.'+side,-.26-.21*reach-.51*shock-.85*signal-.043*cos(t*3+k))
   turn('hand.'+side,angle('Left' if k==1 else 'Right')-.055-.19*reach+.22*signal,.052*reach,-k*.105)
 b.context.view_layer.update()
 # Ground to the actual deformed mesh, then resolve contact using the plate's local coordinates.
 verts=vertices(body)
 dz=.003-float(verts[:,2].min());verts[:,2]+=dz
 rig.location.z=dz
 inv=np.array(slab.rotation_euler.to_matrix(),dtype='f')
 if demo:
  clearance=float(verts[:,0].min())-3.33
  if clearance<=0:raise ValueError('示范镜头人员未在隔离栏外')
  clearances[idx].append(clearance)
 if (0<t+delay<1.15) or lesson:
  loc=(verts-np.array(slab.location,dtype='f'))@inv
  mask=(np.abs(loc[:,1])<2.11)&(np.abs(loc[:,0])<.94)&(np.abs(loc[:,2])<.043)
  if np.any(mask):contacts.append((f,idx,int(mask.sum())))
 move(rig,f)
 b.context.view_layer.update()
 hat.matrix_world=rig.matrix_world@rig.pose.bones['head'].matrix@bind
 move(hat,f)
 if not (idx and (((design or lesson) and 148<=f<229) or (lesson and f<64))):
  protect(verts,f)
  protect(np.array([tuple(hat.matrix_world@Vector(pt)) for pt in hat.bound_box]),f)

 return float(verts[:,2].min())
errors=[];contacts=[];count=params['count'];s.frame_start=1;s.frame_end=count
cores=[];views=[];corners=[];clearances=[[],[]]
if count!=531 or params['fps']!=25:raise ValueError('吊装分镜版本不一致')
def write(rel,data): (d/rel).write_text(json.dumps(data,ensure_ascii=False))
def render(i):
 s.frame_set(i+1);s.render.filepath=str(d/f'{i:04d}.png')
 b.ops.render.render(write_still=True)
 return Path(s.render.filepath)
test=proof or '--preview-frames' in sys.argv
selected=[100,105,109,112,115,120,126,142,354,381]
if proof or design:
 selected=[36,91,102,111,130,160,188,211,225,260,366,401]
 if proof:s.render.resolution_x,s.render.resolution_y=288,512
if focus:
 if not lesson or not design or test:raise ValueError('仅支持本地教学场景单帧检查')
 focus_frame=lift_lesson.detail_frame(focus)
for i in ([focus_frame] if focus else range(count)):
 t=framing(i)
 extent=plate_pose(t,i)
 ground=min(animate(j,t,i)for j in (0,1))
 if lesson:
  rig=people[0][0]
  cores.append((cam.location.copy(),cam.rotation_euler.to_matrix(),rig.matrix_world@rig.pose.bones['chest'].head))
 if lesson and 294<=i<383:
  views.append((cam.location.copy(),cam.rotation_euler.to_matrix()))
  corners.append(slab.matrix_world@Vector((-.925,-2.09,.0)))
 if lesson and i<64:
  protect(np.array([tuple(slab.matrix_world@Vector((.925,.15,.031)))]),i)
 elif not ((design or lesson) and 148<=i<229):protect(np.array([tuple(slab.matrix_world@Vector(pt)) for pt in slab.bound_box]),i)
 if slab.location.z-extent<-.001 or ground<-.001:errors.append(i)
 if i%10==0 and not test:write('progress.json',dict(line='角色骨骼与钢板接触检查 '+str(i+1)+' / '+str(count),percent=13))
 if i%50==0:print('POSE',i,'CONTACT',contacts[-2:],flush=True)
if focus:
 if contacts or errors:raise ValueError('单帧接触异常 '+str((errors,contacts[:8])))
 lift_lesson.detail_views(s,d,design,sites,focus)
else:
 framing_result=fit_camera()
 if lesson:
  write('lesson.json',dict(start=294,centres=lift_lesson.centres(cores,framing_result,params.get('unreal')),trace=lift_lesson.corner_path(views,corners,framing_result,params.get('unreal')),
    actors=[dict(frames=len(samples),outside=min(samples)>0,integratedHelmet=bool(people[j][2].get('built_in_shell'))) for j,samples in enumerate(clearances)]))
 print('CONTACTS',len(contacts),contacts[:10],flush=True)
 if '--check-motion' in sys.argv:
  if contacts or errors:raise ValueError(str((errors,contacts[:8])))
  sys.exit(0)
 if test:
  if errors or contacts:raise ValueError('试渲接触异常 '+str((errors,contacts[:8])))
  for i in selected:
   write('progress.json',dict(line='试渲 · 检查人物与机位 '+str(selected.index(i)+1)+' / '+str(len(selected)),percent=15))
   render(i)
  sys.exit(0)
 if contacts or errors:raise ValueError('接触检查未通过 '+str((errors,contacts[:8])))
 if not design:
  from lift_output import encode
  s.frame_set(1);b.ops.wm.save_as_mainfile(filepath=str(base)+'.blend',compress=True)
  encode(base,params)
