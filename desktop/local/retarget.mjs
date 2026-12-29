import {Vector3,Quaternion,MathUtils} from 'three'
import {pack,apply} from './film-track.mjs'
const vec=(x=0,y=0,z=0)=>new Vector3(x,y,z)
const world=o=>o.getWorldPosition(vec())
const mid=(a,b)=>a?.length&&b?.length?[(a[0]+b[0])/2,(a[1]+b[1])/2]:null
const dist=(a,b,r)=>Math.hypot((a[0]-b[0])*r,a[1]-b[1])
// Follow a tapped torso. Stop at cuts or sustained detection loss.
export function follow(rows,click,aspect){
 const kept=[]
 let center=click,scale,missing=0,ambiguous=0
 for(const row of rows){
   const people=[]
   for(const pts of row.people){
     const top=mid(pts[2],pts[5]),hip=mid(pts[8],pts[11])
     if(!top||!hip)continue
     const len=dist(top,hip,aspect),c=mid(top,hip)
     if(len<.025||len>.75||scale&&(len>1.65*scale||len<.58*scale))continue
     const score=dist(c,center,aspect)
     if(score>(scale?Math.max(.045,scale*.84):len*1.15))continue
     people.push({f:row.frame,pts,len,c,score})
   }
   people.sort((a,b)=>a.score-b.score)
   const best=people[0]
   if(!best||people[1]&&people[1].score-best.score<best.len*.13){
     if(best)ambiguous++
     if(++missing>2)break
     continue
   }
   missing=0;center=best.c;scale=best.len;kept.push(best)
 }
 if(kept.length<3)throw Error('没有连续识别到这个人。请选择身体清楚的画面，点人物胸口或腰部。')
 const samples=kept.map((r,i)=>({...r,pts:r.pts.map((pt,j)=>{
   if(!pt.length)return []
   const neighbors=[kept[i-1],r,r,kept[i+1]].filter(a=>a?.pts[j].length)
   return [0,1].map(axis=>neighbors.reduce((s,a)=>s+a.pts[j][axis],0)/neighbors.length)
 })}))
 return {samples,ambiguous}
}
export function retarget(v,rows,click,camera){
 const {samples,ambiguous}=follow(rows,click,camera.aspect)
 const names={}
 v.nodes.forEach((n,i)=>{if(n.isBone)names[n.userData.name||n.name]=i})
 const bone=name=>v.nodes[names[name]]
 const height=2*camera.position.z*Math.tan(MathUtils.degToRad(camera.fov*.5)),width=height*camera.aspect
 const shoulder=world(bone('upper_arm.L')).lerp(world(bone('upper_arm.R')),.5)
 const spine=shoulder.distanceTo(world(bone('hips')))
 const lengths=samples.map(a=>a.len).sort((a,b)=>a-b)
 const scale=height*lengths[Math.floor(lengths.length/2)]/spine
 const facing=samples.filter(r=>r.pts[2][0]>r.pts[5][0]).length>samples.length/2
 const tracks={},missing=new Set()
 const record=(i,n)=>{(tracks[i]??=[]).push(pack(v.nodes[i],n))}
 for(const {f,pts} of samples){
   for(let i=0;i<v.nodes.length;i++)apply(v.nodes[i],[v.rest[i]],0)
   const center=mid(pts[8],pts[11])
   v.root.scale.setScalar(scale);v.root.rotation.y=facing?0:Math.PI
   v.root.position.add(vec((center[0]-.5)*width,(center[1]-.5)*height,0).sub(world(bone('hips'))))
   record(0,f)
   function aim(name,tip,a,b,depth){
     if(!a?.length||!b?.length){missing.add(f);return}
     const n=bone(name),end=Array.isArray(tip)?world(bone(tip[0])).lerp(world(bone(tip[1])),.5):world(bone(tip))
     const original=end.sub(world(n)),dir=vec((b[0]-a[0])*width,(b[1]-a[1])*height,0)
     if(dir.length()<.001){missing.add(f);return}
     // Front/back ambiguity is resolved only as a pose hint, never measured depth.
     const ratio=MathUtils.clamp(dir.length()/original.length(),.4,1)
     dir.z=depth*(facing?1:-1)*Math.sqrt(1-ratio*ratio)*original.length()
     const inv=n.parent.getWorldQuaternion(new Quaternion()).invert()
     const q=new Quaternion().setFromUnitVectors(original.normalize().applyQuaternion(inv),dir.normalize().applyQuaternion(inv))
     n.quaternion.premultiply(q).normalize()
     record(names[name],f)
   }
   aim('hips',['upper_arm.L','upper_arm.R'],center,mid(pts[2],pts[5]),0)
   for(const [side,j,k] of [['.L',2,8],['.R',5,11]]){
     aim('upper_arm'+side,'lower_arm'+side,pts[j],pts[j+1],.18)
     aim('lower_arm'+side,'hand'+side,pts[j+1],pts[j+2],.68)
     aim('upper_leg'+side,'lower_leg'+side,pts[k],pts[k+1],.56)
     aim('lower_leg'+side,'foot'+side,pts[k+1],pts[k+2],-.52)
   }
 }
 const found=new Set(samples.map(r=>r.f)),gaps=[]
 for(const [i,row] of rows.entries())if(!found.has(row.frame)){
   const end=(rows[i+1]?.frame??row.frame+1)-1
   if(gaps.at(-1)?.[1]===row.frame-1)gaps.at(-1)[1]=end
   else gaps.push([row.frame,end])
 }
 return {tracks,report:{gaps,first:samples[0].f,last:samples.at(-1).f,detected:samples.length,requested:rows.length,partial:missing.size,ambiguous}}
}
