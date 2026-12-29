import {fields,groups,tuning} from './lib/liftTuning'
import {useEffect,useRef,useState} from 'react'
import {ArrowRight,CheckCircle2,Clapperboard,FolderOpen,LoaderCircle,SlidersHorizontal,Square,X} from 'lucide-react'
import {callShot,media} from './lib/shots'
import {adjustments,filmKey,intent,makeOrder,readBrief,type FilmOrder} from './lib/filmIntent'
import type {useOpenCodeChat} from './useOpenCodeChat'
import {liftScript} from './lib/liftCase'
import './Autopilot.css'

type Chat=ReturnType<typeof useOpenCodeChat>
export type FilmTools={locked:boolean;shots:()=>void}
const choices=[
  ['auto','自动匹配',''],
  ['reference','匹配参考视频','仅匹配已有的全三维案例。'],
  ['lift','钢板吊装 · 全三维','保留案例角色、吊装动作和旁白。可用 6.3 搭建车间。'],
  ['mill','铣床镜头库','复用现有 UE 镜头，按旁白重新剪辑。'],
  ['scene','当前场景','沿用场景和已有动作。没有动作时，镜头会缓慢推进。'],
  ['new','新建示意场景','按文稿生成基础几何体和运动轨迹。适合讲解流程。'],
  ['rig','六人动作模板','用 Blender 重渲染铣床动作，耗时较长。'],
  ['sample','V6 标准样片','使用 V6 的固定解说与镜头，忽略输入的文稿。']
]
const voices=[['auto','自动配音'],['required','必须有旁白'],['none','仅字幕与环境声']]
const reason=(e:unknown)=>e instanceof Error?e.message:String(e)
type Check={castOptions?:string[];equipmentOptions?:string[];narration?:string;status?:string;locked?:boolean;mode:string;online:boolean;seconds:number|null;cues:number;badges:string[];visible:number;revision:string;models:string}
type Job={id:string;automatic:boolean;running:boolean;useModel?:boolean;percent?:number;line:string;error?:string;result?:{exchange?:boolean;proofOnly?:boolean;sceneBuilt?:boolean;reviewed?:boolean;paths:string[];note:string;qc:{seconds:number;fps:number;width:number;height:number}}}
const storage=(key:string)=>key+':job'
function cached(key:string):Job|null{
  try{return JSON.parse(localStorage.getItem(storage(key))||'null')}catch{return null}
}

export function useFilmChat(chat:Chat,tools?:FilmTools){
  const space=chat.currentWorkspace,key=filmKey(space,chat.activeId)
  const [form,put]=useState<FilmOrder|null>(()=>tools?readBrief(space,chat.activeId):null)
  const [check,setCheck]=useState<Check|null>(null)
  const [job,update]=useState<Job|null>(()=>tools?cached(key):null)
  const [waiting,busy]=useState(false),[error,fail]=useState(''),[warn,warning]=useState('')
  const [refresh,reload]=useState(0)
  const [other,lock]=useState(false)
  const [editMode,editing]=useState(false)
  const [chatOnly,toggle]=useState(false)
  const submitting=useRef(false)
  const confirmButton=useRef<HTMLButtonElement>(null)
  const running=!!job?.running
  const frozen=waiting||!!tools?.locked||chat.busy||running||other
  const canPlan=!!tools&&!running&&!chatOnly
  const action=canPlan?(editMode?'review':intent(chat.draft,chat.attachments,!!form&&!job)):'chat'
  const sample=form?.mode==='sample'
  const lift=form?.mode==='lift'||form?.mode==='reference'
  const online=!!form?.useModel&&!sample
  const pending=!!form&&!job
  const local=lift&&!online&&form?.localTemplate&&form.safetyLesson
  const [part,setPart]=useState(0)
  const edits=local?tuning(form?.tuning):{}
  const chooseFlow=lift&&!online&&!form?.localTemplate
  const sharesScript=!!form&&!job&&!chatOnly&&action==='chat'&&/文稿|旁白|缩短|精简|改写|短点|短一|长点|长一|这段|这版|上面|方案|标题|润色|脚本|镜头|配音/.test(chat.draft)
  const previous=chat.messages.findLast(m=>m.role==='assistant'&&!m.failed&&!m.pending)?.text||''
  function save(next:FilmOrder|null){
    warning('');setCheck(null);fail('');put(next)
    try{
      if(next)localStorage.setItem(key,JSON.stringify({...next,useModel:false,unreal:false}))
      else localStorage.removeItem(key)
      if(!chat.activeId)localStorage.removeItem('autofilm:draft:'+space)
    }catch{warning('本机缓存不足，草稿只保留在本次窗口。')}
  }
  function discard(){
    if(running)return
    save(null);update(null);warning('');editing(false)
    localStorage.removeItem(storage(key))
    if(job?.id)localStorage.setItem(key+':dismissed',job.id)
  }
  const change=(v:Partial<FilmOrder>)=>{
    if(!form)return
    if(v.localTemplate===false||v.safetyLesson===false||v.useModel!==undefined||v.mode){
      v={...v,proofOnly:false,unreal:false,exchange:false}
      if(form.equipment&&!/\.glb$/i.test(form.equipment))v.equipment=undefined
    }
    if(v.mode==='reference')v={...v,source:'动作参考 · '+form.reference?.split('/').pop(),script:'按参考匹配本地全三维案例',topic:false,useModel:false}
    if(v.mode==='lift'||v.mode==='reference')v.safetyLesson=form.safetyLesson??true
    if(v.mode&&v.mode!==form.mode)v={...v,unreal:false,equipment:undefined,nearCast:undefined,farCast:undefined,proofOnly:false,localTemplate:false,useModel:false}
    save({...form,...v})
  }
  useEffect(()=>{
    if(!tools||chat.loading)return
    let off=false,timer=0
    async function sync(){
      try{
        const status=await callShot(space,'film-status')
        if(off)return
        const live:Job|null=status.auto
        const current=cached(key)
        lock(!!status.running&&status.running!==current?.id)
        if(live?.id&&(live.id===current?.id||(!current&&!chat.activeId&&!form&&!status.linked&&live.id!==localStorage.getItem(key+':dismissed')))){
          update(live);lock(false)
          try{localStorage.setItem(storage(key),JSON.stringify(live))}catch{/* server owns latest status */}
          warning('')
        }else if(current?.running&&current.id!==status.running){
          const stopped={...current,running:false,error:'项目已切换任务，请到工作区查看输出。'}
          update(stopped);localStorage.setItem(storage(key),JSON.stringify(stopped))
        }
        if(status.running)timer=window.setTimeout(sync,1700)
      }catch(e){
        if(!off&&cached(key)?.running){warning('正在重新连接制作任务… '+reason(e));timer=window.setTimeout(sync,3000)}
      }
    }
    void sync()
    return ()=>{off=true;clearTimeout(timer)}
  },[space,key,refresh,chat.loading,!!tools,!!form,chat.activeId])
  useEffect(()=>{
    if(!form||job||!tools||chat.loading)return
    let off=false
    setCheck(null)
    const timer=window.setTimeout(()=>{
      void callShot(space,'preflight',{...form,useModel:online}).then(c=>{
        if(!off){setCheck(c);fail('')}
      }).catch(e=>{if(!off)fail(reason(e))})
    },180)
    return ()=>{off=true;clearTimeout(timer)}
  },[form,job,refresh,space,online,!!tools,chat.loading])
  function prepare(text:string,literal=false,reply=false){
    if(!tools||running||waiting)return
    try{
      const next=makeOrder(text,reply?[]:chat.attachments,previous,literal||editMode)
      if((editMode||reply)&&form&&!job)Object.assign(next,{title:form.title,mode:form.mode,voice:form.voice,draft:form.draft})
      if(reply)next.source='对话中的回复'
      save(next);warning('');update(null);localStorage.removeItem(storage(key))
      chat.setRequestError(null);editing(false);toggle(false)
      if(!reply){chat.setDraft('');chat.setAttachments(()=>[])}
    }catch(e){chat.setRequestError(reason(e))}
  }
  function send(){
    if(action==='confirm'&&form){
      chat.setDraft('')
      warning('请核对上方方案，点击制作按钮后才会启动。')
      window.requestAnimationFrame(()=>confirmButton.current?.scrollIntoView({block:'center'}))
      return
    }
    if(action==='adjust'&&form){
      change(adjustments(chat.draft));chat.setDraft('');chat.setRequestError(null);return
    }
    if(action==='review'){prepare(chat.draft);return}
    toggle(false)
    void chat.send(chat.draft,sharesScript?form?.script:undefined)
  }
  function modify(){
    if(!form||chat.draft||chat.attachments.length)return
    chat.setDraft(form.topic?'':form.subtitles||check?.narration||form.script);editing(true);toggle(false);window.requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('.chat.is-session .compose-box textarea')?.focus())
  }
  async function submit(action:'start'|'stop'|'retry'){
    if(submitting.current||!tools)return
    if(action!=='stop'&&(frozen||chat.draft.trim()||chat.attachments.length||editMode))return
    if(action==='start'&&(chooseFlow||!form||!check||error||job))return
    if(action==='retry'&&(!job?.error||(job.useModel&&!online)))return
    submitting.current=true;busy(true);warning('')
    try{
      if(action==='stop')await callShot(space,'stop',{jobId:job?.id})
      else{
        const tripoConsent=!!(action==='start'&&lift&&online&&form?.equipment&&!/\.glb$/i.test(form.equipment))
        if(tripoConsent&&!window.confirm('将向 Tripo 上传 '+form?.equipment+' 并提交一次可能扣费的设备建模任务。中止本地制作无法撤销已提交的费用。继续吗？'))return
        const data=action==='retry'?{resume:job?.id,useModel:online}:{...form,tripoConsent,useModel:online,expected:check}
        const ticket=await callShot(space,'autofilm',{...data,confirmed:true,linked:true})
        const started={id:ticket.id,automatic:true,running:true,line:'正在创建任务',useModel:online}
        update(started)
        try{localStorage.setItem(storage(key),JSON.stringify(started))}catch{warning('无法保存任务索引，请保持工作台开启。')}
        if(!chat.activeId&&form)await chat.saveFilmThread((form.draft?'预演 · ':'')+(form.title||(form.source?.includes('.')?form.source:form.script.slice(0,24)))).catch(()=>warning('任务仍在执行，暂未加入对话列表。'))
      }
    }catch(e){warning(reason(e))}
    finally{reload(t=>t+1);busy(false);submitting.current=false}
  }
  const mode=choices.find(c=>c[0]===(check?.mode||form?.mode))
  const unsent=!!chat.draft.trim()||!!chat.attachments.length||editMode
  const result=job?.result
  const card=tools&&(form||job)?<section className="film-reply" aria-label="对话制作方案">
    <header><span className="film-badge">{running?<LoaderCircle className="spin" size={17}/>:result?<CheckCircle2 size={17}/>:<Clapperboard size={17}/>}</span>
      <strong>{running?'正在制作':result?(result.qc?.width===540?'预演已保存':'成片已保存'):job?.error?'上次制作已暂停':'制作方案'}</strong>
      {check?.seconds&&pending&&<span className="film-duration">预计 {check.seconds} 秒</span>}
      <span className="spacer"/>
      {!running&&<button aria-label="收起并移除这张制作卡片" title="移除卡片，保留已生成的文件" disabled={waiting} onClick={discard}><X size={15}/></button>}
    </header>
    {form&&<details className="film-copy"><summary>{form.source} · {form.script.length} 字　{form.script.slice(0,42)}{form.script.length>42?'…':''}</summary>
      <p>{form.script}</p>{form.direction&&!form.topic&&<small>附加要求　{form.direction}</small>}
    </details>}
    {pending&&form&&<>
      <div className="film-summary-line"><b>{mode?.[1]}</b>{check?.mode==='scene'&&' · '+check.visible+' 项'} · {form.draft?'540 × 960 预演':'1080 × 1920 高清'}{lift&&(form.unreal?' · UE5.9 MRQ':' · Cycles '+(form.draft?3:16)+' 采样')} · {voices.find(v=>v[0]===form.voice)?.[1]}{form.title&&' · '+form.title}</div>
      {chooseFlow?<small>请选择制作方式。未授权模型调用时不会自动套用模板。</small>:check?.status&&<small>{check.status}</small>}
      {!check?.locked&&mode?.[2]&&<small>{mode[2]}</small>}
      {check?.narration&&<details className="film-copy"><summary>实际字幕与旁白 · {check.cues} 句　{check.narration.split('\n')[0].slice(0,24)}…</summary><p style={{whiteSpace:'pre-wrap'}}>{check.narration}</p></details>}
      {!!check?.badges?.length&&check.badges.length>1&&<div className="film-beats">{check.badges.map((v,i)=><span key={i}>{v}</span>)}</div>}
      {lift&&<label className="film-allow"><input type="checkbox" checked={!!form.safetyLesson} onChange={e=>change({safetyLesson:e.target.checked})}/>安全教学 · 人物近景、车间材质与隔离示范</label>}
      {lift&&form.safetyLesson&&<small>21 秒短版 · 试渲看机位和隔离栏，成片加跟踪标注与白字字幕。轨迹来自三维模拟，不能用于确定现场安全距离或事故原因。</small>}
      <details className="film-options">
        <summary><SlidersHorizontal size={14}/> 调整设置</summary>
        <div>
          <label>画面来源<select value={form.mode} onChange={e=>change(e.target.value==='lift'?{mode:'lift',script:liftScript,topic:false,subtitles:undefined,useModel:false,source:'钢板吊装 · 固定案例'}:{mode:e.target.value})}>{choices.filter(([k])=>form.reference?['reference','lift'].includes(k):k!=='reference').map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          <label>清晰度<select value={form.draft?'low':'high'} onChange={e=>change({draft:e.target.value==='low'})}><option value="high">1080 × 1920</option><option value="low">540 × 960</option></select></label>
          <label>声音<select value={form.voice} onChange={e=>change({voice:e.target.value})}>{voices.map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          <label>标题<input maxLength={23} placeholder="自动填写" value={form.title} onChange={e=>change({title:e.target.value})}/></label>
        </div>
      </details>
      {!sample&&<label className="film-allow"><input type="checkbox" checked={online} onChange={e=>change({useModel:e.target.checked,unreal:false,localTemplate:false,proofOnly:false})}/>{lift?'6.3 通过 Blender MCP 搭景并审片，最多 4 次调用，可能计费':'允许模型编排文稿和动作，可能计费'}</label>}
      {lift&&!online&&<label className="film-allow"><input type="checkbox" checked={!!form.localTemplate} onChange={e=>change({localTemplate:e.target.checked})}/>{form.safetyLesson?'使用本地制作 · 可微调人物与车间，不调用联网模型':'明确使用本地固定模板 · 无 AI 搭景和审片'}</label>}
      {local&&<details className="film-options">
        <summary><SlidersHorizontal size={14}/> 人物与场景局部微调</summary>
        <div>{groups.map((g,i)=><button type="button" key={g} disabled={i===part} onClick={()=>setPart(i)}>{g}</button>)}</div>
        <div>{Object.entries(fields).filter(([,f])=>f.group===part).map(([k,f])=>{
          const locked=part===3&&!form.equipment||!!form.equipment&&({left:1,right:2,rear:3} as Record<string,number>)[k]===edits.bay
          const set=(v:string)=>change({tuning:{...edits,[k]:Number(v)}})
          return <label key={k}>{f.label}{f.choices?<select disabled={locked} value={edits[k]} onChange={e=>set(e.target.value)}>{f.choices.map((option,i)=><option value={i} key={i}>{locked&&part===2?'设备占用':option}</option>)}</select>:<>{edits[k]} {f.unit}<input type="range" disabled={locked} min={f.min} max={f.max} value={edits[k]} onChange={e=>set(e.target.value)}/></>}</label>
        })}</div>
        {part===3&&!form.equipment&&<small>请先选择本地设备模型。</small>}
        <button onClick={()=>change({tuning:Object.fromEntries(Object.entries(edits).filter(([k])=>fields[k].group!==part))})}>重置当前项</button>
      </details>}
      {lift&&(online||local)&&<label className="film-allow"><input type="checkbox" checked={!!form.proofOnly} onChange={e=>change({proofOnly:e.target.checked,unreal:false})}/>仅搭景试渲 · 保存工程与 12 帧预览{online&&'，最多 3 次调用'}</label>}
      {lift&&(online||local)&&(['nearCast','farCast'] as const).map(role=><label key={role}>{role==='nearCast'?'近处工人':'远处工人'} <select value={form[role]||''} onChange={e=>change({[role]:e.target.value})}><option value="">内置工人</option>{(check?.castOptions??(form[role]?[form[role]]:[])).map(f=><option key={f} value={f}>{f}</option>)}</select></label>)}
      {lift&&(online||local)&&<small>人物可选已绑骨的 CharaKit 59 骨骼 GLB。若不兼容，将暂停制作。</small>}
      {lift&&(online||local)&&<label>设备素材 <select value={form.equipment||''} onChange={e=>change({equipment:e.target.value})}><option value="">仅使用内置物料</option>{(check?.equipmentOptions??(form.equipment?[form.equipment]:[])).map(f=><option key={f} value={f}>{/\.glb$/i.test(f)?'复用':'Tripo 建模 · 可能计费'} · {f}</option>)}</select></label>}
      {lift&&(online||local)&&<label className="film-allow"><input type="checkbox" checked={!!form.exchange} onChange={e=>change({exchange:e.target.checked,unreal:false})}/>导出 UE 资产与时间线</label>}
      {lift&&(online||local)&&form.exchange&&<label className="film-allow"><input type="checkbox" checked={!!form.unreal} onChange={e=>change({unreal:e.target.checked})}/>实验性 UE5.9 · {form.proofOnly?'装配工程，不渲染':'自动装配并用 MRQ 渲染全片'} · 至少预留 12 GB</label>}

      {online&&!lift&&<label className="film-allow"><input type="checkbox" checked={!!form.visualReview} onChange={e=>change({visualReview:e.target.checked})}/>追加视觉审片 · 向同一模型发送 12 张成片截图和旁白，额外调用一次</label>}
      {online?<small>{lift?(form.mode==='reference'?'将发送参考视频抽帧、制作要求和三维审片图。':'将发送制作要求和三维审片图。')+'模型会读取车间资产概况，布置物料区、窗光和材质。试渲退回后最多重搭一次。沿用双人骨架，分别编排反应与后撤。可从工作区 uploads 选择设备图或 GLB。':'开始后会发送文稿、制作要求和相关物件资料给已配置的模型。'}</small>:!sample&&!lift&&<small>{form.topic?'':form.voice==='none'?'按原文生成字幕。':check?.locked?'使用对应原声和已核验的铣床镜头。':'本机配音，保留原文。'}{!form.topic&&form.voice==='auto'&&!check?.locked&&' 配音不可用时暂停。'}</small>}
      {error&&<div role="alert">{error} <button onClick={()=>{reload(t=>t+1);fail('')}}>重新检查</button></div>}
      {(other||tools.locked)&&<small>该项目有其他任务正在执行。</small>}
      <footer>
        {!lift&&<button disabled={unsent||waiting||chat.busy} onClick={modify}>{form.topic?'补充旁白':'修改文稿'}</button>}
        <span className="spacer"/>
        <small role="status">{unsent?'请先处理输入框中的修改':error?'等待调整':check?'已检查，尚未启动':'正在检查…'}</small>
        <button ref={confirmButton} className="film-primary" disabled={chooseFlow||frozen||unsent||!!error||!check} onClick={()=>void submit('start')}>{chooseFlow?'请选择制作方式':online?(lift?(form.proofOnly?'搭景试渲':'搭景并制作'):'调用模型并制作'):lift?(form.proofOnly?'本地试渲':form.draft?'本地预演':'本地高清制作'):'开始制作'}<ArrowRight size={14}/></button>
      </footer>
    </>}
    {running&&<><progress max="100" value={job?.percent||0}/><footer><small role="status">{job?.line} · 请保持工作台开启</small><button disabled={waiting} onClick={()=>void submit('stop')}><Square size={12}/>停止</button></footer></>}
    {job?.error&&<><div role="alert">{job.error}</div>
      {job.useModel&&form&&<label className="film-allow"><input type="checkbox" checked={online} onChange={e=>change({useModel:e.target.checked})}/>允许按原要求再次调用模型并发送原任务所需的文本或抽帧，可能计费</label>}
      <footer>{form&&<button onClick={()=>{update(null);localStorage.removeItem(storage(key));save({...form,useModel:false,unreal:false,exchange:false,localTemplate:!!local,proofOnly:false})}}>调整方案</button>}
      <button disabled={frozen||unsent||!!job.useModel&&!online} onClick={()=>void submit('retry')}>按原设置重试</button></footer></>}
    {result&&<div className="film-result">{result.proofOnly?<img src={media(space,result.paths[0])} alt="车间试渲图"/>:<video controls preload="metadata" src={media(space,result.paths[0])}/>}<div><strong>{result.proofOnly?'搭景试渲 · 12 帧':<>{result.qc?.seconds} 秒 · {result.qc?.width} × {result.qc?.height}</>}</strong><p>{result.note}</p><small>{result.paths[0]}</small>
      <button onClick={()=>void chat.openInFinder('镜头制作/'+result.paths[0]).catch(e=>warning(reason(e)))}><FolderOpen size={14}/> {result.proofOnly?'定位试渲图':'定位成片'}</button>{job?.id&&result.exchange&&<button onClick={()=>void chat.openInFinder('镜头制作/'+job.id+'/UE/manifest.json').catch(e=>warning(reason(e)))}>UE 交接包</button>}{job?.id&&result.sceneBuilt&&<button onClick={()=>void chat.openInFinder('镜头制作/'+job.id+'/scene-mcp.jsonl').catch(e=>warning(reason(e)))}>搭景记录</button>}{result.paths.some(p=>p.endsWith('.blend'))&&<button onClick={()=>void chat.openInFinder('镜头制作/'+result.paths.find(p=>p.endsWith('.blend'))).catch(e=>warning(reason(e)))}>定位三维工程</button>}{job?.id&&result.reviewed&&<button onClick={()=>void chat.openInFinder('镜头制作/'+job.id+'/reviews.json').catch(e=>warning(reason(e)))}>审片记录</button>}<button onClick={tools.shots}>查看镜头</button>{form&&<button onClick={()=>{update(null);localStorage.removeItem(storage(key));save({...form,useModel:false,unreal:false,exchange:false,localTemplate:!!local,proofOnly:false})}}>修改再做</button>}</div></div>}
    {warn&&<div role="status" className="film-note-inline">{warn}</div>}
  </section>:null
  return {card,action,send,prepare,editMode,waiting,pending,running,chatOnly,sharesScript,
    cancelEdit:()=>{editing(false);chat.setDraft('')},
    normal:()=>{toggle(true);editing(false)},
    reset:()=>{toggle(false)}}
}
