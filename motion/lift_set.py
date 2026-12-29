"""Build only in the seven separated work bays, outside the animated corridor."""
def assemble(design, sites, stock, cube, rod, steel, dark, blue, wood):
    for bay,kind in design['layout'].items():
        x,y=sites[bay]
        if kind=='plates':
            stock(x,y,int(design['stackLayers']))
        elif kind=='pipes':
            for dy in (-.88,.88):
                cube('方木',(x,y+dy,.05),(1.62,.13,.1),wood,.005)
            for row in range(3):
                for k in range(6-row):
                    xx=x+(k-2.5+row*.5)*.248
                    z=.222+.214*row
                    rod((xx,y-1.42,z),(xx,y+1.42,z),.122,steel)
        elif kind=='cabinets':
            for dx in (-.45,.45):
                cube('工具柜',(x+dx,y,.84),(.86,.62,1.68),blue,.024)
                for side in (-1,1):
                    cube('柜门',(x+dx+side*.209,y-.321,.85),(.41,.02,1.6),blue,.009)
                    cube('拉手',(x+dx+side*.074,y-.36,.82),(.027,.05,.22),steel,.005)
                    for j in range(4):
                        cube('通风条',(x+dx+side*.209,y-.334,1.32+.045*j),(.27,.012,.015),dark)
        elif kind=='pallets':
            for i in range(5):
                for a in (-.57,0,.57):
                    cube('托盘梁',(x+a,y,.054+i*.15),(.11,1.36,.108),wood,.005)
                for j in range(7):
                    cube('托盘板',(x,y+(j-3)*.2,.129+i*.15),(1.46,.165,.042),wood,.004)
        elif kind=='rack':
            for a in (-.88,.88):
                for dy in (-.56,.56):
                    cube('料架立柱',(x+a,y+dy,1.14),(.075,.075,2.28),blue,.006)
            for z in (.15,.81,1.47,2.13):
                cube('料架横板',(x,y,z),(1.72,1.16,.065),dark,.006)
                if z<2:
                    for k in range(3):
                        cube('周转箱',(x+(k-1)*.52,y,z+.2),(.48,.76,.33),steel,.018)

def install_equipment(path, settings, sites):
    import bpy, math
    from mathutils import Vector, Matrix
    before=set(bpy.context.scene.objects)
    if 'FINISHED' not in bpy.ops.import_scene.gltf(filepath=str(path)):
        raise ValueError('无法导入设备')
    new=set(bpy.context.scene.objects)-before
    if not new or any(o.type not in ('MESH','EMPTY') or o.animation_data for o in new):
        raise ValueError('设备必须是静态网格')
    bpy.context.view_layer.update()
    rot=Matrix.Rotation(math.radians(settings['yaw']),4,'Z')
    points=[rot@o.matrix_world@Vector(p) for o in new if o.type=='MESH' for p in o.bound_box]
    lo,hi=[Vector([fn(p[i] for p in points) for i in range(3)]) for fn in [min,max]]
    factor=settings['size']/max(hi-lo)
    x,y=sites[settings['bay']]
    center=Vector(((lo.x+hi.x)/2,(lo.y+hi.y)/2,lo.z))
    transform=Matrix.Translation((x,y,0))@Matrix.Scale(factor,4)@Matrix.Translation(-center)@rot
    for o in new:
        if not o.parent:o.matrix_world=transform@o.matrix_world
        if o.type!='MESH':continue
        triangles=sum(max(1,len(face.vertices)-2) for face in o.data.polygons)
        if triangles>180000:
            # This is a background prop. Limit it before the first proof, never mutate the source GLB.
            bpy.ops.object.select_all(action='DESELECT')
            o.select_set(True)
            bpy.context.view_layer.objects.active=o
            simplify=o.modifiers.new('背景设备减面','DECIMATE')
            simplify.ratio=120000/triangles
            if 'FINISHED' not in bpy.ops.object.modifier_apply(modifier=simplify.name):
                raise ValueError('无法精简背景设备')
            o['source_triangles']=triangles
            o['output_polygons']=len(o.data.polygons)
        for mat in o.data.materials:
            if not mat or not mat.node_tree:continue
            for node in mat.node_tree.nodes:
                if node.type=='BSDF_PRINCIPLED':
                    socket=node.inputs['Roughness']
                    if not socket.is_linked:socket.default_value=settings['roughness']
    bpy.context.view_layer.update()
    # Freeze nested GLTF transforms, so the UE exchange treats equipment as scenery.
    for o in new:
        if o.type=='MESH':
            world=o.matrix_world.copy()
            o.parent=None
            o.matrix_world=world
