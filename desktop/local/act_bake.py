"""Apply local pose deltas, then check the saved take in a separate Blender invocation."""
import bpy as b,sys,json,math,numpy as np
from mathutils import Quaternion as Q
from mathutils.bvhtree import BVHTree
from pathlib import Path
s=b.context.scene
args=sys.argv[sys.argv.index('--')+1:];d=Path(args[0])
obj=b.data.objects
rigs=['Helper','Supervisor']
assert (s.frame_start,s.frame_end,s.render.fps)==(1,150,30)
def apply(rows):
 for f,row in enumerate(rows):
    if not row:continue
    s.frame_set(f+1)
    for k,joints in row.items():
        r=obj[k];cap=obj[k+'Cap']
        head=r.pose.bones['head']
        rel=(r.matrix_world@head.matrix).inverted()@cap.matrix_world
        for name,values in joints.items():
            bone=r.pose.bones[name];axes=bone.bone.matrix_local.to_quaternion()
            q=Q((1,0,0,0))
            for axis,deg in zip(((1,0,0),(0,1,0),(0,0,1)),values):
                q=q@Q(axis,math.radians(deg))
            bone.rotation_quaternion=bone.rotation_quaternion@axes.inverted()@q@axes
            bone.keyframe_insert(data_path='rotation_quaternion',frame=f+1)
        if 'chest' in joints or 'head' in joints:
            b.context.view_layer.update()
            m=r.matrix_world@head.matrix@rel
            cap.location=m.translation;q=m.to_quaternion()
            if q.dot(cap.rotation_quaternion)<0:q.negate()
            cap.rotation_quaternion=q
            for prop in ['location','rotation_quaternion']:cap.keyframe_insert(data_path=prop,frame=f+1)
 s.frame_set(85)
 b.ops.wm.save_as_mainfile(filepath=str(d/'动作工程.blend'),compress=True)
def mesh(o):
 ev=o.evaluated_get(b.context.evaluated_depsgraph_get());me=ev.data
 pts=np.empty(len(me.vertices)*3,dtype='f');me.vertices.foreach_get('co',pts)
 m=np.array(ev.matrix_world);v=pts.reshape(-1,3)@m[:3,:3].T+m[:3,3]
 return [v,v.min(0),v.max(0),None,me]
def tree(data):
 if data[3] is None:
    me=data[4];me.calc_loop_triangles()
    tris=np.empty(3*len(me.loop_triangles),dtype='i');me.loop_triangles.foreach_get('vertices',tris)
    data[3]=BVHTree.FromPolygons(data[0].tolist(),tris.reshape(-1,3).tolist(),all_triangles=True)
 return data[3]
def overlap(a,b):
 return not ((a[2]<b[1]).any() or (b[2]<a[1]).any()) and bool(tree(a).overlap(tree(b)))
def verify(rows):
 issues={};total=0;worst=0;floor=10;drift=0;start=None
 def flag(what):issues.setdefault(what,[]).append(f)
 times=set(range(150))|{i/4 for i in range(72*4,111*4+1)}|{i/4 for i in range(127*4,149*4+1)}
 for i,row in enumerate(rows):
    if row and i<149:times.update([i+.25,i+.5,i+.75])
 samples=[]
 for f in sorted(times):
    s.frame_set(int(f)+1,subframe=f-int(f))
    people=[[mesh(obj[k+'_Crew1']),mesh(obj[k+'Cap'])] for k in rigs]
    boards=[mesh(obj[k]) for k in ['底板','夹层','锈面板','背面折板']]
    for j,p in enumerate(people):
        low=min(o[1][2] for o in p);floor=min(floor,float(low))
        if low<-.002:flag(['蓝衣工人穿地','同伴穿地'][j])
        if low>.085 and not (76<=f<=88 and j==0):flag(['蓝衣工人离地过高','同伴离地过高'][j])
        if any(overlap(x,y) for x in p for y in boards):flag(['蓝衣工人穿板','同伴穿板'][j])
    if any(overlap(a,c) for a in people[0] for c in people[1]):flag('两人动作相交')
    r=obj['Helper']
    if f<=55 and f==int(f):
        hand=r.matrix_world@r.pose.bones['hand.R'].tail
        grip=obj['侧导臂'].matrix_world.translation+obj['侧导臂'].matrix_world.col[2].xyz*.5
        dist=(hand-grip).length;worst=max(worst,dist)
        if dist>.032:flag('扶板右手脱离握点')
    if 73<=f<=75:
        p=(r.matrix_world@r.pose.bones['foot.R'].head).xy
        if start is None:start=p
        drift=max(drift,(p-start).length)
        if (p-start).length>.025:flag('支撑脚滑动')
    if int(f)==f:
        coords={name:[round(float(c),4) for c in r.matrix_world@r.pose.bones[name].head] for name in ['hips','chest','head','foot.L','foot.R','hand.L','hand.R']}
        samples.append(dict(frame=int(f),joints=coords,lowZ=[round(float(min(o[1][2] for o in person)),4) for person in people],issues=[k for k,v in issues.items() if v[-1]==f]))
    total+=1
    if total%20==0:print('ACT',total,len(times),flush=True)
 (d/'逐帧接触.json').write_text(json.dumps(samples,ensure_ascii=False))
 report=dict(samples=total,minZ=round(floor,4),gripMM=round(worst*1000,2),slideMM=round(drift*1000,2),
             issues=[dict(name=k,frame=round(v[0]),first=v[0],last=v[-1],count=len(v))for k,v in issues.items()])
 (d/'动作检查.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
 print(report)
rows=json.loads((d/'curves.json').read_text())
if args[1]=='apply':apply(rows)
elif args[1]=='verify':verify(rows)
elif args[1]=='proof':
 for i,n in enumerate([55,80,85,93,103,142]):
    s.frame_set(n+1);s.render.filepath=str(d/f'p{n}.png')
    b.ops.render.render(write_still=True)
    print('PROOF',i+1,flush=True)
