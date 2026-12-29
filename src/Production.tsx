import {useState} from 'react'
import {ListChecks,RotateCw,ChevronRight,Plus,X} from 'lucide-react'
import {departments,type Need,type Department} from './lib/requirements'
import type {useProduction} from './useProduction'
import './Production.css'
type Row=Need & {checked:boolean;rebuild?:boolean;asset?:string;error?:string;output?:string;stage?:string}
const pages={人物:'characters',设备:'devices',场景:'scene'} as const
export function Production({p,go,focus}:{p:ReturnType<typeof useProduction>;go:(id:typeof pages[Department]|'assets')=>void;focus?:Department}){
  const {rows,selected,review,original}=p
  const [editing,edit]=useState(-1)
  const update=(i:number,data:Partial<Row>)=>p.save(original.map((v,j)=>i===j?{...v,error:'',...('name' in data||'detail' in data||'kind' in data?{stage:'',output:''}:{}),...data}:v))
  const missing=selected.filter(n=>!n.found&&!n.image&&!n.resume&&n.kind==='设备').length
  const paid=selected.filter(n=>n.kind==='设备'&&!n.found&&!n.resume).length
  const cards=selected.filter(n=>n.kind==='人物'&&!n.found&&!n.resume).length
  const done=rows.filter(n=>n.item?.visible).length
  const locked=!!p.active||review
  const end=p.batch?.steps.finish
  const stages=departments.map(kind=>{
    const group=rows.filter(n=>n.kind===kind)
    const errors=group.filter(n=>n.error&&!n.item).length
    const doing=group.find(n=>n.step?.phase==='进行中')
    const count=group.filter(n=>n.item?.visible).length
    const waiting=group.some(n=>n.step?.phase==='等待交接')
    return {kind,count,total:group.length,errors,doing,label:doing?'制作中':errors?errors+' 项失败':waiting?'等待交接':!group.length?'暂无任务':count===group.length?'已就绪':group.some(n=>n.checked&&!n.item)?'待处理':'待选择'}
  })
  return <aside className="workspace-panel prod">
    <header><ListChecks size={17}/><strong>{focus?focus+'任务':'项目清单'}</strong><span className="spacer"/>
    <button disabled={locked} title="重新核对资产库" onClick={p.scan}><RotateCw size={15}/></button>
    <button title="关闭清单" onClick={()=>{p.show(false);p.confirm(false)}}><X size={16}/></button></header>
    <section><b>{done} / {rows.length} 已入场</b><span>{p.ready?rows.filter(n=>!n.item&&n.found).length+' 可复用 · '+rows.filter(n=>!n.item&&!n.found).length+' 缺失':'核对资产库…'}</span></section>
    <progress value={done} max={rows.length||1}/>
    {!focus&&<div className="team-strip" aria-label="各岗位进度">
      {stages.map(({kind,count,total,label,doing,errors})=><button key={kind} onClick={()=>go(pages[kind])} title={'打开'+kind+'工作室'} data-tone={doing?'live':errors?'bad':total&&count===total?'done':'idle'}>
        <b>{kind}<span>{count}/{total}</span></b><span>{label}</span>
      </button>)}
    </div>}
    {end&&<div className="team-status" role="status"><b>{p.here?'当前交接':'上次交接'} · {end.phase==='进行中'&&!p.here?'待核对':end.phase}</b><span>{end.task}　{end.note}</span></div>}
    {!focus&&!!p.additions.length&&<button className="team-sync" disabled={locked} onClick={p.includeScene}>从当前场景补入 {p.additions.length} 项已有模型</button>}
    {!focus&&<label>对标视频<select className="project-picker" style={{width:'100%',maxWidth:'100%',marginTop:5}} value={p.video} disabled={locked} onChange={e=>p.setVideo(e.target.value)}><option value="">请选择已上传的视频</option>{p.videos.map(f=><option key={f} value={f}>{f.slice(8)}</option>)}</select></label>}
    <div className="prod-list">
    {!rows.length&&<p>在首页描述项目或拖入参考视频，询问“需要哪些人物、设备和场景？” 清单会自动出现在这里。</p>}
    {departments.filter(k=>!focus||focus===k).map(kind=><div key={kind}>
      <header><button onClick={()=>go(pages[kind])}><strong>{kind}</strong> · {rows.filter(r=>r.kind===kind).length}<ChevronRight size={14}/></button>
      <span className="spacer"/><button title={'添加'+kind} disabled={locked} onClick={()=>{edit(rows.length);p.save([...original,{kind,name:'',detail:'',checked:true}])}}><Plus size={15}/></button></header>
      {rows.filter(r=>r.kind===kind).map(r=><article key={r.i}>
        <div><input type="checkbox" disabled={locked||!!r.item} aria-label={'选择'+r.name} checked={!!r.item||r.checked} onChange={()=>update(r.i,{checked:!r.checked})}/>
        <button className="prod-name" disabled={locked} onClick={()=>edit(editing===r.i?-1:r.i)}>{r.name||'填写名称'}</button>
        <small data-state={r.status}>{r.status}</small></div>
        {r.detail&&<p>{r.detail}</p>}
        {kind==='场景'&&r.item?.src?.includes('-环境_')&&r.item.id.startsWith('job_')&&<button disabled={locked} onClick={()=>update(r.i,{rebuild:true,checked:true,asset:''})}>按视频重建</button>}
        {r.rebuild&&<button disabled={locked} onClick={()=>update(r.i,{rebuild:false,checked:false})}>取消重建</button>}
        {r.output&&<p>{r.output}</p>}
        {r.image&&!r.item&&<p>参考图 · {r.image.name}</p>}
        {!r.item&&!r.image&&!r.found&&!r.resume&&<p>{kind==='人物'?'GPT Image → 角色工作室 · 头身分离':kind==='设备'?'GPT Image → Tripo':'GPT 空间规划 → Blender 4K'}</p>}
        {r.found&&!r.item&&<p>复用 · {r.found.file}</p>}
        {r.error&&!r.item&&r.status!=='进行中'&&<p role="alert">{r.error}</p>}
        {editing===r.i&&!locked&&<fieldset>
          <input placeholder="物件名称" maxLength={48} value={r.name} onChange={e=>update(r.i,{name:e.target.value,asset:undefined})}/>
          <textarea placeholder="数量、外观、位置" maxLength={200} value={r.detail} onChange={e=>update(r.i,{detail:e.target.value})}/>
          <select value={kind} onChange={e=>update(r.i,{kind:e.target.value as Department})}>{departments.map(k=><option key={k}>{k}</option>)}</select>
          {!r.item&&!r.resume&&kind==='设备'&&<label>可选 · 用本地图替代 GPT 设计图
            <input style={{width:'100%'}} type="file" accept="image/png,image/jpeg" onChange={e=>p.attach(r,e.target.files?.[0])}/>
            {r.image&&<button onClick={()=>p.attach(r)}>移除参考图</button>}
          </label>}
          {!r.item&&!r.image&&!r.resume&&<select value={r.asset??'auto'} onChange={e=>update(r.i,{asset:e.target.value==='auto'?undefined:e.target.value})}><option value="auto">自动匹配同名模型</option><option value="">按视频重新制作</option>{p.assets.map(a=><option key={a.id} value={a.id}>{a.sourceLabel} · {a.label}</option>)}</select>}
          <div><button onClick={()=>{edit(-1);p.save(original.filter((_,i)=>i!==r.i))}}>移出清单</button><button onClick={()=>edit(-1)}>完成</button></div>
        </fieldset>}
      </article>)}
    </div>)}
    </div>
    <footer>
    {!focus&&<label>派发终点<select className="project-picker" value={p.autoFilm} disabled={locked} onChange={e=>p.automation(e.target.value)}><option value="director">自动搭建与精修</option><option value="assets">完成场景搭建</option><option value="motion">复刻至动作预演</option><option value="draft">复刻并渲染 540p 样片</option></select></label>}
    {p.autoFilm==='director'&&<p>自动分析原片、搭建缺失的环境并对比修正两轮。已有模型不会重做。</p>}
    {['motion','draft'].includes(p.autoFilm)&&<p>将分批发送对标帧推算轨迹，自动校准、提取主角动作并检查中间帧。相交时暂停出片。动画与物理细节请人工核对。</p>}
    {p.error&&<p role="alert">{p.error}</p>}
    {!focus&&!locked&&!!p.failed.length&&<button className="team-sync" onClick={p.retry}>仅勾选失败的 {p.failed.length} 项，重新核对</button>}
    {p.invalid&&!p.active&&<p role="alert">请检查对标视频、名称和资产选择。</p>}
    {focus?<button className="primary" onClick={()=>go('scene')}>查看工作台场景</button>:p.active?<><p>{p.here?p.pausing?'正在暂停，已提交的远程任务可能仍会继续':'人物与设备并行制作，验证入场后交给场景':'其他对话正在制作'}</p>{p.here&&<button disabled={p.pausing} onClick={p.stop}>暂停派发</button>}</>:review?<><p>将向配置的模型服务发送视频关键帧与需求。预计最多 {cards*12+missing} 张 GPT Image 设计图，{paid} 个设备图生三维任务。设备图将上传到 Tripo，可能产生费用。人物自动生成头身，沿用已选或最新候选，继续材质、组装、绑定、表情和入场，可能消耗额外 Tripo 积分。场景会将 Blender 预览发给模型复核，调整自动入场的资产位置、朝向和尺度。</p>
    <button className="primary" disabled={!p.ready||p.busy||p.invalid||(!selected.length&&p.autoFilm==='assets')} onClick={p.dispatch}>确认并派发 {selected.length} 项</button><button onClick={()=>p.confirm(false)}>返回修改</button></>:<>
    <p>人物与设备可并行制作，入场核验通过后再搭建场景。点击名称可编辑。</p>
    <button className="primary" disabled={!p.ready||p.busy||p.invalid||(!selected.length&&p.autoFilm==='assets')} onClick={()=>{edit(-1);p.confirm(true)}}>{!selected.length&&p.autoFilm!=='assets'?'继续当前项目':done===rows.length&&done?'全部已入场':'核对所选任务 · '+selected.length}</button>
    <button onClick={()=>go('assets')}>资产库</button><button onClick={()=>go('scene')}>查看场景</button></>}
    </footer>
  </aside>
}
