# Runs only through the local MCP plugin. Never clear the artist's open file.
import bpy,math,json
from mathutils import Vector,Matrix
name='Starlight '+job['tag']
if job['op']=='push':
    with bpy.data.libraries.load(job['base']+'.blend',link=False) as (src,dst):
        dst.collections=[]
        dst.objects=src.objects
    col=bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    col['starlight']=job['tag']
    col['revision']=job['revision']
    previous=[c for c in bpy.context.scene.collection.children if c!=col and c.get('starlight')==job['tag']]
    for c in previous:c.hide_viewport=True;c.hide_render=True
    for o in dst.objects:
        if o is None:continue
        col.objects.link(o)
        if o.type=='CAMERA' and 'distance' in o:bpy.context.scene.camera=o
    bpy.context.scene.frame_start=1;bpy.context.scene.frame_end=job['count']
    bpy.context.scene.render.fps=round(job['fps']);bpy.context.scene.render.fps_base=round(job['fps'])/job['fps']
    bpy.context.scene.frame_set(1)
else:
    col=next((c for c in bpy.context.scene.collection.children if c.get('starlight')==job['tag'] and not c.hide_viewport),None)
    if not col or col.get('revision')!=job['revision']:raise RuntimeError('当前项目或版本不一致，请重新推送')
    def yUp(v):return [v.x,v.z,-v.y]
    out={'items':[]}
    for obj in col.objects:
        mat=obj.matrix_world
        if obj.type=='CAMERA' and 'distance' in obj:
            target=mat.translation+mat.to_quaternion()@Vector((0,0,-obj['distance']))
            out['camera']=dict(position=yUp(mat.translation),target=yUp(target),fov=math.degrees(2*math.atan(obj.data.sensor_height/(2*obj.data.lens))))
        uid=obj.get('sl_id')
        if not uid:continue
        a,b,c=mat.to_scale()
        out['items'].append(dict(id=uid,position=yUp(mat.translation),scale=[a,c,b],rotation=[math.degrees(v) for v in yUp(Vector(mat.to_euler('YZX')))]))
        if uid==job.get('mesh'):
            if any(o.type=='ARMATURE' for o in obj.children_recursive):raise RuntimeError('骨骼角色请在人物工作室修改')
            prior=list(bpy.context.selected_objects)
            active=bpy.context.view_layer.objects.active
            world=obj.matrix_world.copy()
            if obj.animation_data or obj.parent:raise RuntimeError('请在设置动画和物理前回收网格')
            try:
                bpy.ops.object.select_all(action='DESELECT')
                obj.matrix_world=Matrix.Identity(4)
                bpy.context.view_layer.update()
                for o in [obj,*obj.children_recursive]:o.select_set(True)
                bpy.ops.export_scene.gltf(filepath=job['base']+'.glb',use_selection=True,export_apply=True,export_animations=False)
            finally:
                obj.matrix_world=world
                bpy.ops.object.select_all(action='DESELECT')
                for o in prior:o.select_set(True)
                bpy.context.view_layer.objects.active=active
    with open(job['base']+'.pull','x') as stream:json.dump(out,stream)
