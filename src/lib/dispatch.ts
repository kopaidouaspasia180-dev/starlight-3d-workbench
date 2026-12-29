export type Report={role:string;task:string;status:string;time:number}
export const reportKey=(workspace:string)=>'starlight:reports:'+workspace
export function reports(workspace:string):Report[]{
  try{return JSON.parse(localStorage.getItem(reportKey(workspace))||'[]')}catch{return []}
}
export function report(workspace:string,role:string,task:string,status:string){
  const prior=reports(workspace).filter(r=>r.role!==role||r.task!==task)
  try{localStorage.setItem(reportKey(workspace),JSON.stringify([{role,task,status,time:Date.now()},...prior].slice(0,100)))}catch{return}
  window.dispatchEvent(new Event('starlight-report'))
}

// Film status belongs to the job in the selected chat. Legacy workspace-wide
// film receipts are ambiguous, so never show or transmit them in another chat.
export function conversationReports(workspace:string,id?:string|null):Report[]{
  const list=reports(workspace).filter(r=>!(r.role==='制片'&&r.task==='对话制作'))
  if(id===undefined)return list
  try{
    const job=JSON.parse(localStorage.getItem(filmKey(workspace,id)+':job')||'null')
    if(job?.id&&job.automatic){
      const status=job.error||job.result?.note||job.line
      if(status)return [{role:'制片',task:'对话制作',status,time:Number(job.id.split('-')[0])||0},...list]
    }
  }catch{/* Missing or corrupted local cache must not substitute another job. */}
  return list
}
import {filmKey} from './filmIntent.ts'
import {teamContext,type Batch} from './team.ts'
export const owner=crypto.randomUUID()
export const teamKey=(workspace:string)=>'starlight:team:v1:'+workspace
export function batchOf(workspace:string):Batch|null{
  try{
    const v=JSON.parse(localStorage.getItem(teamKey(workspace))||'null')
    return v?.steps&&typeof v.steps==='object'?v:null
  }catch{return null}
}
export function persistTeam(workspace:string,batch:Batch){
  localStorage.setItem(teamKey(workspace),JSON.stringify(batch))
  window.dispatchEvent(new Event('starlight-report'))
}
export function handoff(workspace:string,role:string){
  return teamContext(batchOf(workspace),role,owner)
}
