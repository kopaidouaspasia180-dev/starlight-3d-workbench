import {report} from './dispatch'
import type {Need} from './requirements'
async function request(url:string,init?:RequestInit){
  const res=await fetch(url,init)
  const data=await res.json()
  if(!res.ok)throw Error(data.error?.message||data.error||'工作室请求失败')
  return data
}
export async function characterCard(workspace:string,task:Need,image?:File){
  const key='studio:character:'+workspace+':'+task.name
  let id=localStorage.getItem(key)
  const headers={'Content-Type':'application/json'}
  if(!id){
    const card=await request('/api/characters',{method:'POST',headers,body:JSON.stringify({name:task.name})})
    if(!card.id)throw Error('角色工作室没有返回角色编号')
    id=String(card.id)
    localStorage.setItem(key,id)
  }
  const url='/api/characters/'+encodeURIComponent(id)+'/early'
  const current=await request(url)
  if(!current.features)await request(url,{method:'PATCH',headers,body:JSON.stringify({features:task.name+' · '+task.detail})})
  if(image&&!current.source)await request(url+'/source',{method:'PUT',body:image})
  return id
}
export function jobKey(workspace:string,task:Need){return 'studio:job:'+workspace+':'+task.kind+':'+task.name}
export async function imageModel(workspace:string,task:Need,image:File|undefined,brief:string){
  const key=jobKey(workspace,task)
  let id=localStorage.getItem(key)
  const kind=task.kind==='人物'?'character':'device'
  if(!id){
    if(!image)throw Error('需要原图')
    const data=await request('/api/device/generate',{method:'POST',headers:{'Content-Type':image.type,'X-Workspace':workspace,'X-Model-Name':btoa(unescape(encodeURIComponent(task.name))),'X-Model-Kind':kind,'X-Production':'1'},body:image})
    if(!data.id)throw Error('未返回图生三维任务号')
    id=String(data.id)
    localStorage.setItem(key,id)
  }
  for(let i=0;i<240;i++){
    const data=await request('/api/device/task?id='+encodeURIComponent(id))
    if(data.workspace!==workspace)throw Error('任务项目不匹配')
    if(data.placed&&data.file){localStorage.removeItem(key);return kind+':'+data.file}
    if(data.sceneError)throw Error(data.sceneError)
    if(['failed','cancelled'].includes(data.status)){localStorage.removeItem(key);throw Error(data.error||'图生三维失败')}
    report(workspace,task.kind,brief,'图生三维 '+Math.round((data.progress||0)*100)+'%')
    await new Promise(resolve=>setTimeout(resolve,4000))
  }
  throw Error('生成仍在进行，重新核对可继续查询')
}

export async function design(workspace:string,task:Need,video:string,brief:string,stop:()=>boolean,plan:Need[]){
  const call=async(view:string,character?:string)=>{
    if(stop())throw Error('已暂停，已保存的设计图可以复用')
    report(workspace,task.kind,brief,task.kind==='场景'?'GPT 规划 · Blender 搭建':'GPT Image · '+view)
    return request('/api/oc/art',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspace,task,video,view,character,confirmed:true,plan})})
  }
  if(task.kind==='场景')return await call('environment')
  const source=await call('source')
  const image=new File([Uint8Array.from(atob(source.png),(c:string)=>c.charCodeAt(0))],task.name+'.png',{type:'image/png'})
  if(task.kind==='设备')return {image,path:source.path}
  const character=await characterCard(workspace,task,image)
  for(const part of ['head','body','full']){
    for(const angle of part==='full'?['front','side','back']:['front','left','right','back'])await call(part+'-'+angle,character)
  }
  await call('register',character)
  const pending=await request('/api/requests/current')
  if(!pending)await request('/api/requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({characterId:character,kind:'models'})})
  return {path:source.path,character,queued:!pending||pending.characterId===character&&pending.kind==='models'}
}
