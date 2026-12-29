"""Headless verification of files produced by the workbench, no rendering."""
import bpy as b,json,sys,hashlib
from pathlib import Path
d=Path(sys.argv[-1])
m=json.loads((d/'manifest.json').read_text())
report={}
for name,h in m['files'].items():
    assert Path(name).name==name and hashlib.sha256((d/name).read_bytes()).hexdigest()==h
    if not name.endswith('.fbx'):continue
    b.ops.wm.read_factory_settings(use_empty=True)
    assert 'FINISHED' in b.ops.import_scene.fbx(filepath=str(d/name),anim_offset=1)
    objs=list(b.context.scene.objects)
    assert objs
    report[name]=dict(objects=len(objs))
    if name in ('Helper.fbx','Supervisor.fbx'):
        rig=next(o for o in objs if o.type=='ARMATURE')
        action=rig.animation_data.action
        frames=action.frame_range
        report[name].update(bones=len(rig.pose.bones),start=frames[0],end=frames[1])
        assert abs(frames[1]-frames[0]-530)<.1,report
        assert any(o.type=='MESH' and o.find_armature()==rig for o in objs)
    if name=='Camera.fbx':assert any(o.type=='CAMERA' for o in objs)
print('FBX VERIFIED',json.dumps(report))
