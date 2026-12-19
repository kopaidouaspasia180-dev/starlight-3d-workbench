import {type ComponentProps} from 'react'
import PlanChat from './PlanChat'
import {useOpenCodeChat} from './useOpenCodeChat'
import {Brief} from './Brief'

export default function WorkerChat({role,project,selection,channel,...props}:Omit<ComponentProps<typeof PlanChat>,'chat'> & {
  role:string;project:string;selection:{workspace:string;id:string|null};channel?:string
}){
  const worker=useOpenCodeChat(selection,role==='场景',{role,project,channel})
  return <div className="worker-thread">
    <Brief project={project} role={role}/>
    <PlanChat {...props} chat={worker} compact agentName={role+'智能体'} examples={props.examples??['核对总指挥派给你的任务','检查当前项目还缺哪些'+role+'素材']} placeholder={props.placeholder||'向'+role+'智能体下达任务…'}/>
  </div>
}
