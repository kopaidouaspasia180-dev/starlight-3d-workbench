import {useSyncExternalStore} from 'react'
import {reports,reportKey} from './lib/dispatch'
function listen(refresh:()=>void){
  window.addEventListener('starlight-report',refresh)
  return ()=>window.removeEventListener('starlight-report',refresh)
}
export function Brief({project,role}:{project:string;role?:string}){
  useSyncExternalStore(listen,()=>localStorage.getItem(reportKey(project)))
  const list=reports(project).filter(r=>!role||r.role===role)
  if(!list.length)return null
  return <details className="brief"><summary>{role?'总指挥派单':'协作回执'} · {list.length}　{list[0].status}</summary>
    {list.map(r=><p key={r.role+r.task}><strong>{r.role}</strong> · {r.task}　{r.status}</p>)}
  </details>
}
