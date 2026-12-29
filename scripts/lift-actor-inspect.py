import bpy as b,sys
b.context.scene.frame_set(101)
def inspect(r):
    print('ACTOR',r.name, len(r.data.bones), list(r.scale),r.matrix_world)
    for n in ['head','hips','foot.L','hand.R']:
        bone=r.data.bones[n]
        print('REST',n,*[round(v,4) for v in bone.head_local])
    for o in r.children:
        print('SKIN',o.name,len(o.data.vertices) if o.type=='MESH' else '-',list(o.dimensions),o.matrix_local)
inspect(b.data.objects['Helper'])
b.ops.import_scene.gltf(filepath=sys.argv[-1])
inspect(next(o for o in b.context.selected_objects if o.type=='ARMATURE'))
for o in b.context.selected_objects:
 if o.type=='MESH':
  print("MESH",o.name,o.parent_type,o.parent_bone,o.find_armature(),len(o.vertex_groups),sum(1 for v in o.data.vertices if not v.groups),len(o.data.vertices),[x.type for x in o.modifiers],o.matrix_local)
