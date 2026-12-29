import {Quaternion} from 'three'
export const pack=(o,f)=>({f,p:o.position.toArray(),q:o.quaternion.toArray(),s:o.scale.toArray()})
export function insert(keys,key){
 const i=keys.findIndex(k=>k.f>=key.f)
 if(i<0)keys.push(key)
 else keys.splice(i,keys[i].f===key.f?1:0,key)
}
export function apply(o,keys,f){
 if(!keys?.length)return
 const i=keys.findIndex(k=>k.f>=f)
 const a=keys[i<0?keys.length-1:Math.max(0,i-1)],b=keys[i]||a
 const t=a===b?0:(f-a.f)/(b.f-a.f)
 o.position.fromArray(a.p).lerp({x:b.p[0],y:b.p[1],z:b.p[2]},t)
 o.scale.fromArray(a.s).lerp({x:b.s[0],y:b.s[1],z:b.s[2]},t)
 o.quaternion.fromArray(a.q).slerp(new Quaternion().fromArray(b.q),t)
}
