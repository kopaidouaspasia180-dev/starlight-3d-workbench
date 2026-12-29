import {design} from './lib/studioJobs'
import type {useProduction} from './useProduction'
import {useState,useEffect,useRef} from 'react'
import {createPortal} from 'react-dom'
import {Play,Pause,X,ArrowLeftRight,Camera,RotateCcw} from 'lucide-react'
import SceneDocCanvas from './SceneDocCanvas'
import type {SceneSnapshot} from './useSceneSnapshot'
import {callShot,sample,media} from './lib/shots'
import {report} from './lib/dispatch'
import './ShotStudio.css'
const modes=['视频分析','对标精修','动作与物理','Blender 同步','渲染验收']
const views=['实时场景','左右对照','叠加','差异','成片','原片']
const fallback={keys:[],effects:[],fps:25,count:250,cuts:[],outputs:[],light:1}
export default function ShotStudio({thread,production,onPlan,snap,videos,current,selected,close,refresh}:{thread:string;production:ReturnType<typeof useProduction>;onPlan:()=>void;snap:SceneSnapshot;videos:string[];current:string;selected:string|null;close:()=>void;refresh:()=>Promise<void>}){
  const w=snap.workspace.id
  const [data,set]=useState<any>({state:fallback,job:{},history:[]})
  const [mode,tab]=useState(-1),[view,viewAs]=useState(0),[mix,opacity]=useState(.5)
  const [id,select]=useState(selected||'@camera'),[video,choose]=useState(''),[frame,seek]=useState(0),[playing,play]=useState(false)
  const [form,fill]=useState<any>({}),[error,fail]=useState(''),[pending,wait]=useState(false)
  const [hd,quality]=useState(false),[audio,sound]=useState(false),[mesh,include]=useState(false),[rounds,limit]=useState(2)
  const [project,ue]=useState({level:'',sequence:'',preset:''})
  const [last,show]=useState<any>(null)
  const known=useRef('')
  const originalVideo=useRef<HTMLVideoElement>(null)
  useEffect(()=>{
    const v=originalVideo.current
    if(!v)return
    if(!playing||Math.abs(v.currentTime-frame/data.state.fps)>.15)v.currentTime=frame/data.state.fps
    if(playing&&v.paused)void v.play().catch(()=>{})
    if(!playing&&!v.paused)v.pause()
  },[frame,playing,view,data.state.fps])
  const {state:s,job:j}=data
  const [continuing,phase]=useState('')
  const busy=!!(pending||j.running||continuing||production.active)
  const item=snap.scene.items.find(i=>i.id===id)
  const chosen=video||(videos.includes(s.video)?s.video:current||(videos.length===1?videos[0]:''))
  const src=(name:string)=>media(w,name)
  const movie=s.outputs.find((n:string)=>n.endsWith('.mp4'))
  const read=async()=>{
    const d=await callShot(w,'status')
    if(d.job.id&&known.current!==d.job.id&&!d.job.running){
      known.current=d.job.id
      if(d.job.result?.preview){show(d.job.result);viewAs(d.job.result.reference?1:0)}
      if(d.job.result?.paths?.some((n:string)=>n.endsWith('.mp4')))viewAs(4)
      await refresh()
      report(w,'场景','镜头制作',d.job.error||d.job.result?.note||'已完成')
    }
    seek(n=>Math.min(d.state.count-1,n))
    set(d)
  }
  useEffect(()=>{void read().catch(e=>fail(e.message))},[w])
  useEffect(()=>{
    if(!j.running)return
    const t=setInterval(()=>void read().catch(e=>fail(e.message)),1200)
    return ()=>clearInterval(t)
  },[j.running])
  useEffect(()=>{
    if(!playing)return
    const start=performance.now(),at=frame
    const timer=setInterval(()=>{
      const n=at+Math.floor((performance.now()-start)*s.fps/1000)
      seek(Math.min(s.count-1,n))
      if(n>=s.count-1)play(false)
    },25)
    return ()=>clearInterval(timer)
  },[playing,s.fps,s.count])
  useEffect(()=>{
    const base=item||snap.scene.camera||{position:[6,5,11],target:[0,1,0],fov:42}
    fill({mass:5,bounce:.1,friction:.45,release:0,physics:'',bevel:0,reduce:1,grab:0,drop:s.count,light:s.light,...base,...s.effects.find((e:any)=>e.id===id),...sample(s.keys,id,frame)})
  },[id,frame,s,snap.revision])
  const run=async(op:string,extra:any={})=>{
    if(busy&&op!=='stop')return
    const confirmed=['animate','tune'].includes(op)
    if(confirmed&&!window.confirm(op==='tune'?'将参考帧与渲染图发送给已配置的视觉模型，最多 '+rounds+' 轮，采用评分更高的布局。继续？':'按抽样帧分批调用视觉模型，更新自动轨道并保留手工帧。继续？'))return
    const replace=['analyse','director'].includes(op)&&s.video&&s.video!==chosen
    if(replace&&!window.confirm('更换视频将清空当前轨道和姿态，可从历史恢复。继续？'))return
    play(false);wait(true);fail('')
    if(['edit','key','detail','arrange','restore','part'].includes(op)){show(null);viewAs(0)}
    try{
      await callShot(w,op,{id,revision:snap.revision,frame,video:chosen,confirmed,replace,mesh,rounds,hd,audio,...extra})
      if(op==='analyse'){seek(0);show(null);viewAs(0)}
      await read()
    }catch(e){fail((e as Error).message)}finally{wait(false)}
  }
  const field=(name:string,label:string,step=.1)=><label>{label}<input type="number" step={step} value={form[name]??0} onChange={e=>fill({...form,[name]:Number(e.target.value)})}/></label>
  const triple=(name:string,label:string)=><label>{label}<span>{(form[name]||[]).map((v:number,i:number)=><input type="number" key={i} title={'XYZ'[i]} value={Number(v.toFixed(4))} step={name==='rotation'?5:.1} onChange={e=>fill({...form,[name]:form[name].map((x:number,k:number)=>i===k?Number(e.target.value):x)})}/>)}</span></label>
  const act=(op:string,label:string,extra?:any)=><button disabled={busy} onClick={()=>void run(op,extra)}>{label}</button>
  const [mark,draw]=useState<number[]|null>(null)
  const [drag,dragging]=useState(false)
  const atPoint=(e:React.PointerEvent<HTMLDivElement>)=>{
    const b=e.currentTarget.getBoundingClientRect()
    const k=Math.min(b.width/s.width,b.height/s.height)
    const clamp=(v:number)=>Math.min(1,Math.max(0,v))
    return [clamp((e.clientX-b.left-b.width/2)/(s.width*k)+.5),clamp((e.clientY-b.top-b.height/2)/(s.height*k)+.5)]
  }
  const rectangle=mark?[Math.min(mark[0],mark[2]),Math.min(mark[1],mark[3]),Math.max(mark[0],mark[2]),Math.max(mark[1],mark[3])]:null
  useEffect(()=>{draw(null);dragging(false)},[frame,id,view])
  const selectedTrack=s.keys.filter((k:any)=>k.id===id)
  const currentKey=selectedTrack.find((k:any)=>k.frame===frame)
  const [instruction,instruct]=useState('')
  const [part,setPart]=useState<any>(null)
  const [draft,stage]=useState<any>(null)
  const [linked,cards]=useState<any[]>([])
  const [advanced,expand]=useState(false)
  const missing=production.rows.filter(n=>!n.item)
  const pick=(v:string|null)=>{setPart(null);select(v||'@camera');instruct('');stage(null);play(false);viewAs(0);if(mode===-1)expand(false)}
  useEffect(()=>{
    void fetch('/api/oc/linked-characters',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspace:w})}).then(r=>r.json()).then(x=>cards(x.cards||[])).catch(()=>{})
  },[w])
  useEffect(()=>{stage(null)},[frame,snap.revision,id,mode])
  useEffect(()=>setPart(null),[snap.revision,mode])
  const change=(key:string,index:number,step:number)=>{
    const v=draft||part||form
    if(!v[key])return
    viewAs(0)
    stage({...v,[key]:v[key].map((n:number,i:number)=>i===index?n+step:n)})
  }
  const nudge=(axis:number,amount:number)=>change('position',axis,amount)
  const zoom=(factor:number)=>{
    const v=draft||part||form
    viewAs(0)
    stage(item?{...v,scale:v.scale.map((n:number)=>n*factor)}:{...v,fov:Math.min(110,Math.max(10,v.fov*factor))})
  }
  const apply=async()=>{
    if(!draft)return
    if(part)await run('part',{...draft,node:part.node})
    else if(selectedTrack.length)await run('key',{...draft,id,frame,manual:true})
    else await run('edit',{items:item?[{...draft,id}]:[],camera:item?undefined:draft,manual:true})
    stage(null)
  }
  const auto=async()=>{
    if(!window.confirm('为「'+snap.workspace.name+'」自动搭建与精修？会把原片关键帧和预览发给 '+data.model+'，最多两轮校准。保留已有模型和手工锁定的对象。'))return
    await run('director',{confirmed:true,plan:production.rows.map(({name,detail,kind})=>({name,detail,kind}))})
  }
  const resume=async(c:any)=>{
    if(!window.confirm('继续「'+c.name+'」的材质、绑定和表情制作，完成后自动入场。复用已有头身，后续步骤可能消耗 Tripo 积分和模型额度。'))return
    phase('人物工作室正在接续制作，请保持工作台打开')
    fail('')
    try{
      const task={kind:'人物' as const,name:c.name,detail:''}
      localStorage.setItem('studio:character:'+w+':'+c.name,c.id)
      await design(w,task,chosen,c.name,()=>false,[task])
      await refresh()
    }catch(e){fail((e as Error).message)}finally{phase('')}
  }
  const previewTracks=!part&&draft&&mode===-1?[...s.keys.filter((k:any)=>k.id!==id),{...draft,frame,id}]:s.keys
  return createPortal(<div className="shot" role="dialog" aria-modal="true" aria-label="精修与复刻">
    <header><Camera size={20}/> <strong>{snap.workspace.name}</strong><small>智能制作</small><span/><button data-on={mode===-1} onClick={()=>{tab(-1);expand(false);viewAs(0)}}>自动制作</button><button onClick={()=>{expand(!advanced);tab(advanced?-1:0)}}>{advanced?'收起工具':'高级工具'}</button>{advanced&&modes.map((m,i)=><button key={m} data-on={mode===i} onClick={()=>tab(i)}>{m}</button>)}<span/><button disabled={!!continuing} onClick={close}><X size={17}/> 返回</button></header>
    <main><section>
      <nav>{views.map((m,i)=>mode===-1&&((i===4&&!movie)||(i>0&&i<4&&!last?.reference))?null:<button key={m} data-on={view===i} disabled={i===5?!s.video:i===4?!movie:i>0&&!last?.reference} onClick={()=>{play(false);viewAs(i)}}>{m}</button>)}
      {view===2&&<input aria-label="叠加强度" type="range" min="0" max="1" step=".01" value={mix} onChange={e=>opacity(+e.target.value)}/>}
      <span/>{act('preview','对比当前帧')}</nav>
      <div className={'shot-view v'+view}>
        {view===5?<video ref={originalVideo} muted playsInline src={src('source')} onLoadedMetadata={e=>e.currentTarget.currentTime=frame/s.fps} onError={()=>fail('原片编码无法直接播放，请用对比当前帧查看')}/>:view===0?<SceneDocCanvas scene={snap.scene} models={snap.models} workspaceId={w} selectedId={id} onPart={mode===-1?setPart:undefined} part={part?(draft||part):null} onSelect={v=>mode===-1?pick(v):select(v||'@camera')} tracks={previewTracks} filmFrame={frame}/>:view===4&&movie?<video controls src={src(movie)}/>:last?.reference?<><img src={src(last.reference)} alt="对标视频帧"/><img style={{opacity:view===2?mix:1}} src={src(last.preview)} alt="Blender 样片"/></>:null}
        {view===5&&!playing&&item&&<div className="shot-mark" onPointerDown={e=>{const a=atPoint(e);draw([...a,...a]);dragging(true);e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={e=>{if(mark&&drag)draw([...mark.slice(0,2),...atPoint(e)])}} onPointerUp={()=>dragging(false)} onPointerCancel={()=>dragging(false)}>
          <svg width="100%" height="100%" viewBox={'0 0 '+s.width+' '+s.height}>{rectangle&&<rect x={rectangle[0]*s.width} y={rectangle[1]*s.height} width={(rectangle[2]-rectangle[0])*s.width} height={(rectangle[3]-rectangle[1])*s.height} fill="#46ffd72a" stroke="#37f4c0" strokeWidth="2" vectorEffect="non-scaling-stroke"/>}</svg>
        </div>}
      </div>
      <nav>{view===0?'点选物件精修 · 拖动旋转 · 滚轮缩放':view===5?'原片 · 跟随项目时间轴':view===4?'项目成片':'原片 / Blender · 已渲染第 '+last?.frame+' 帧 · SSIM '+last?.similarity?.toFixed(3)}<span/>{s.fps.toFixed(2)} FPS</nav>
      <footer><nav><button disabled={busy} onClick={()=>{if(view!==5)viewAs(0);if(frame===s.count-1)seek(0);play(!playing)}}>{playing?<Pause size={15}/>:<Play size={15}/>}</button>
      <input type="number" min={0} max={s.count-1} value={frame} onChange={e=>seek(Math.max(0,Math.min(s.count-1,Math.round(+e.target.value))))}/> / {s.count-1} 帧 <span/>{(frame/s.fps).toFixed(2)} 秒 · {selectedTrack.length} 个关键帧</nav>
      <div className="shot-seek"><input aria-label="项目时间轴" type="range" min="0" max={s.count-1} value={frame} onChange={e=>{play(false);seek(+e.target.value);if(view!==5)viewAs(0)}}/>
      {selectedTrack.map((k:any)=><button key={k.frame} title={'跳到 '+k.frame} style={{left:(100*k.frame/Math.max(1,s.count-1))+'%'}} onClick={()=>{seek(k.frame);viewAs(0)}}/>)}</div></footer>
    </section>
    <aside><h3>{mode===-1?'项目总指挥':modes[mode]}</h3>    {mode===-1&&<>
      <div className="auto-project">
        <b>{thread||snap.workspace.name}</b>
        <p>{s.video? (s.count/s.fps).toFixed(2)+' 秒 · '+s.count+' 帧 · '+s.cuts.length+' 个镜头':chosen?'已匹配对标视频':'等待选择对标视频'}</p>
        <p>{snap.scene.items.length} 个场景物件 · {data.model||'读取模型配置中'}</p>
        {videos.length>1&&<select value={chosen} onChange={e=>{choose(e.target.value);production.setVideo(e.target.value)}}>{videos.map(v=><option key={v} value={v}>{v.slice(8)}</option>)}</select>}
        {data.legacy&&<button disabled={busy} onClick={()=>run('arrange')}>修复旧版等距布局 · 本机估算</button>}
        {linked.map(c=><p key={c.id}>已接续 {c.name} · {c.step==='candidates'?'头身候选已保存':c.step}</p>)}
      </div>
      <fieldset disabled={busy}>
        <button className="shot-auto" disabled={!chosen} onClick={()=>void auto()}>{j.running?'正在自动搭建与精修…':'✦　自动搭建与精修'}</button>
        {j.running&&<p role="status">{j.line||'正在执行…'}</p>}
        {j.error&&!j.running&&<p role="alert" style={{color:'#b42318'}}>{j.error}</p>}
        <p>分析原片 → 复用模型 → 摆位与对比修正。将参考帧和预览发给当前模型，不重新购买模型。</p>
        {!chosen&&<p>请在首页上传对标视频，或从上方选择原片。</p>}
        {missing.length>0&&<details><summary>继续制作缺少的素材 · {missing.length} 项</summary>
          <p>{missing.map(n=>n.name).join('、')}</p>
          <button onClick={()=>{close();production.automation('director');onPlan()}}>核对清单并派发</button>
        </details>}
        {linked.filter(c=>!snap.scene.items.some(i=>i.name===c.name)).map(c=><button key={c.id} onClick={()=>void resume(c)}>接着做「{c.name}」并入场</button>)}
        <div className="fine-title">点选后微调</div>
        <select aria-label="点选物件" value={id} onChange={e=>pick(e.target.value)}><option value="@camera">摄影机</option>{snap.scene.items.filter(i=>i.visible).map(i=><option key={i.id} value={i.id}>{i.name||i.id}</option>)}</select>
        <p>在左侧点一下要修改的物件。{selectedTrack.length?'修改会写入当前帧。':'保存后自动精修将保留你的调整。'}</p>
        {part?<><b>已选建筑部件 · {part.name}</b><button onClick={()=>{setPart(null);stage(null)}}>改为调整整个环境</button></>:<>
        <textarea value={instruction} onChange={e=>instruct(e.target.value)} placeholder={item?'例如：把它向右移半米，放大一点':'例如：镜头向前推，贴近原片视角'}/>
        <button disabled={!instruction.trim()} onClick={()=>void run('detail',{confirmed:true,instruction})}>只让 AI 修改{item?.name||'摄影机'}</button></>}
        <div className="nudge">
          {['向左','向右','靠前','靠后','升高','降低'].map((label,n)=><button key={label} onClick={()=>nudge([0,0,2,2,1,1][n],[-1,1,1,-1,1,-1][n]*.2)}>{label}</button>)}
          {item?<><button onClick={()=>zoom(.9)}>缩小</button><button onClick={()=>zoom(1.1)}>放大</button><button onClick={()=>change('rotation',1,15)}>旋转 15°</button></>:<><button onClick={()=>zoom(.9)}>拉近</button><button onClick={()=>zoom(1.1)}>拉远</button></>}
        </div>
        <button className="apply-one" disabled={!draft} onClick={()=>void apply()}>保存本次微调</button>
        {s.locked?.includes(id)&&<button onClick={()=>void run('unlock')}>允许自动精修再次调整此项</button>}
        {data.history.length>0&&<button onClick={()=>void run('restore',{version:data.history[0]})}>撤销上次场景修改</button>}
      </fieldset>
    </>}
    {mode!==-1&&<>
    <select aria-label="操作对象" value={id} onChange={e=>select(e.target.value)}><option value="@camera">摄影机</option>{snap.scene.items.filter(i=>i.visible).map(i=><option key={i.id} value={i.id}>{i.name||i.id}</option>)}</select>
    <fieldset disabled={busy||playing}>
    {mode===0&&<>
      <h4>项目视频</h4>
      <select value={chosen} onChange={e=>choose(e.target.value)}>{[...new Set([...videos,...(s.video?[s.video]:[])])].map((v:string)=><option key={v} value={v}>{v.slice(8)}</option>)}</select>
      {act('analyse','分析镜头与时长')}
      {s.video?<><p>{s.video.slice(8)} · {s.width} × {s.height} · 共 {s.cuts.length} 镜</p>
      <div className="shot-cuts">{s.cuts.map((n:number,i:number)=><button key={n} onClick={()=>{play(false);seek(n);viewAs(0)}}>镜 {i+1} · {(n/s.fps).toFixed(2)} s</button>)}</div>
      {item&&<><p>选中接地物件，切到「原片」暂停，拖框圈住它。按底边中心推算轨迹，保留手工帧，适用于已校准机位。</p>
      {rectangle?act('track','跟踪至本镜头结束',{rect:rectangle}):<button onClick={()=>{play(false);viewAs(5)}}>原片框选目标</button>}</>}
      {act('animate','AI 提取运镜与物件轨迹')}
      <button onClick={()=>{if(window.confirm('自动校准场景、提取主角动作、批量调用视觉模型生成轨迹，检查中间帧后渲染 540p 样片？'))void run('pipeline',{video:s.video,confirmed:true,finish:true})}}>一键复刻并输出样片</button>
      <p>先校准静态构图，再生成轨迹。时间轴以原片平均帧率换算，快速动作请逐帧复核。</p></>:<p>请先在首页拖入对标视频。没有视频时可编辑默认为 10 秒的项目。</p>}
    </>}
    {(mode===1||mode===2)&&<>
      <h4>{item?'物件变换 · XYZ':'摄影机 · XYZ'}</h4>
      {triple('position','位置 m')}
      {item?<>{triple('rotation','旋转 °')}{triple('scale','缩放')}</>:<>{triple('target','目标 m')}{field('fov','垂直视角 °',1)}</>}
      {mode===1&&<>
        {field('light','照明倍率')}
        {item&&<>{item.type!=='model'&&triple('size','尺寸 m')}
          <label>表面色<input type="color" value={form.color||'#888888'} onChange={e=>fill({...form,color:e.target.value,paint:true})}/></label>
          {item.type==='model'&&<label><input type="checkbox" checked={!!form.paint} onChange={e=>fill({...form,paint:e.target.checked})}/>覆盖模型贴图材质</label>}
          {field('roughness','粗糙度')}{field('metalness','金属度')}{field('bevel','倒角 m',.001)}{field('reduce','保留面数比例',.05)}
        </>}
        {act('edit','应用到场景',{items:item?[{...form,id}]:[],camera:item?undefined:form,effect:form,light:form.light})}
        <p>倒角、减面与灯光在 Blender 样片中生效。已有关键帧将覆盖静态变换。</p>
        <h4>参考帧校准</h4>
        <label>最多轮数<input type="number" value={rounds} min="1" max="5" onChange={e=>limit(Math.min(5,Math.max(1,Math.round(+e.target.value))))}/></label>
        {act('tune','对照原帧自动修正')}
      </>}
      {mode===2&&<>
        {act('key',currentKey?'更新当前关键帧':'插入当前关键帧',{...form,id,frame})}
        {currentKey&&act('remove','删除当前关键帧')}
        {item&&<><h4>角色与接触</h4>
        {act('pose','提取主角动作并绑定此模型')}
        {s.poses>0&&act('clearPose','解除动作绑定')}
        <p>已记录 {s.poses} 组姿态。需要人形骨骼，支持主角上下肢。根节点位移由物件轨道控制。</p>
        <label>右手抓取<select value={form.grip||''} onChange={e=>fill({...form,grip:e.target.value})}><option value="">无</option>{snap.scene.items.filter(i=>i.id!==id&&i.type==='model').map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
        {form.grip&&<>{field('grab','抓取帧',1)}{field('drop','放开帧',1)}</>}
        <h4>刚体 · 包围盒碰撞</h4>
        <select value={form.physics||''} onChange={e=>fill({...form,physics:e.target.value})}><option value="">关闭</option><option value="active">动态刚体</option><option value="passive">固定碰撞体</option></select>
        {form.physics&&<>{field('release','释放帧',1)}{field('mass','质量 kg')}{field('friction','摩擦')}{field('bounce','弹性')}</>}
        {act('edit','保存动作与物理设置',{effect:form})}
        {act('audit','检查当前帧网格相交')}</>}
      </>}
    </>}
    {mode===3&&<>
      <p>请在 Blender 启用 MCP for Blender。每次推送新建项目集合并隐藏上次集合。手动调整物件的父节点，再回收位置、旋转、缩放和相机。</p>
      {act('push','推送当前项目到 Blender')}
      {act('sync','把工作台场景同步到 Blender 全场景')}
      <label><input type="checkbox" checked={mesh} onChange={e=>include(e.target.checked)}/>一并回收选中的静态网格</label>
      {act('pull','从 Blender 回收修改')}
      <p>回收前请停在第一帧。网格回收适用于无骨骼、无动画的选中物件，将生成新的 GLB。</p>
      <h4><RotateCcw size={14}/> 版本历史</h4>
      {data.history.map((n:string)=><button key={n} onClick={()=>{if(window.confirm('恢复此版本的场景和轨道？'))void run('restore',{version:n})}}>{new Date(Number(n.split('-')[0])).toLocaleString()} · 恢复</button>)}
    </>}
    {mode===4&&<>
      <label>输出<select value={hd?'4k':'hd'} onChange={e=>quality(e.target.value==='4k')}><option value="hd">1920 × 1080</option><option value="4k">3840 × 2160</option></select></label>
      <label><input type="checkbox" checked={audio} onChange={e=>sound(e.target.checked)}/>合入原片音轨</label>
      {act('save','保存 Blender 工程')}
      {act('movie','快速渲染 540p 样片',{draft:true})}
      {act('movie','Cycles 渲染并合成 MP4')}
      {act('verify','对照原片抽帧验收')}
      <h4>Unreal Engine</h4>
      {act('ue','导出动画 FBX 与工程')}
      <p>导入 UE 并绑定关卡序列后，可运行本机 Movie Render Queue。使用应用配置的 UE 工程。</p>
      {(['level','sequence','preset'] as const).map((k,i)=><label key={k}>{['关卡','序列','预设'][i]}<input value={project[k]} placeholder="/Game/…" onChange={e=>ue({...project,[k]:e.target.value})}/></label>)}
      {act('unreal','调用 UE 渲染队列',project)}
      <h4>项目输出</h4>
      <p>{snap.workspace.dir}/镜头制作</p>
      {s.outputs.map((n:string)=><a key={n} href={src(n)} download={n}>{n}</a>)}
    </>}
    </fieldset>
    </>}
    <div className="shot-status" role="status"><ArrowLeftRight size={14}/> {error||continuing||j.error||j.line||'就绪'}
      {j.running&&<button onClick={()=>void run('stop')}>停止当前任务</button>}
      {j.result?.preview&&j.result.reference&&mode===-1&&<button onClick={()=>viewAs(1)}>查看原片对照</button>}
      {j.result?.note&&<p>{j.result.note}</p>}
      {mode!==-1&&j.result?.issues&&<p>骨骼匹配 {j.result.bones} · 提示 {j.result.issues.length} 项<br/>{j.result.issues.join('、')}</p>}
      {j.result?.metrics?.map((v:any)=><p key={v.id}>{v.id} · 投影框 IoU {(v.iou*100).toFixed(1)}%</p>)}
      {mode!==-1&&j.result?.scores?.map((v:any,n:number)=>v!=null&&<p key={n}>{typeof v==='number'?'第 '+n+' 轮 · '+v.toFixed(3):v.frame+' 帧 · '+v.score.toFixed(3)}</p>)}
    </div>
    </aside></main>
  </div>,document.body)
}

