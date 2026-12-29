export async function callShot(workspace:string,op:string,data:object={}){
  const res=await fetch('/api/oc/shot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,workspace,op})})
  const body:any=await res.json()
  if(!res.ok)throw Error(body.error||'镜头任务失败')
  return body
}
export function media(workspace:string,name:string){
  return '/api/oc/shot-file?'+new URLSearchParams({workspace,name})
}
export function sample(keys:any[],id:string,frame:number){
  const seq=keys.filter(k=>k.id===id)
  if(!seq.length)return null
  const next=seq.findIndex(k=>k.frame>=frame)
  if(next<0)return seq.at(-1)
  if(next===0)return seq[0]
  const a=seq[next-1],b=seq[next],t=(frame-a.frame)/(b.frame-a.frame)
  const mix=(x:number,y:number)=>x+(y-x)*t
  const v=(k:string)=>a[k].map((x:number,i:number)=>mix(x,b[k][i]))
  return {position:v('position'),...(id==='@camera'?{target:v('target'),fov:mix(a.fov,b.fov)}:{rotation:v('rotation'),scale:v('scale')})}
}
