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
export async function imageModel(workspace:string,task:Need,image:File|undefined,brief:string,stop=()=>false){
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
    if(stop())throw Error('已暂停查询，保留设备任务号')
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
  let character=''
  let source:any
  if(task.kind==='人物'){
    const {cards}=await request('/api/oc/linked-characters',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspace})})
    const matches=cards.filter((c:any)=>c.name===task.name)
    const existing=localStorage.getItem('studio:character:'+workspace+':'+task.name)
    const linked=matches.find((c:any)=>c.id===existing)??(matches.length===1?matches[0]:null)
    if(linked){
      character=linked.id
      source={path:linked.path}
      localStorage.setItem('studio:character:'+workspace+':'+task.name,character)
      const early=await request('/api/characters/'+character+'/early')
      if(early.candidates?.head&&early.candidates?.body)return finishCharacter(early)
    }
  }
  source=await call('source')
  const image=new File([Uint8Array.from(atob(source.png),(c:string)=>c.charCodeAt(0))],task.name+'.png',{type:'image/png'})
  if(task.kind==='设备')return {image,path:source.path}
  character=await characterCard(workspace,task,image)
  const state=await request('/api/characters/'+character+'/early')
  if(state.candidates?.head&&state.candidates?.body&&!await request('/api/requests/current'))return finishCharacter(state)
  for(const part of ['head','body','full']){
    for(const angle of part==='full'?['front','side','back']:['front','left','right','back'])await call(part+'-'+angle,character)
  }
  await call('register',character)
  async function finishCharacter(data:any){
    const headers={'Content-Type':'application/json'}
    const send=(url:string,body:unknown)=>request(url,{method:'POST',headers,body:JSON.stringify(body)})
    for(const [kind,to,label] of [['materials','proportion','材质与组装'],['rig','rig','骨骼绑定'],['expressions','expressions','表情与视线']]){
      if(stop())throw Error('已暂停，人物进度保存在工作室')
      const steps=['proportion','rig','expressions','finished']
      if(steps.indexOf(data.step)>=steps.indexOf(to))continue
      if(await request('/api/requests/current'))throw Error('工作室正在执行其他任务，请稍后继续')
      const input=kind==='materials'?{head:data.candidates.head.id,body:data.candidates.body.id}:{}
      const {request:job}=await send('/api/requests',{kind,characterId:character,input})
      report(workspace,'人物',brief,label)
      await send('/api/oc/character-job',{workspace,id:job.id})
      for(let n=0;;n++){
        if(n>1250||stop())throw Error('已暂停派发，可在人物工作室查看执行情况')
        await new Promise(resolve=>setTimeout(resolve,3000))
        const current=await request('/api/requests/current')
        if(current?.id!==job.id)break
        if(current.stage==='failed')throw Error(current.error?.message||current.error||label+'失败')
      }
      data=await request('/api/characters/'+character+'/early')
      if(data.step!==to)throw Error(label+'未通过工作室验收')
    }
    const {asset}=await send('/api/oc/character-publish',{workspace,character,name:task.name})
    return {path:source.path,character,asset}
  }
  let ticket=''
  for(let i=0;i<1800;i++){
    if(stop())throw Error('已暂停，已提交的角色任务可在人物工作室查看')
    const pending=await request('/api/requests/current')
    if(pending?.stage==='failed')throw Error(pending.error?.message||pending.error||'人物工作室有失败的请求，请先处理')
    if(ticket&&pending?.id!==ticket||!pending){
      const data=await request('/api/characters/'+character+'/early')
      if(data.candidates?.head&&data.candidates?.body)return finishCharacter(data)
      if(ticket)throw Error('任务已结束，未找到完整头身候选，请在人物工作室核对')
      const result=await request('/api/requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({characterId:character,kind:'models'})})
      ticket=result.request.id
    }else if(pending.characterId===character&&pending.kind==='models'){
      ticket=pending.id
      if(i%5===0)report(workspace,task.kind,brief,pending.line||'头身建模中')
    }else if(i%15===0)report(workspace,task.kind,brief,'等待人物工作室空闲')
    await new Promise(resolve=>setTimeout(resolve,3000))
  }
  throw Error('等待超时，请查看人物工作室任务')
}
