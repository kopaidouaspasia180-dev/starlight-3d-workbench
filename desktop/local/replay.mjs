// One verified 611-frame reference. Reuse only its title artwork, tail and audio.
import {mkdirSync,readFileSync,copyFileSync,writeFileSync,renameSync,statSync,statfsSync,constants,existsSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {execFileSync} from 'node:child_process'
import {digest} from '../../server/editorial.ts'
import {safeTarget} from '../../server/workspaces.ts'
import {child} from '../../server/autopilot.ts'
import {assembleUE,renderUE,metalReady,editor} from '../../server/liftUE.ts'

const expected='0411e1ad5b523a41f95aa2c54a936b122a57a3e03bc0a7a475c74cb66d6da915'
export function checkReplay(dir,name,file){
 if(typeof name!=='string'||!/^\d{13}-[a-f0-9]{8}\.jpg$/.test(name))throw Error('请先选择完成的 12 帧试渲')
 if(statSync(file).size!==1874831||digest(readFileSync(file))!==expected)throw Error('请选择原版 20.37 秒的吊装「十不吊」MP4')
 const id=name.slice(0,-4),path=f=>safeTarget(dir,'镜头制作/'+id+'/'+f)
 const approval=JSON.parse(readFileSync(path('approved.json'),'utf8'))
 const req=JSON.parse(readFileSync(path('request.json'),'utf8'))
 if(!req.localTemplate||!req.safetyLesson||!req.proofOnly||req.useModel||approval.receipt?.checked!==531||
    approval.receipt.sha256!==digest(readFileSync(path('visual.blend')))||
    approval.proof!==digest(readFileSync(path('approved.jpg')))||approval.proof!==digest(readFileSync(safeTarget(dir,'镜头制作/'+name))))
  throw Error('试渲或工程已变化，请重新试渲')
 if(!existsSync(editor())||!metalReady())throw Error('请先配置 UE 5.9 和 Metal 编译器')
 const stat=statfsSync(dir)
 if(stat.bavail*stat.bsize<12*1024**3)throw Error('UE 制作至少需要 12 GB 可用空间')
 return {id,path,approval,req}
}
export function composeArgs(folder,ref){
 const p=f=>join(folder,f)
 const graph=[
  '[0:v]setpts=PTS-STARTPTS,setsar=1[base]',
  '[1:v]scale=720:330:flags=bicubic,format=rgba[dust]',
  '[base][dust]overlay=0:510:shortest=1[fx]',
  "[fx][2:v]overlay=enable='lt(n,160)'[first]",
  "[first][3:v]overlay=enable='gte(n,160)',trim=end_frame=480,setpts=PTS-STARTPTS,format=yuv420p[body]",
  '[4:v]trim=start_frame=480:end_frame=611,setpts=PTS-STARTPTS,setsar=1,format=yuv420p[tail]',
  '[body][tail]concat=n=2:v=1:a=0,fps=30[cut]'
 ].join(';')
 return ['-v','error','-nostdin','-n','-xerror','-i',p('visual.mp4'),'-framerate','30','-i',p('dust-%04d.png'),
  '-i',p('title0.png'),'-i',p('title1.png'),'-i',ref,'-filter_complex',graph,'-map','[cut]','-map','4:a:0',
  '-c:v','libx264','-crf','15','-preset','fast','-pix_fmt','yuv420p','-c:a','copy','-movflags','+faststart',p('pending.mp4')]
}
export async function replay(dir,root,job,src,reference){
 const {id,controller}=job,signal=controller.signal
 const out=f=>safeTarget(dir,'镜头制作/'+f),folder=out(id),p=f=>out(id+'/'+f)
 const save=(f,data)=>writeFileSync(p(f),JSON.stringify(data,null,2),{flag:'wx'})
 const record=status=>{
  const tmp=p('state.tmp')
  writeFileSync(tmp,JSON.stringify({id,started:job.started,useModel:false,automatic:true,replay:true,...status}),{flag:'wx'})
  renameSync(tmp,out('自动制作记录.json'))
 }
 const stage=(line,percent)=>{Object.assign(job,{line,percent});writeFileSync(p('progress.json'),JSON.stringify({line,percent}))}
 const ff=process.env.STARLIGHT_FFMPEG||'/opt/homebrew/bin/ffmpeg'
 const blender=process.env.STARLIGHT_BLENDER_BIN||'/Applications/Blender.app/Contents/MacOS/Blender'
 const run=(bin,args)=>child(bin,args,signal,1800000)
 const scene=(file,script)=>run(blender,['-b','--factory-startup','--disable-autoexec',p(file),'--python-exit-code','1','-P',join(root,script)])
 mkdirSync(folder)
 try{
  record({running:true,line:'核验固定机位复刻工程'})
  stage('Blender · 重排现场与慢放镜头，核对 12 帧',9)
  save('request.json',{...src.req,proofOnly:true,replay:true,source:src.id,unreal:true,exchange:true})
  save('base.json',src.approval)
  copyFileSync(src.path('visual.blend'),p('base.blend'),constants.COPYFILE_EXCL)
  copyFileSync(reference,p('reference.mp4'),constants.COPYFILE_EXCL)
  if(digest(readFileSync(p('reference.mp4')))!==expected)throw Error('原片已改变')
  await scene('base.blend','lift_replay.py')
  const frames=[9,56,69,77,93,129,167,248,314,354,389,448]
  writeFileSync(p('shots.ffconcat'),frames.map(n=>'file '+String(n).padStart(4,'0')+'.png\n').join(''),{flag:'wx'})
  await run(ff,['-v','error','-nostdin','-n','-xerror','-f','concat','-safe','1','-i',p('shots.ffconcat'),'-vf','tile=4x3','-frames:v','1','-q:v','2','-update','1',p('proof.jpg')])
  const hash=digest(readFileSync(p('visual.blend')))
  stage('Blender · 导出工人骨骼、钢板、吊具和车间',16)
  await scene('visual.blend','lift_exchange.py')
  stage('UE5.9 · 装配固定机位与 30 帧序列',17)
  const size=[720,1280]
  await assembleUE(folder,root,size,hash,child,signal,true)
  job.total=480
  stage('UE5.9 · 渲染现场和慢放',18)
  await renderUE(folder,ff,hash,'lift-replay-v1',size,child,signal,true)
  stage('叠加标题和扬尘，接入原片提示卡与音轨',76)
  await run(ff,['-v','error','-nostdin','-n','-ss','0.9','-i',p('reference.mp4'),'-frames:v','1','-update','1',p('graphics.png')])
  await run(join(root,'studio'),['replay',folder])
  await run(ff,composeArgs(folder,p('reference.mp4')))
  stage('逐帧解码检查 · 611 帧与原声',95)
  await run(ff,['-v','error','-nostdin','-xerror','-i',p('pending.mp4'),'-f','null','-'])
  const check=JSON.parse(execFileSync(join(dirname(ff),'ffprobe'),['-v','error','-show_streams','-of','json',p('pending.mp4')],{encoding:'utf8',timeout:15000}))
  const [v,a]=check.streams
  if(v.width!==720||v.height!==1280||Number(v.nb_frames)!==611||v.avg_frame_rate!=='30/1'||a?.codec_type!=='audio'||Math.abs(+a.duration-611/30)>.05)throw Error('复刻片时长、帧数或音轨异常')
  signal.throwIfAborted()
  save('replay.json',{source:src.id,reference:expected,scene:hash,renderer:'UE5.9 MRQ',size,frames:611,fps:30,cutFrames:[0,160,480,564],renderedFrames:480,originalTailFrames:131,audioDuration:a.duration,output:digest(readFileSync(p('pending.mp4')))})
  for(const [file,ext] of [['visual.blend','blend'],['pending.mp4','mp4']])copyFileSync(p(file),out(id+'.'+ext),constants.COPYFILE_EXCL)
  const result={paths:[id+'.mp4',id+'.blend'],replay:true,note:'十不吊复刻完成 · UE 480 帧，原片提示卡与片尾 131 帧，保留原声。'}
  record({running:false,result,line:'已完成',percent:100})
  return result
 }catch(e){
  const error=signal.aborted?'已停止':e.message.slice(-420)
  record({running:false,error,line:'未发布'})
  throw Error(error)
 }
}
