import {checkReplay,replay} from './replay.mjs'
import {mkdirSync,existsSync,readFileSync,writeFileSync,readdirSync,renameSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {detailFrames} from '../../server/blenderSet.ts'
import {preflight,autopilot,lastAuto,progressAuto} from '../../server/autopilot.ts'
import {castList,equipmentList,checkGlb} from '../../server/liftAssets.ts'
import {localRequest,interruptedSource} from '../../server/localPost.ts'
import {safeTarget} from '../../server/workspaces.ts'
import {liftScript} from '../../src/lib/liftCase.ts'
import {tuning} from '../../src/lib/liftTuning.ts'

export function studio(dir,root){
 mkdirSync(dir,{recursive:true})
 const film=safeTarget(dir,'镜头制作')
 mkdirSync(film,{recursive:true})
 mkdirSync(safeTarget(dir,'models'),{recursive:true})
 const snap={revision:'local',models:'local'}
 const options=()=>({people:castList(dir),devices:equipmentList(dir).filter(f=>/\.glb$/i.test(f))})
 const safe=(r={})=>({
  mode:'lift',localTemplate:true,safetyLesson:true,script:liftScript,tuning:tuning(r.tuning),
  title:typeof r.title==='string'?r.title.slice(0,23):'',useModel:false,voice:r.voice==='none'?'none':'auto',
  draft:r.draft!==false,proofOnly:r.proofOnly===true,exchange:r.unreal===true||r.exchange===true,unreal:r.unreal===true,
  nearCast:r.nearCast||'',farCast:r.farCast||'',equipment:r.equipment||''
 })
 let job=null
 const inspect=r=>preflight(dir,root,{},safe(r),snap)
 const status=()=>{
  if(job?.running){progressAuto(dir,job);return {id:job.id,running:true,line:job.line,percent:job.percent}}
  const last=lastAuto(dir)
  return last?{...last,recovery:interruptedSource(dir,last)}:null
 }
 function start(r,signature){
  if(job?.running)throw Error('正在制作，请等待或停止')
  const input=safe(r),expected=inspect(input)
  if(!signature||signature!==expected.signature)throw Error('制作单已改变，请重新检查')
  return launch({...input,expected})
 }
 function finish({name,title,voice,recover}={}){
  if(job?.running)throw Error('正在制作，请等待或停止')
  let source
  if(recover){
   source=interruptedSource(dir,lastAuto(dir))
   if(!source||source.id!==recover)throw Error('未找到可继续的完整画面，请刷新')
  }else{
   if(typeof name!=='string'||!/^\d{13}-[a-f0-9]{8}\.mp4$/.test(name)||!existsSync(safeTarget(dir,'镜头制作/'+name)))throw Error('请先选择本地成片')
   if(typeof title!=='string'||title.length>23||!['none','auto'].includes(voice))throw Error('请检查片头文字或声音')
   source={id:name.slice(0,-4),title,voice}
  }
  return launch(safe(localRequest(dir,source.id)),source)
 }
 function quick(r,target){
  if(job?.running)throw Error('正在制作，请等待或停止')
  if(!detailFrames.has(target))throw Error('未知的局部机位')
  if(target==='device'&&!r?.equipment)throw Error('请先选择设备')
  const input=safe({...r,proofOnly:true,unreal:false,exchange:false})
  return launch({...input,expected:inspect(input)},undefined,{target,unreal:r?.unreal===true})
 }
 function remake(name,file){
  if(job?.running)throw Error('正在制作，请等待或停止')
  const src=checkReplay(dir,name,file)
  const id=Date.now()+'-'+randomUUID().slice(0,8)
  const ticket=job={id,started:Date.now(),controller:new AbortController(),running:true,automatic:true,line:'准备复刻',percent:1}
  const done=replay(dir,root,ticket,src,file).finally(()=>ticket.running=false)
  done.catch(()=>{})
  return {id,done}
 }
 function launch(input,post,detail){
  const id=Date.now()+'-'+randomUUID().slice(0,8)
  job={id,started:Date.now(),controller:new AbortController(),running:true,automatic:true,line:'准备工程',percent:1}
  const ticket=job
  const done=autopilot(dir,root,{}, {...input,confirmed:true},snap,ticket,{outputs:[],keys:[],effects:[],poses:{}},post,detail).finally(()=>ticket.running=false)
  done.catch(()=>{})
  return {id,done}
 }
 function add(kind,data){
  if(job?.running||!['character','device'].includes(kind)||data.length>128*1024**2)throw Error('无法导入该模型')
  if(kind==='device')checkGlb(data)
  else {
   if(data.toString('ascii',0,4)!=='glTF'||data.readUInt32LE(4)!==2||data.readUInt32LE(8)!==data.length)throw Error('请使用 GLB 2.0')
   const doc=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)))
   if(doc.skins?.length!==1||doc.skins[0].joints?.length!==59||doc.animations?.length||[...(doc.buffers||[]),...(doc.images||[])].some(b=>b.uri))throw Error('需要内嵌资源、不带动画的 59 骨骼人物 GLB')
  }
  const file='models/'+kind+'-'+Date.now()+'-'+randomUUID().slice(0,6)+'.glb'
  writeFileSync(safeTarget(dir,file),data,{flag:'wx'})
  return file
 }
 const preset=safeTarget(dir,'制作参数.json')
 return {start,quick,remake,finish,status,options,inspect,add,stop:()=>job?.controller.abort(),
  save(r){const v=safe(r),temp=preset+'-'+randomUUID();writeFileSync(temp,JSON.stringify(v,null,2),{flag:'wx'});renameSync(temp,preset);return v},
  restore(){return safe(existsSync(preset)?JSON.parse(readFileSync(preset,'utf8')):{proofOnly:true})},
  history:()=>readdirSync(film).filter(f=>/^\d{13}-[a-f0-9]{8}\.(mp4|jpg|png)$/.test(f)).sort().reverse(),
  previous(name){
   if(!/^\d{13}-[a-f0-9]{8}\.(mp4|jpg|png)$/.test(name))throw Error('版本无效')
   const r=JSON.parse(readFileSync(safeTarget(dir,'镜头制作/'+name.split('.')[0]+'/request.json'),'utf8'))
   if(name.endsWith('.png')&&detailFrames.has(r.detail?.target))
    return {...safe({...r,unreal:r.detail.unreal===true}),camera:r.detail.target}
   return safe(r)
  }
 }
}
export {groups,fields} from '../../src/lib/liftTuning.ts'
export {metalReady} from '../../server/liftUE.ts'
export {actionStudio} from './action-engine.mjs'
export {filmStudio} from './film-engine.mjs'
