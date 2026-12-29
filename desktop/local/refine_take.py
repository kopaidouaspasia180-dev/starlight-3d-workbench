"""Refine final approach of the spotter on the baked lift take (run once, before bundling)."""
import bpy as b, numpy as np, sys
from mathutils import Vector as V, Matrix as M
from math import sqrt,radians
from pathlib import Path
# Reuse the analytical IK from 十不吊-五秒验证/动作.py
def chain(r,a,bone,side,goal,pole):
 # Analytical two-link IK with a knee/elbow pole. Preserve imported bone lengths.
 A=r.pose.bones[a+side];B=r.pose.bones[bone+side]
 root=A.head.copy();v=goal-root
 u=v.normalized();L=A.bone.length;l=B.bone.length
 d=max(abs(L-l)+.0005,min(v.length,L+l-.0003))
 normal=(pole-u*u.dot(pole)).normalized()
 adj=(L*L+d*d-l*l)/(2*d)
 joint=root+u*adj+normal*sqrt(max(0,L*L-adj*adj))
 def aim(p,vec):
    base=p.bone.matrix_local.to_3x3()
    q=(base@V((0,1,0))).rotation_difference(vec.normalized())
    R=q.to_matrix()@base
    p.matrix=M.Translation(p.head)@R.to_4x4()
 aim(A,joint-root);b.context.view_layer.update()
 aim(B,root+u*d-joint)
s=b.context.scene
r=s.objects['Supervisor'];body=s.objects['Supervisor_Crew1'];hat=s.objects['SupervisorCap']
def smooth(k):
 k=min(1,max(0,k))
 return k*k*(3-2*k)
def sole():
 ev=body.evaluated_get(b.context.evaluated_depsgraph_get())
 pts=np.empty(len(ev.data.vertices)*3,dtype='f');ev.data.vertices.foreach_get('co',pts)
 m=np.asarray(ev.matrix_world)
 return (pts.reshape(-1,3)@m[2,:3]).min()+m[2,3]
def update():b.context.view_layer.update()
for f in range(128,150):
 s.frame_set(f+1)
 u=smooth((f-127)/9);bend=smooth((f-132)/16)
 # Shift weight onto the planted right foot before bending both knees.
 offset=V((-.074,.056,-.238))*bend
 r.location+=offset;update()
 inv=r.matrix_world.inverted()
 for side,plant in [('.L',(2.885,.228,.117)),('.R',(2.645,-.002,.117))]:
    thigh,shin,foot=[r.pose.bones[k+side] for k in ['upper_leg','lower_leg','foot']]
    bones=[thigh,shin,foot];previous=[p.rotation_quaternion.copy() for p in bones]
    target=V(plant)
    if side=='.L':
        step=smooth((f-135)/11)
        target=V((2.93,.35,.117)).lerp(target,step)
        target.z+=.045*4*step*(1-step)
    chain(r,'upper_leg','lower_leg',side,inv@target,inv.to_3x3()@V((.79,-.56 if side=='.L' else -.95,0)))
    update()
    world=M.Rotation(radians(54 if side=='.L' else 36),3,'Z')
    foot.matrix=M.Translation(foot.head)@(inv.to_3x3()@world@foot.bone.matrix_local.to_3x3()).to_4x4()
    for p,q in zip(bones,previous):
        p.rotation_quaternion=q.slerp(p.rotation_quaternion,u)
        p.keyframe_insert(data_path='rotation_quaternion',frame=f+1)
    update()
 dz=.021-sole()
 offset.z+=dz;r.location.z+=dz;hat.location+=offset
 for ob in [r,hat]:ob.keyframe_insert(data_path='location',frame=f+1)
 update()
 print('SPOT',f,*[round((r.matrix_world@r.pose.bones[p].head).z,3) for p in ('hips','hand.L','hand.R','foot.R')],flush=True)
s.frame_set(85)
dst=Path(sys.argv[-1])
assert not dst.exists() and dst.suffix=='.blend'
b.ops.wm.save_as_mainfile(filepath=str(dst),compress=True)
