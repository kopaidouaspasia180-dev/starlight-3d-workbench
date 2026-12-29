"""Fit a compatible, already weighted CharaKit actor to a shot's animation rig."""
def attach(path,rig,old):
    import bpy as b
    from mathutils import Matrix
    previous=set(b.context.scene.objects)
    if 'FINISHED' not in b.ops.import_scene.gltf(filepath=str(path)):
        raise ValueError('人物导入失败')
    new=set(b.context.scene.objects)-previous
    armatures=[o for o in new if o.type=='ARMATURE']
    meshes=[o for o in new if o.type=='MESH' and o.select_get()]
    if len(armatures)!=1 or not meshes:
        raise ValueError('需要单套已绑定的 CharaKit 人物骨架')
    src=armatures[0]
    if set(src.data.bones.keys())!=set(rig.data.bones.keys()):
        raise ValueError('人物骨骼名称不兼容')
    for bone in rig.data.bones:
        other=src.data.bones[bone.name]
        if (bone.head_local-other.head_local).length>.005 or (bone.parent and bone.parent.name)!=(other.parent and other.parent.name):
            raise ValueError('人物静止姿态或层级不兼容 '+bone.name)
    b.ops.object.select_all(action='DESELECT')
    for o in meshes:
        if o.find_armature()!=src or not o.vertex_groups or any(len(v.groups)==0 for v in o.data.vertices):
            raise ValueError('存在未绑定的人物网格 '+o.name)
        if any(abs(o.matrix_local[i][j]-float(i==j))>.001 for i in range(4) for j in range(4)):
            raise ValueError('人物网格局部坐标不匹配')
        o.select_set(True)
    b.context.view_layer.objects.active=max(meshes,key=lambda o:len(o.data.vertices))
    if len(meshes)>1:b.ops.object.join()
    body=b.context.view_layer.objects.active
    for mod in body.modifiers:
        if mod.type=='ARMATURE':mod.object=rig
    body.parent=rig
    body.matrix_parent_inverse=Matrix.Identity(4)
    body.matrix_basis=Matrix.Identity(4)
    b.data.objects.remove(src,do_unlink=True)
    name=old.name
    b.data.objects.remove(old,do_unlink=True)
    body.name=name
    body['cast_source']=path.name
    # Known integrated helmet, determined from the exact local asset, not a filename.
    import hashlib
    body['integrated_helmet']=hashlib.sha256(path.read_bytes()).hexdigest()=='ae638c20a168dddf344a9b0d9bc406f53b69e9e2b2a9aaef3e41b6cfa6c7f26a'
    b.context.view_layer.update()
    return body
