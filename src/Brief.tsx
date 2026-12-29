import {useSyncExternalStore} from 'react'
import {conversationReports,reportKey,teamKey,handoff} from './lib/dispatch'
function listen(refresh:()=>void){
  window.addEventListener('starlight-report',refresh)
  window.addEventListener('storage',refresh)
  return ()=>{window.removeEventListener('starlight-report',refresh);window.removeEventListener('storage',refresh)}
}
export function Brief({project,role,thread}:{project:string;role?:string;thread?:string|null}){
  useSyncExternalStore(listen,()=>localStorage.getItem(reportKey(project))+'|'+localStorage.getItem(teamKey(project)))
  const list=conversationReports(project,thread).filter(r=>!role||r.role===role)
  const steps=handoff(project,role||'')
  if(!steps.length&&!list.length)return null
  const running=steps.filter(s=>s.phase==='进行中')
  const issues=steps.filter(s=>['失败','已暂停','受阻','待核对'].includes(s.phase))
  const done=steps.filter(s=>s.phase==='已核验').length
  const label=running.length?running.map(s=>s.role).join('、')+'进行中':issues.length?issues.length+' 项待处理':done===steps.length?'已核验':'等待交接'
  return <details className="brief">
    <summary>{role?'协作交接':'协作回执'} · {steps.length?done+'/'+steps.length+'　'+label:list.length+'　'+list[0]?.status.slice(0,38)}</summary>
    {steps.map((s,i)=>{
      const live=s.phase==='进行中'&&list.find(r=>r.role===s.role&&r.task===s.task)
      return <p key={i}><strong>{s.role} · {s.phase}</strong>　{s.task} {live?live.status:s.note}</p>
    })}
    {!!list.length&&<details><summary>岗位记录 · {list.length}</summary>
      {list.map(r=><p key={JSON.stringify([r.role,r.task])}><strong>{r.role}</strong> · {r.task}　{r.status}</p>)}
    </details>}
  </details>
}
