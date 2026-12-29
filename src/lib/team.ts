import {keyOf,type Need} from './requirements.ts'
import type {SceneDoc} from './sceneDoc.ts'

export type Phase='排队中'|'等待交接'|'进行中'|'已核验'|'失败'|'受阻'|'已暂停'
export type Ticket=Need & {i:number;found?:unknown}
export type Step={role:string;task:string;phase:Phase;note:string}
export type Batch={id:string;session:string|null;owner:string;time:number;steps:Record<string,Step>;complete:boolean}
export type Snapshot={scene:SceneDoc;warnings:string[];revision:string}
export function verifyItems(snapshot:Snapshot,tasks:Need[]){
  if(snapshot.warnings.length)throw Error(snapshot.warnings[0])
  const missing=tasks.filter(t=>!snapshot.scene.items.some(i=>keyOf(i.name||i.id)===keyOf(t.name)&&i.visible&&
    (i.type!=='model'||!!i.src)))
  if(missing.length)throw Error('未找到可见物件 '+missing.map(t=>t.name).join('、'))
}
export function mergePlan<T extends Need & {checked:boolean}>(old:T[],needs:Need[]){
  return needs.map(n=>{
    const prior=old.find(o=>n.kind===o.kind&&n.name===o.name&&n.detail===o.detail)
    return prior?{...prior}:{...n,checked:true}
  })
}
// 同一工作室一次只处理一项，场景在人物、设备及既有资产都可用后才接手。
export async function collaborate<T extends Ticket>(jobs:T[],hooks:{
  stop:()=>boolean;execute:(job:T)=>Promise<string>;verify:()=>Promise<void>
  state:(job:T,phase:Phase,note:string)=>void;finish?:(()=>Promise<void>)
}){
  const pending=new Set(jobs)
  const failed:string[]=[]
  const update=hooks.state
  const showBlocked=(reason:string)=>{
    for(const job of pending)update(job,hooks.stop()?'已暂停':'受阻',reason)
    pending.clear()
  }
  async function lane(rows:T[]){
    for(const job of rows){
      if(hooks.stop())return
      pending.delete(job)
      update(job,'进行中','')
      try{update(job,'已核验',await hooks.execute(job))}
      catch(e){
        const msg=e instanceof Error?e.message:String(e)
        if(hooks.stop()&&msg.startsWith('已暂停'))update(job,'已暂停',msg)
        else {failed.push(job.name);update(job,'失败',msg)}
      }
    }
  }
  try{
    const upstream=jobs.filter(j=>j.kind!=='场景')
    await lane(upstream.filter(j=>j.found))
    const result=await Promise.allSettled((['人物','设备'] as const).map(k=>lane(upstream.filter(j=>!j.found&&j.kind===k))))
    for(const r of result)if(r.status==='rejected')throw r.reason
    if(hooks.stop()){showBlocked('未继续派发');return}
    if(failed.length)throw Error('等待修复 '+failed.join('、'))
    await hooks.verify()
    if(hooks.stop()){showBlocked('未继续派发');return}
    await lane(jobs.filter(j=>j.kind==='场景'))
    if(hooks.stop()){showBlocked('未继续派发');return}
    if(failed.length)throw Error('等待修复 '+failed.join('、'))
    if(hooks.finish)await hooks.finish()
  }catch(e){showBlocked(e instanceof Error?e.message:String(e));throw e}
}

export function teamContext(batch:Batch|null,role:string,owner:string){
  if(!batch)return []
  return Object.values(batch.steps).sort((a,b)=>Number(b.role===role)-Number(a.role===role)).map(s=>{
    const stale=owner!==batch.owner&&!batch.complete&&['排队中','等待交接','进行中'].includes(s.phase)
    return {...s,...(stale?{phase:'待核对',note:'窗口已重载，请核对工作室记录'}:{})}
  })
}

export function inventory(scene:SceneDoc){
  return scene.items.filter(i=>i.type==='model'&&i.src).map(item=>{
    const name=item.name||item.id
    const kind:Need['kind']=/character-|操作工|救援工|工人|班组长|员工|检修工|焊工|司机|人物|角色/.test((item.src||'')+' '+name)?'人物':
      /厂房|仓储|环境|地面|安全线|吨袋|车间|围墙/.test(name)?'场景':'设备'
    return {name,kind,detail:'',checked:false}
  })
}
