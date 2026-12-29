// Local-only finishing. Never run commands or load Python from an interrupted project.
import {constants,copyFileSync,existsSync,readFileSync,statSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual as equal} from 'node:util'
import {safeTarget} from './workspaces.ts'
import {digest} from './editorial.ts'
import {baseLook,proofFrames} from './liftDirector.ts'
import {localDesign} from '../src/lib/liftTuning.ts'
import {liftScript} from '../src/lib/liftCase.ts'
import {verifiedLiftRender} from './liftRecovery.ts'

export type LocalPost={id:string;title:string;voice:'auto'|'none'}
const key=/^\d{13}-[a-f0-9]{8}$/
function project(dir:string,id:string){
  if(typeof id!=='string'||!key.test(id))throw Error('无效的制作版本')
  return (name:string)=>safeTarget(dir,'镜头制作/'+id+'/'+name)
}
function regular(file:string,maxMB=2){
  const stat=statSync(file)
  if(!stat.isFile()||stat.size<1||stat.size>maxMB*1024**2)throw Error('工程文件类型或大小异常')
  return file
}
const json=(file:string)=>JSON.parse(readFileSync(regular(file),'utf8'))
export function localRequest(dir:string,id:string){
  const file=project(dir,id),r=json(file('request.json'))
  if(r.mode!=='lift'||r.script!==liftScript||r.confirmed!==true||r.safetyLesson!==true||r.localTemplate!==true||
      r.useModel!==false||r.visualReview!==false||r.proofOnly!==false||r.reference||r.subtitles||r.direction||r.topic||
      typeof r.title!=='string'||!['auto','none'].includes(r.voice)||typeof r.draft!=='boolean'||
      typeof r.unreal!=='boolean'||r.exchange!==r.unreal)throw Error('仅支持本地制作的完整渲染')
  return r
}
export function interruptedSource(dir:string,record:any){
  if(!record?.error||record.useModel!==false)return
  try{
    const id=record.postSource||record.id
    const p=project(dir,id)
    if(existsSync(safeTarget(dir,'镜头制作/'+record.id+'.mp4')))return
    const request=localRequest(dir,id)
    const a=json(p('visual.audit.json'))
    if(a.checked!==531||a.errorCount!==0||a.renderedFrames!==531||a.reusedFrames!==0)return
    regular(p('visual.mp4'),512);regular(p('visual.blend'),512)
    const pending=record.pendingPost
    if(pending?.id===id&&typeof pending.title==='string'&&pending.title.length<=23&&['none','auto'].includes(pending.voice))
      return {id,title:pending.title,voice:pending.voice}
    return {id,title:request.title,voice:request.voice}
  }catch{return}
}
export function renderProfile(root:string,scene:string|undefined,lesson:boolean,look:typeof baseLook,plan:any,expected?:string){
  const names=['lift_movie.py','lift_guard.py','lift_output.py',...(lesson?['lift_lesson.py']:[]),'library/workshop.blend']
  const hashes=names.map(f=>digest(readFileSync(join(root,f))))
  const profile=()=>digest(JSON.stringify([scene,lesson,look,plan.size,plan.samples,plan.fps,plan.count,...hashes]))
  const current=profile()
  if(!expected||expected===current||!lesson)return current
  // Beta 2 produced two known serializations of the same stripped workshop.
  // Only allow these historical ingredients for post, never for new renders.
  const packs=['226d90ca0abb5558abfc097d40cb00a7ea6bc4f3f342319d2f99d8e5de127393',
               '6ff7e5b1cf92d290826b503c3be9c2928e85621431ab2b65f63018c293baabab']
  const encoder='5307751934a7f66553930d411b4ce2b99b01a298a503d09e5c1d9dfa4e1cbfce'
  if(!packs.includes(hashes[4])||hashes[2]!==encoder)return current
  // The fast stills path leaves the full movie unchanged. Match only the
  // known pair of pre-preview scripts, and only on this reviewed revision.
  const scripts=[[hashes[0],hashes[3]]]
  if(hashes[0]==='7de755e64b4b760bf4561f25fda0cee260b94535e80bb58e2492ffd8516f342b'&&
     hashes[3]==='d462b24780f4a2844cf522dd17a5500283fc73a3ac2c0943de49cc53ca972e58')
    scripts.push(['e95747833ce52fc43352ea804975cf6c3975ac58f0e2af79beff609694d7123c',
                  'b539414de3a20ba1fb4a84722bfd523b6d24e6bd24d3b3fce1f61495e6d55f48'])
  for(const [movie,lessonScript] of scripts)for(const pack of packs){
    hashes[0]=movie
    hashes[3]=lessonScript
    hashes[4]=pack
    // Before proof preservation, lift_output.py used a different temporary filename.
    for(const output of [encoder,'7bfbade104234ae5d26b817a4ec95ca570648f7f10d4ccfa314bc063858738ab']){
      hashes[2]=output
      if(profile()===expected)return expected
    }
  }
  return current
}
export function stagePost(dir:string,root:string,from:string,to:string,plan:any,ff:string){
  const src=project(dir,from),dst=project(dir,to)
  if(from===to||plan.mode!=='lift'||plan.sceneFlow!=='local-studio-v1'||plan.model!==null||plan.proofOnly||!plan.safetyLesson)throw Error('无法继续此任务')
  const request=localRequest(dir,from)
  const {profile,look,...prior}=json(src('plan.json'))
  const v=json(src('visual.json')),a=json(src('visual.audit.json')),approval=json(src('approved.json'))
  const scene=approval.receipt?.sha256
  if(!equal(prior,plan)||!equal(look,baseLook)||!equal(v.look,look)||!equal(v.edits,plan.tuning)||!equal(request.tuning,plan.tuning)||
      v.unreal!==plan.unreal||v.safetyLesson!==true||v.count!==531||v.fps!==25||!equal(v.size,plan.size)||
      approval.model!==null||approval.visualReview!==false||approval.receipt.checked!==531||!equal(approval.look,look)||
      !equal(approval.build,localDesign(plan.tuning,!!plan.equipment)))throw Error('制作参数与原工程不一致')
  if(profile!==v.profile||profile!==a.profile||a.renderedFrames!==531||a.reusedFrames!==0||
      !scene||a.sceneDigest!==scene||v.sceneDigest!==scene||
      profile!==renderProfile(root,scene,true,look,plan,profile))
    throw Error('渲染版本不匹配，需重新制作')
  const copy=(name:string,max=2)=>copyFileSync(regular(src(name),max),dst(name),constants.COPYFILE_EXCL)
  copy('visual.blend',512);copy('visual.mp4',512);copy('proof-1.jpg',5);copy('lesson.json')
  if(digest(readFileSync(dst('visual.blend')))!==scene||digest(readFileSync(dst('proof-1.jpg')))!==approval.proof)
    throw Error('工程或试渲图已改变，无法复用')
  const lessonHash=digest(readFileSync(dst('lesson.json')))
  if(v.lessonDigest!==undefined&&v.lessonDigest!==lessonHash)throw Error('跟踪记录已改变，无法复用')
  const lesson=json(dst('lesson.json'))
  if(lesson.start!==294||lesson.centres?.length!==531||lesson.trace?.length!==89||
      lesson.actors?.length!==2||!lesson.actors.every((item:any)=>item.frames===148&&item.outside===true))throw Error('缺少人物与轨迹记录')
  const save=(name:string,obj:any)=>writeFileSync(dst(name),JSON.stringify(obj,null,2),{flag:'wx'})
  if(plan.unreal){
    const ue=json(existsSync(src('UE/assembled.json'))?src('UE/assembled.json'):src('source-ue.json'))
    if(ue.source!==scene||ue.frames!==531||!(ue.bindings>0))throw Error('UE 装配记录无效')
    save('source-ue.json',ue)
  }
  save('approved.json',approval)
  save('visual.audit.json',a)
  save('visual.json',{...v,ffmpeg:ff,lessonDigest:lessonHash})
  // Read back only staged bytes. No external media references, no fallback to rerendering.
  const sourcePlan={...plan,look,profile}
  save('plan.json',sourcePlan)
  if(!verifiedLiftRender(dir,to,sourcePlan,ff,plan.unreal?'UE5.9 MRQ':'Blender Cycles'))throw Error('原视频与渲染记录不符，无法复用')
  for(const name of ['detail-near.png','detail-far.png','detail-device.png',...proofFrames.map(f=>String(f).padStart(4,'0')+'.png')])
    if(existsSync(src(name)))copy(name,10)
  save('post-source.json',{id:from,scene,video:a.videoDigest,profile})
  return {profile,look}
}
