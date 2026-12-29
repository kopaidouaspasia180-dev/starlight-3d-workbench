"""Export only the existing two workbench actors and their supporting materials to a new build."""
import bpy as b
import sys
from pathlib import Path
output=Path(sys.argv[-1])
if output.exists() or output.name!='workshop.blend':raise ValueError('需要全新的输出目录')
scene=b.context.scene
scene.frame_set(101)
items={'Floor','Helper','Supervisor','Helper_Crew1','Supervisor_Crew1','HelperCap','SupervisorCap'}
for name in ('15 堆垛钢板 · 轧痕','04 烤蓝钢 · 磨损','11 粉化的水泥灰墙','08 旧蓝漆','PalletWood'):
    b.data.materials[name].use_fake_user=True
scene.timeline_markers.clear()
scene.animation_data_clear()
scene.camera=None
scene.render.filepath='//render/'
for o in list(b.data.objects):
    if o.name not in items:b.data.objects.remove(o,do_unlink=True)
for n in items:
    o=b.data.objects[n]
    if o.type=='ARMATURE':
        poses={p.name:p.matrix_basis.copy() for p in o.pose.bones}
        o.animation_data_clear()
        for p in o.pose.bones:p.matrix_basis=poses[p.name]
    else:o.animation_data_clear()
for a in b.data.actions:a.use_fake_user=False
for i in b.data.images:i.use_fake_user=False
b.data.orphans_purge(do_recursive=True)
for i in b.data.images:
    if i.type in {'RENDER_RESULT','COMPOSITING'}:continue
    if not i.packed_file:raise ValueError('纹理未内嵌 '+i.name)
    i.filepath_raw='//'+i.name+'.png'
    for f in i.packed_files:f.filepath=i.filepath_raw
assert set(b.data.objects.keys())==items and not b.data.texts and not b.data.libraries
print('Packaged models',len(items),'images',len(b.data.images))
b.ops.wm.save_as_mainfile(filepath=str(output),compress=True,relative_remap=False)
