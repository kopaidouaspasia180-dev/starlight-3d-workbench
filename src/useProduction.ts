import {report} from './lib/dispatch'
import {design,imageModel,jobKey} from './lib/studioJobs'
import {useCallback,useEffect,useState,useRef} from 'react'
import {departments,requirements,keyOf,type Need} from './lib/requirements'
import {fetchAssets,type AssetItem} from './lib/libraryClient'
import type {PlanMessage} from './useWorkspaceChat'
import type {SceneSnapshot} from './useSceneSnapshot'

type Row=Need & {checked:boolean;asset?:string;error?:string;output?:string;stage?:string}
type Sheet={source:string;rows:Row[]}
function restore(key:string):Sheet {
  try{return JSON.parse(localStorage.getItem(key)||'null')||{source:'',rows:[]}}catch{return {source:'',rows:[]}}
}
export function useProduction(workspace:string,session:string|null,messages:PlanMessage[],snapshot:SceneSnapshot|null,busy:boolean){
  const key='production:v1:'+workspace+':'+session
  const [sheets,setSheets]=useState<Record<string,Sheet>>({})
  const sheet=sheets[key]??restore(key)
  const [pictures,setPictures]=useState<Record<string,File|undefined>>({})
  const pictureKey=(r:Need)=>JSON.stringify([key,r.kind,r.name])
  const attach=(r:Need,image?:File)=>setPictures(v=>({...v,[pictureKey(r)]:image}))
  const [sources,setSources]=useState<{workspace:string;paths:string[]}>({workspace:'',paths:[]})
  const [choices,choose]=useState<Record<string,string>>({})
  const [assets,setAssets]=useState<AssetItem[]>([])
  const [error,setError]=useState('')
  const [ready,setReady]=useState(false)
  const [active,setActive]=useState('')
  const [running,setRunning]=useState(-1)
  const [open,show]=useState(false)
  const [review,confirm]=useState(false)
  const lock=useRef(false)
  const stopped=useRef(false)
  const videos=sources.workspace===workspace?sources.paths:[]
  const attached=messages.flatMap(m=>m.files||[]).reverse().map(f=>'uploads/'+f.name).find(f=>videos.includes(f))
  const video=choices[key]??attached??(videos.length===1?videos[0]:'')
  useEffect(()=>{
    const abort=new AbortController()
    void fetch('/api/oc/workspaces/'+encodeURIComponent(workspace)+'/files',{signal:abort.signal}).then(r=>r.json()).then(data=>{
      if(abort.signal.aborted)return
      setSources({workspace,paths:(data.files||[]).map((f:{path:string})=>f.path).filter((f:string)=>/^uploads\/[^/]+\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(f))})
    }).catch(()=>{})
    return ()=>abort.abort()
  },[workspace,messages.length,open])
  const save=useCallback((rows:Row[],source=sheet.source)=>{
    const next={source,rows}
    setSheets(all=>({...all,[key]:next}))
    try{localStorage.setItem(key,JSON.stringify(next))}catch{setError('本机存储空间不足，清单暂时仅在本次运行有效')}
  },[key,sheet.source])
  const proposal=(()=>{
    for(const m of [...messages].reverse()){
      if(m.role!=='assistant'||m.pending||m.failed)continue
      const items=(m as PlanMessage & {needs?:Need[]}).needs
      const needs=items?.length?items:requirements(m.text)
      if(needs.length)return {id:m.id,needs}
    }
  })()
  const scan=async()=>{
    await Promise.resolve()
    setReady(false)
    try{
      const data=await fetchAssets()
      setAssets(data.items.filter(a=>a.ext==='glb'&&a.bytes>0))
      setReady(true);setError('')
    }catch{setError('无法读取资产库，请刷新后重试')}
  }
  useEffect(()=>{
    let current=true
    queueMicrotask(()=>{if(current){void scan();confirm(false);show(false)}})
    return ()=>{current=false}
  },[key])
  useEffect(()=>{
    if(!busy && proposal && !active && proposal.id!==sheet.source){
      let current=true
      queueMicrotask(()=>{
        if(!current)return
        save(proposal.needs.map(n=>({...n,checked:true})),proposal.id)
        show(true);confirm(false)
      })
      return ()=>{current=false}
    }
  },[proposal,key,busy,active,sheet.source,save])
  useEffect(()=>{if(open)queueMicrotask(()=>void scan())},[open])
  const rows=sheet.rows.map((n,i)=>{
    const match=(v:string)=>keyOf(n.name)!==''&&keyOf(v)===keyOf(n.name)
    const item=snapshot?.scene.items.find(a=>match(a.name||a.id)&&!snapshot.warnings.some(w=>a.src&&w.endsWith(a.src)))
    const image=pictures[pictureKey(n)]
    const resume=!!localStorage.getItem(jobKey(workspace,n))
    const found=image||resume?undefined:n.asset!==undefined?assets.find(a=>a.id===n.asset):assets.find(a=>match(a.label)||match(a.base))
    const status=item?(item.visible?'已入场':'已隐藏'):active===key&&running===i?'生成中':n.error?'失败':n.stage|| (resume?'待查询':image?'图生三维':!ready?'核对中':found?'可复用':'缺失')
    return {...n,i,item,found,status,image,resume}
  })
  const selected=rows.filter(n=>!n.item&&n.checked)
  const invalid=(selected.some(r=>!r.found&&!r.resume&&!r.image)&&!videos.includes(video))||rows.some(n=>!keyOf(n.name)||rows.some(o=>o.i!==n.i&&keyOf(o.name)===keyOf(n.name))||!!n.asset&&!n.image&&!n.resume&&!n.found&&n.checked&&!n.item)
  const [approved,setApproved]=useState('')
  const signature=JSON.stringify([key,video,selected.map(n=>[n.i,n.name,n.kind,n.detail,n.found?.id,n.image?.name,n.resume])])
  const dispatch=async()=>{
    if(signature!==approved){confirm(false);return}
    if(lock.current||!review||!ready||!snapshot||busy||invalid||!selected.length)return
    lock.current=true;stopped.current=false;setActive(key);confirm(false)
    const next=sheet.rows.map(r=>({...r}))
    const plan=rows.filter(r=>r.checked||r.item).map(({name,kind,detail})=>({name,kind,detail}))
    try{
      for(const row of [...selected].sort((a,b)=>Number(!!b.found)-Number(!!a.found)||departments.indexOf(a.kind)-departments.indexOf(b.kind))){
        if(stopped.current)break
        setRunning(row.i)
        const task=next[row.i]
        const brief=task.name+(task.detail?' · '+task.detail:'')
        report(workspace,row.kind,brief,'执行中')
        try{
          const item={name:task.name.trim(),kind:task.kind,detail:task.detail}
          task.stage=''
          let status='已复用'
          if(row.found){
            const res=await fetch('/api/oc/production',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspace,confirmed:true,task:item,plan,asset:row.found.id})})
            const result=await res.json()
            if(!res.ok)throw Error(result.error||'任务失败')
            task.asset=result.asset
          }else if(row.kind==='设备'){
            const art=row.image||row.resume?null:await design(workspace,item,video,brief,()=>stopped.current,plan)
            task.output=art?.path||task.output
            if(stopped.current)throw Error('已暂停')
            task.asset=await imageModel(workspace,item,row.image||art?.image,brief)
            attach(row);status='Tripo 模型完成'
          }else{
            const art=await design(workspace,item,video,brief,()=>stopped.current,plan)
            task.output=art.path
            if(row.kind==='人物'){
              task.stage=art.queued?'待头身建模':'待工作室接单'
              status='角色视图已登记 · '+task.stage
            }else{
              task.asset=art.asset;status='Blender 工程已保存'
            }
          }
          task.checked=false;task.error=''
          report(workspace,row.kind,brief,status+(task.stage?'':' · 已入场'))
          if(task.asset)report(workspace,'资产库',task.name,'已入库 · '+task.asset)
        }catch(e){task.error=(e as Error).message;report(workspace,row.kind,brief,'失败 · '+task.error)}
        save(next.map(n=>({...n})))
      }
    }finally{lock.current=false;setActive('');setRunning(-1);void scan()}
  }
  return {videos,video,setVideo:(path:string)=>choose(v=>({...v,[key]:path})),attach,open,show,rows,selected,ready,scan,review,confirm:(value:boolean)=>{setApproved(value?signature:"");confirm(value)},dispatch,error,invalid,active,here:active===key,stop:()=>{stopped.current=true},busy:busy||!snapshot,save,original:sheet.rows,assets}
}
