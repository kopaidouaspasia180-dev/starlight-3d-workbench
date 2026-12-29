import {callShot} from './lib/shots'
import {collaborate,inventory,mergePlan,verifyItems,type Phase,type Batch} from './lib/team'
import {report,owner,persistTeam,batchOf,teamKey} from './lib/dispatch'
import {design,imageModel,jobKey} from './lib/studioJobs'
import {useCallback,useEffect,useState,useRef,useSyncExternalStore} from 'react'
import {requirements,keyOf,type Need} from './lib/requirements'
import {fetchAssets,type AssetItem} from './lib/libraryClient'
import type {PlanMessage} from './useWorkspaceChat'
import type {SceneSnapshot} from './useSceneSnapshot'

function listen(fn:()=>void){
  window.addEventListener('starlight-report',fn)
  window.addEventListener('storage',fn)
  return ()=>{window.removeEventListener('starlight-report',fn);window.removeEventListener('storage',fn)}
}
async function readScene(workspace:string):Promise<SceneSnapshot>{
  const res=await fetch('/api/scene/current?workspace='+encodeURIComponent(workspace),{cache:'no-store',signal:AbortSignal.timeout(12000)})
  const data=await res.json()
  if(!res.ok||!data.ok||data.workspace?.id!==workspace||!data.revision)throw Error(data.error||'未能核对工作区场景')
  return data
}
type Row=Need & {checked:boolean;rebuild?:boolean;asset?:string;error?:string;output?:string;stage?:string}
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
  const [pausing,pause]=useState(false)
  useSyncExternalStore(listen,()=>localStorage.getItem(teamKey(workspace)))
  const batch=batchOf(workspace)
  const here=active===key
  const [outcome,out]=useState<{key:string;note:string}>()
  const notice=outcome?.key===key?outcome.note:''
  const [open,show]=useState(false)
  const [review,confirm]=useState(false)
  const lock=useRef(false)
  const stopped=useRef(false)
  const videos=sources.workspace===workspace?sources.paths:[]
  const attached=messages.flatMap(m=>m.files||[]).reverse().map(f=>'uploads/'+f.name).find(f=>videos.includes(f))
  const remembered=localStorage.getItem('reference:'+key)||''
  const video=choices[key]??(videos.includes(remembered)?remembered:attached??(videos.length===1?videos[0]:''))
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
        save(mergePlan(sheet.rows,proposal.needs),proposal.id)
        show(true);confirm(false)
      })
      return ()=>{current=false}
    }
  },[proposal,key,busy,active,sheet.source,save])
  useEffect(()=>{if(open)queueMicrotask(()=>void scan())},[open])
  const known=new Set(sheet.rows.map(r=>keyOf(r.name)))
  const additions=snapshot?inventory(snapshot.scene).filter(n=>{
    const k=keyOf(n.name)
    if(!k||known.has(k)||n.name.length>48||snapshot.warnings.length)return false
    known.add(k);return true
  }).slice(0,Math.max(0,60-sheet.rows.length)):[]
  const includeScene=()=>{if(!lock.current&&!review&&additions.length)save([...sheet.rows,...additions])}
  const rows=sheet.rows.map((n,i)=>{
    const match=(v:string)=>keyOf(n.name)!==''&&keyOf(v)===keyOf(n.name)
    const item=n.rebuild?undefined:snapshot?.scene.items.find(a=>match(a.name||a.id)&&!snapshot.warnings.some(w=>a.src&&w.endsWith(a.src)))
    const image=pictures[pictureKey(n)]
    const resume=!!localStorage.getItem(jobKey(workspace,n))
    const found=n.rebuild||image||resume?undefined:n.asset!==undefined?assets.find(a=>a.id===n.asset):assets.find(a=>match(a.label)||match(a.base))
    const stageText=n.stage==='待头身建模'?'请在人物工作室核对进度':n.stage
    const step=here&&batch?.session===session&&batch.owner===owner&&!batch.complete?batch.steps[i]:undefined
    const status=step&&step.phase!=='已核验'?step.phase:item?(item.visible?'已入场':'已隐藏'):n.error?'失败':stageText|| (resume?'待查询':image?'图生三维':!ready?'核对中':found?'可复用':'缺失')
    return {...n,i,item,found,status,image,resume,step}
  })
  const selected=rows.filter(n=>!n.item&&n.checked)
  const invalid=(selected.some(r=>!r.found&&!r.resume&&!r.image)&&!videos.includes(video))||rows.some(n=>!keyOf(n.name)||rows.some(o=>o.i!==n.i&&keyOf(o.name)===keyOf(n.name))||!!n.asset&&!n.image&&!n.resume&&!n.found&&n.checked&&!n.item)
  const [approved,setApproved]=useState('')
  const [autoFilm,automation]=useState('director')
  const signature=JSON.stringify([key,video,autoFilm,snapshot?.revision,snapshot?.models,selected.map(n=>[n.i,n.name,n.kind,n.detail,n.found?.id,n.image?.name,n.image?.size,n.image?.lastModified,n.resume,n.rebuild])])
  const dispatch=async()=>{
    if(signature!==approved){confirm(false);out({key,note:'清单或场景已有变化，请重新核对'});return}
    if(lock.current||!review||!ready||!snapshot||busy||invalid||(!selected.length&&autoFilm==='assets')||(autoFilm!=='assets'&&!videos.includes(video)))return
    lock.current=true;stopped.current=false;setActive(key);confirm(false);pause(false);out(undefined)
    const next=sheet.rows.map(r=>({...r}))
    const plan=rows.filter(r=>r.item?r.item.visible:r.checked).map(({name,kind,detail})=>({name,kind,detail}))
    const run:Batch={id:crypto.randomUUID(),session,owner,time:Date.now(),steps:{},complete:false}
    const last=autoFilm==='draft'?'动作检查与样片':autoFilm==='motion'?'动作预演':autoFilm==='director'?'自动搭建与精修':'入场核对'
    const title=(n:Need)=>n.name+(n.detail?' · '+n.detail:'')
    const update=(id:string,role:string,task:string,phase:Phase,note='')=>{
      run.steps[id]={role,task,phase,note}
      persistTeam(workspace,run)
      report(workspace,role,task,phase+(note?' · '+note:''))
    }
    const finish=(phase:Phase,note='')=>update('finish',autoFilm==='assets'?'资产库':'场景',last,phase,note)
    const state=(row:typeof rows[number],phase:Phase,note:string)=>{
      const task=next[row.i]
      if(phase==='进行中'){task.error='';task.stage=''}
      if(phase==='失败'){task.error=note;task.checked=true}
      if(phase==='已核验'){
        task.checked=false;task.error='';task.rebuild=false
        if(task.asset)report(workspace,'资产库',task.name,'已入库 · '+task.asset)
      }
      update(String(row.i),row.kind,title(row),phase,note)
      save(next.map(n=>({...n})))
    }
    const execute=async(row:typeof rows[number])=>{
      const task=next[row.i],brief=title(task)
      const item={name:task.name.trim(),kind:task.kind,detail:task.detail,rebuild:task.rebuild}
      const live=await readScene(workspace)
      if(!task.rebuild&&live.scene.items.some(i=>keyOf(i.name||i.id)===keyOf(item.name))){
        verifyItems(live,[item]);return '已在场景，跳过生成'
      }
      if(stopped.current)throw Error('已暂停')
      let note='已复用'
      if(row.found){
        const res=await fetch('/api/oc/production',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspace,confirmed:true,task:item,plan,asset:row.found.id})})
        const result=await res.json()
        if(!res.ok)throw Error(result.error||'任务失败')
        task.asset=result.asset
      }else if(row.kind==='设备'){
        const art=row.image||row.resume?null:await design(workspace,item,video,brief,()=>stopped.current,plan)
        task.output=art?.path||task.output
        if(stopped.current)throw Error('已暂停')
        task.asset=await imageModel(workspace,item,row.image||art?.image,brief,()=>stopped.current)
        attach(row);note='设备建模完成'
      }else{
        const art=await design(workspace,item,video,brief,()=>stopped.current,plan)
        task.output=art.path;task.asset=art.asset
        note=row.kind==='人物'?'人物制作完成':art.refined?'已复核机位':'已搭建，预览待复核'
      }
      verifyItems(await readScene(workspace),[item])
      return note+' · 已入场'
    }
    const work=async()=>{
      const before=await readScene(workspace)
      if(before.revision!==snapshot.revision||before.models!==snapshot.models)throw Error('场景已变化，请重新核对')
      if(before.warnings.length)throw Error(before.warnings[0])
      if((await callShot(workspace,'status')).job?.running)throw Error('镜头任务正在执行，完成后可继续派发')
      if(stopped.current)return
      for(const row of selected)run.steps[row.i]={role:row.kind,task:title(row),phase:row.kind==='场景'?'等待交接':'排队中',note:''}
      finish('等待交接','核对清单与依赖')
      try{
        await collaborate(selected,{
          stop:()=>stopped.current,state,execute,
          verify:async()=>verifyItems(await readScene(workspace),plan.filter(n=>n.kind!=='场景')),
          finish:async()=>{
            const live=await readScene(workspace)
            verifyItems(live,plan)
            if(stopped.current)return
            if(autoFilm==='assets'){finish('已核验',plan.length+' 项已入场');return}
            finish('进行中','已接收 '+plan.length+' 项')
            const ticket=await callShot(workspace,autoFilm==='director'?'director':'pipeline',{video,plan,revision:live.revision,confirmed:true,finish:autoFilm==='draft',actor:plan.find(i=>i.kind==='人物')?.name})
            for(;;){
              const {job}=await callShot(workspace,'status')
              if(!ticket.id||ticket.id!==job.id)throw Error('镜头任务已切换，请在场景页核对')
              if(job.error)throw Error(job.error)
              if(!job.running){
                if(job.result?.issues?.length)throw Error(job.result.note||'动作检查未通过，已暂停出片')
                verifyItems(await readScene(workspace),plan)
                finish('已核验',job.result?.note||job.line);return
              }
              if(stopped.current){await callShot(workspace,'stop',{jobId:ticket.id});return}
              if(job.line!==run.steps.finish.note)finish('进行中',job.line)
              await new Promise(resolve=>setTimeout(resolve,2500))
            }
          }
        })
        if(stopped.current&&run.steps.finish.phase!=='已核验')finish('已暂停','已完成项保留，可继续派发')
      }catch(e){
        finish(stopped.current?'已暂停':run.steps.finish.phase==='进行中'?'失败':'受阻',(e as Error).message)
        throw e
      }finally{
        run.complete=true;persistTeam(workspace,run)
      }
    }
    try{
      if(navigator.locks)await navigator.locks.request('starlight:production:'+workspace,{ifAvailable:true},async token=>{
        if(!token)throw Error('另一个窗口在处理这个项目，请勿重复派发')
        await work()
      })
      else await work()
    }catch(e){out({key,note:(e as Error).message})}
    finally{lock.current=false;pause(false);setActive('');void scan()}
  }
  const failed=rows.filter(r=>!r.item&&r.error)
  const retry=()=>{
    if(lock.current||review||!failed.length)return
    save(sheet.rows.map((n,i)=>({...n,checked:!!rows[i].item||!!n.error})))
    automation('assets');out(undefined)
  }
  return {additions,includeScene,autoFilm,automation,videos,video,setVideo:(path:string)=>{localStorage.setItem('reference:'+key,path);choose(v=>({...v,[key]:path}))},attach,open,show,rows,selected,ready,scan,review,confirm:(value:boolean)=>{setApproved(value?signature:"");confirm(value)},dispatch,retry,failed,pausing,batch:batch?.session===session?batch:null,error:error||notice,invalid:invalid||autoFilm!=='assets'&&!videos.includes(video),active,here,stop:()=>{stopped.current=true;pause(true)},busy:busy||!snapshot,save,original:sheet.rows,assets}
}
