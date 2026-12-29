"""Export only the frozen, reviewed revision. Animation samples are Blender world space."""
import bpy, sys, json, hashlib
from pathlib import Path
src=Path(bpy.data.filepath)
d=src.parent
receipt=json.loads((d/'approved.json').read_text())['receipt']
if hashlib.sha256(src.read_bytes()).hexdigest()!=receipt['sha256']:
    raise ValueError('审核工程已改变')
out=d/'UE'
out.mkdir()
s=bpy.context.scene
replay=s.get('replay_source_frames')==480
count,fps=(480,30) if replay else (531,25)
assert s.frame_start==1 and s.frame_end==count and s.render.fps==fps
s.frame_set(1)
files={}
# FBX does not translate emissive avatar shaders or Blender procedural colour ramps.
# Resolve packed base colour images into named files for the FBX texture exporter.
def standard(mat,rgb,rough,metal=0,image=None):
    tree=mat.node_tree
    tree.nodes.clear()
    shader=tree.nodes.new('ShaderNodeBsdfPrincipled')
    output=tree.nodes.new('ShaderNodeOutputMaterial')
    tree.links.new(shader.outputs[0],output.inputs['Surface'])
    shader.inputs['Base Color'].default_value=(*rgb,1)
    mat.diffuse_color=(*rgb,1)
    shader.inputs['Roughness'].default_value=rough
    shader.inputs['Metallic'].default_value=metal
    if image:
        tex=tree.nodes.new('ShaderNodeTexImage')
        tex.image=image
        tree.links.new(tex.outputs['Color'],shader.inputs['Base Color'])
for prefix,rgb,rough,metal in [
    ('12 混凝土',(.175,.167,.154),.86,0),('15 堆垛钢板',(.16,.19,.23),.46,.36),
    ('钢板氧化面',(.26,.105,.04),.53,.35),('04 烤蓝钢',(.071,.10,.139),.63,.26),
    ('08 旧蓝漆',(.035,.12,.25),.57,.15),('11 粉化',(.34,.33,.31),.8,0)]:
    for mat in bpy.data.materials:
        if mat.name.startswith(prefix) and mat.node_tree and not mat.get('lesson_map'):standard(mat,rgb,rough,metal)
if s.get('safety_lesson'):
    # Packed, generated Blender images need real file names for FBX/UE import.
    for mat in bpy.data.materials:
        if mat.get('lesson_map') not in ('Enamel','PlateScale','ConcreteWear','RolledSteel','SignalOrange','CrewCloth'):continue
        image=bpy.data.images[mat['lesson_map']]
        shader=next(n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
        filename=out/(image.name+'.png')
        image.file_format='PNG'
        image.save(filepath=str(filename))
        colour=bpy.data.images.load(str(filename),check_existing=False)
        standard(mat,(.35,.35,.35),shader.inputs['Roughness'].default_value,shader.inputs['Metallic'].default_value,colour)
        files[filename.name]=hashlib.sha256(filename.read_bytes()).hexdigest()
for actor in ['Helper','Supervisor']:
    body=s.objects[actor+'_Crew1']
    if not body.get('cast_source'):continue
    for i,slot in enumerate(body.material_slots):
        mat=slot.material
        if not mat or not mat.node_tree:continue
        image=next((n.image for n in mat.node_tree.nodes if n.type=='TEX_IMAGE' and n.image and n.image.colorspace_settings.name=='sRGB'),None)
        if not image:raise ValueError('缺少人物基础色贴图 '+mat.name)
        filename=out/f'{actor}_Base{i}.png'
        image.file_format='PNG'
        image.save(filepath=str(filename),quality=95)
        if not filename.is_file():raise RuntimeError('texture export failed')
        colour=bpy.data.images.load(str(filename),check_existing=False)
        standard(mat,(.36,.36,.36),.72,image=colour)
        files[filename.name]=hashlib.sha256(filename.read_bytes()).hexdigest()

def export(name,objects,animated):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:o.select_set(True)
    path=out/(name+'.fbx')
    result=bpy.ops.export_scene.fbx(filepath=str(path),use_selection=True,
        add_leaf_bones=False,bake_anim=animated,bake_anim_use_all_actions=False,
        bake_anim_use_nla_strips=False,bake_anim_simplify_factor=0,
        bake_anim_force_startend_keying=True,axis_forward='-Z',axis_up='Y',
        path_mode='COPY',embed_textures=True)
    if 'FINISHED' not in result or path.stat().st_size<1024:raise RuntimeError(name)
    files[path.name]=hashlib.sha256(path.read_bytes()).hexdigest()
crew=set()
for name in ['Helper','Supervisor']:
    pair=[s.objects[name],s.objects[name+'_Crew1']]
    crew.update(pair)
    export(name,pair,True)
fixed=[];moving=[];roof=[]
for o in s.objects:
    if o in crew or o.type not in ('MESH','CURVE') or o.get('built_in_shell'):continue
    if o.get('lift_roof'):
        roof.append(o)
        continue
    (moving if o.animation_data or o.parent else fixed).append(o)
export('Workshop',fixed,False)
export('Rigging',moving,True)
export('Camera',[s.camera],True)
from mathutils import Matrix
export('Roof',roof,False)
parts={}
for i,o in enumerate(moving):
    duplicate=o.copy()
    duplicate.animation_data_clear()
    duplicate.parent=None
    duplicate.matrix_world=Matrix.Identity(4)
    s.collection.objects.link(duplicate)
    bpy.context.view_layer.update()
    name=f'Part{i:02d}'
    export(name,[duplicate],False)
    parts[name]=o.name
    bpy.data.objects.remove(duplicate,do_unlink=True)
frames=[]
for f in range(1,count+1):
    s.frame_set(f)
    frames.append(dict(frame=f-1,lens=s.camera.data.lens,shift=s.camera.data.shift_x,
        roof=not roof[0].hide_render,objects={o.name:dict(loc=list(o.matrix_world.translation),quat=list(o.matrix_world.to_quaternion()),scale=list(o.matrix_world.to_scale()),matrix=[list(row) for row in o.matrix_world],visible=not o.hide_render)
                 for o in moving+[s.camera]}))
manifest=dict(source=receipt['sha256'],fps=fps,count=len(frames),files=files,
    parts=parts,camera=s.camera.name,sensorWidth=s.camera.data.sensor_width,frames=frames,
    lights=[dict(loc=list(o.location),quat=list(o.rotation_euler.to_quaternion()),matrix=[list(row) for row in o.matrix_world],energy=o.data.energy,
                 color=list(o.data.color),size=o.data.size) for o in s.objects if o.type=='LIGHT'])
(out/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,allow_nan=False))
