"""Geometry checks for the bundled Blender action, in source frames (zero-based)."""
import bpy as b, numpy as np, math, json, sys, hashlib
from pathlib import Path
from mathutils.bvhtree import BVHTree

def inspect_rig(report):
    s=b.context.scene
    actors=['Operator','Helper','Responder','Supervisor','Observer','RearWorker']
    objs={k:b.data.objects[k] for k in actors+['HardHat5','EndMill']}
    body=next(o for o in objs['Operator'].children if o.type=='MESH')
    groups={}
    for i,v in enumerate(body.data.vertices):
        if v.groups:
            name=body.vertex_groups[max(v.groups,key=lambda x:x.weight).group].name
            groups.setdefault(name,[]).append(i)
    right={i for k,g in groups.items() if k.endswith('.R') and k.split('_')[0].split('.')[0] in ['thumb','index','ring','middle','little','hand','lower'] and 'leg' not in k for i in g}
    arm=set(groups['upper_arm.R'])
    faces=[list(p.vertices) for p in body.data.polygons]
    def builder(poly):
        ids,idx=np.unique([j for p in poly for j in p],return_inverse=True)
        local=[q.tolist() for q in np.split(idx,np.cumsum([len(p) for p in poly])[:-1])]
        return lambda v:BVHTree.FromPolygons(v[ids],local)
    glove=builder([p for p in faces if right.intersection(p)])
    rest=builder([p for p in faces if not right.intersection(p) and not arm.intersection(p)])
    errors=[]
    positions={k:{} for k in objs}
    for f in list(range(43,328))+list(range(366,818)):
        s.frame_set(f+1)
        if f<=327:
            ev=body.evaluated_get(b.context.evaluated_depsgraph_get())
            vs=np.empty(len(ev.data.vertices)*3,dtype='f')
            ev.data.vertices.foreach_get('co',vs)
            v=vs.reshape(-1,3)
            if glove(v).overlap(rest(v)):errors.append('源帧 %d 右手或前臂与躯干附件相交'%f)
        else:
            for k,o in objs.items():positions[k][f]=np.array(o.matrix_world.translation)
            if not s.camera or not all(math.isfinite(x) for x in s.camera.matrix_world.translation):errors.append('摄影机异常 %s'%f)
    hat=positions['HardHat5'];p=positions['Operator'];axis=positions['EndMill']
    dist=lambda a,b:round(float(np.linalg.norm((a-b)[:2])),3)
    spin=np.unwrap([math.atan2(*(p[f]-axis[f])[:2]) for f in range(420,560)])
    turns=round(float(abs(spin[-1]-spin[0])/(2*math.pi)),2)
    if turns<1:errors.append('绕轴运动不足一圈')
    if dist(hat[463],hat[492])<.35 or hat[480][2]-hat[492][2]<.35 or hat[494][2]<=hat[492][2]:errors.append('帽子横向位移或回弹异常')
    if dist(p[588],p[610])<.35:errors.append('人体离轴后水平位移不足')
    runs={k:max(dist(positions[k][631],positions[k][f]) for f in range(632,818)) for k in actors[1:]}
    if min(runs.values())<.3:errors.append('赶来角色位移不足')
    data=dict(handFrames=285,hatTravelM=dist(hat[463],hat[492]),operatorTravelM=dist(p[588],p[610]),turns=turns,runs=runs,errors=errors[:10],errorCount=len(errors))
    Path(report).write_text(json.dumps(data,ensure_ascii=False,indent=2))
    if errors:raise RuntimeError(errors[0])
    return data

if __name__=='__main__':inspect_rig(sys.argv[-1])
