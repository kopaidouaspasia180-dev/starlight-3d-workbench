import bpy
for n in ['Helper_Crew1','Floor','翻落钢板']:
 for m in bpy.data.objects[n].data.materials:
  print('MAT',m.name)
  for node in m.node_tree.nodes:
   if node.type=='TEX_IMAGE' and node.image:
    print('TEX',node.image.name,node.image.filepath,node.image.size[:],node.image.colorspace_settings.name,bool(node.image.packed_file))
   if node.type=='BSDF_PRINCIPLED': print('BASE',node.inputs['Base Color'].default_value[:],[(l.from_node.type,l.from_node.name) for l in node.inputs['Base Color'].links])
