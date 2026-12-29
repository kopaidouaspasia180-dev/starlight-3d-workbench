"""Export the bundled Blender scene for interactive scrubbing, in Blender Z-up coordinates."""
import bpy as b,json,sys,math
from pathlib import Path
from mathutils import Vector,Quaternion
out=Path(sys.argv[-1]);out.mkdir(exist_ok=True,parents=True)
s=b.context.scene
rigs=['Helper','Supervisor']
def obj(k):return s.objects[k]
def vec(v):return [round(x,7) for x in v]
def tr(m):return [*vec(m.translation),*vec(m.to_quaternion()),*vec(m.to_scale())]
tracks={}
moving=['底板','夹层','锈面板','背面折板','侧导臂']
for k in rigs:
 r=obj(k)
 print(k,len(r.pose.bones),[(p.name,p.rotation_mode) for p in r.pose.bones if p.name in ['head','upper_arm.L','chest']])
 print('skin',obj(k+'_Crew1').parent.name,len(obj(k+'_Crew1').data.vertices))
 tracks[k]={'axes':{p.name:vec(p.bone.matrix_local.to_quaternion()) for p in r.pose.bones},'bones':[p.name for p in r.pose.bones]}
print('objects',len(s.objects),'camera',tr(s.camera.matrix_world),s.camera.data.lens)
print([(i.name,i.size[:])for i in b.data.images if i.users][:24])
frames=[]
for i in range(150):
 s.frame_set(i+1)
 row={k:tr(obj(k).matrix_world) for k in rigs+moving}
 for k in rigs:
    r=obj(k)
    row[k+'Bones']=[tr(p.parent.matrix.inverted()@p.matrix if p.parent else p.matrix) for p in r.pose.bones]
    row[k+'Hat']=tr((r.matrix_world@r.pose.bones['head'].matrix).inverted()@obj(k+'Cap').matrix_world)
 row['flange']=[vec(v.co) for v in obj('折边与握点').data.vertices]
 frames.append(row)
(out/'take.json').write_text(json.dumps(dict(tracks=tracks,frames=frames,camera=tr(s.camera.matrix_world),lens=s.camera.data.lens),separators=(',',':')))
s.frame_set(1)
for k in rigs:obj(k).data.pose_position='REST'
for o in s.objects:o.select_set(o.type in ('ARMATURE','MESH') and o.name!='折边与握点')
b.context.view_layer.update()
print(b.ops.export_scene.gltf(filepath=str(out/'scene.glb'),export_format='GLB',export_yup=False,export_animations=False,export_skins=True,export_rest_position_armature=True,export_image_format='JPEG',export_jpeg_quality=82,export_texcoords=True,export_cameras=False,export_lights=False,use_selection=True))

# Separate, poseable stock actor. No background props or event animation.
for o in s.objects:o.select_set(o.name in ('Helper','Helper_Crew1','HelperCap'))
s.frame_set(25)
r=obj('Helper');r.data.pose_position='POSE'
b.context.view_layer.update()
hat=obj('HelperCap')
hatbind=(r.matrix_world@r.pose.bones['head'].matrix).inverted()@hat.matrix_world
pose={p.name:vec(p.rotation_quaternion) for p in r.pose.bones}
(out/'actor.json').write_text(json.dumps(dict(pose=pose,hat=tr(hatbind))))
r.data.pose_position='REST'
r.animation_data_clear()
r.location=(0,0,0);r.rotation_quaternion=(1,0,0,0)
b.context.view_layer.update()
b.ops.export_scene.gltf(filepath=str(out/'actor.glb'),export_format='GLB',export_yup=False,export_animations=False,export_skins=True,export_rest_position_armature=True,export_image_format='JPEG',export_jpeg_quality=82,use_selection=True)
