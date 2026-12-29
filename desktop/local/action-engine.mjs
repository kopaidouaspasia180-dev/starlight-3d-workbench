import {readFileSync,writeFileSync,mkdirSync,existsSync,renameSync,readdirSync,statSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {safeTarget} from '../../server/workspaces.ts'
import {cut} from './case-cut.mjs'
import {clean,preset,sequence} from './motion-model.mjs'

const digest=buf=>createHash('sha256').update(buf).digest('hex')
const sha=file=>digest(readFileSync(file))
const idFormat=/^\d{13}-[a-f0-9]{8}$/
function execute(cmd,args,signal,onLine=()=>{}){
 return new Promise((resolve,reject)=>{
  if(!cmd||!existsSync(cmd))return reject(Error('请在环境检查里选择 Blender 和 FFmpeg'))
  let tail='',pending='',timer
  const p=spawn(cmd,args,{stdio:['ignore','pipe','pipe']})
  const cancel=()=>{p.kill('SIGTERM');timer=setTimeout(()=>p.kill('SIGKILL'),5000)}
  signal.addEventListener('abort',cancel,{once:true})
  if(signal.aborted)cancel()
  p.stdout.on('data',data=>{
   const lines=(pending+data).split('\n');pending=lines.pop()
   for(const line of lines)onLine(line)
   tail=(tail+data).slice(-4000)
  })
  p.stderr.on('data',data=>{tail=(tail+data).slice(-4000)})
  p.on('error',reject)
  p.on('close',code=>{
   signal.removeEventListener('abort',cancel);clearTimeout(timer)
   if(signal.aborted)return reject(Error('已停止，之前的版本仍可使用'))
   if(code)return reject(Error('处理失败，请检查磁盘空间与制作环境。'+tail.trim().slice(-220)))
   resolve(tail)
  })
 })
}
export function actionStudio(dir,root){
 const base=safeTarget(dir,'人物动作');mkdirSync(base,{recursive:true})
 const path=p=>safeTarget(base,p)
 const idPath=(id,p)=>{
   if(!idFormat.test(id))throw Error('找不到动作版本')
   return path(id+'/'+p)
 }
 const draft=path('草稿.json')
 const read=p=>JSON.parse(readFileSync(p,'utf8'))
 const put=(p,data)=>writeFileSync(p,JSON.stringify(data),{flag:'wx'})
 const list=()=>readdirSync(base,{withFileTypes:true}).filter(d=>d.isDirectory()&&idFormat.test(d.name)).map(d=>d.name)
  .filter(id=>existsSync(idPath(id,'checked.json'))).sort().reverse().map(id=>({id,film:existsSync(idPath(id,'成片.json'))}))
 const model=join(root,'action','base.blend')
 const sourceHash=()=>sha(model)
 const frames=[55,80,85,93,103,142]
 const proofHashes=id=>frames.map(n=>sha(idPath(id,'p'+n+'.png')))
 const checkProofs=(id,check)=>{
   if(!check.report.issues.length&&JSON.stringify(check.proofs)!==JSON.stringify(proofHashes(id)))throw Error('关键画面已变化，请重新检查')
 }
 const ticket=edits=>digest(JSON.stringify({edits:clean(edits),version:1}))
 let controller=null,job={running:false}
 const init=()=>{
   let edits=preset(),warning=''
   if(existsSync(draft))try{edits=clean(read(draft))}catch{warning='草稿无法读取，已打开推荐动作。可从历史记录恢复。'}
   return {edits,versions:list(),warning}
 }
 function save(data){
   const edits=clean(data),tmp=path('save-'+randomUUID())
   put(tmp,edits);renameSync(tmp,draft)
 }
 function version(id){
   const check=read(idPath(id,'checked.json'))
   const edits=clean(read(idPath(id,'调整.json')))
   if(check.id!==id||check.ticket!==ticket(edits)||sha(idPath(id,'动作工程.blend'))!==check.hash||check.source!==sourceHash())throw Error('工程或参数已变化，请重新检查')
   checkProofs(id,check)
   if(sha(idPath(id,'动作检查.json'))!==check.reportHash||JSON.stringify(read(idPath(id,'动作检查.json')))!==JSON.stringify(check.report))throw Error('检查记录已变化，请重新检查')
   return {id,edits,report:check.report}
 }
 function asset({id,kind}){
   if(kind==='film'){
     const f=idPath(id,'五秒样片.mp4')
     if(read(idPath(id,'成片.json')).hash!==sha(f))throw Error('视频已变化，请重新导出')
     return f
   }
   if(kind==='project'){version(id);return idPath(id,'动作工程.blend')}
   if(!frames.map(String).includes(kind))throw Error('无效画面')
   const file=idPath(id,'p'+kind+'.png')
   if(sha(file)!==read(idPath(id,'checked.json')).proofs?.[frames.indexOf(Number(kind))])throw Error('关键画面已变化，请重新检查')
   return file
 }
 const status=()=>job
 function start({edits,id,mode,ref}){
   if(controller)throw Error('正在制作，请稍候')
   edits=clean(edits)
   if(mode==='review') {
     id=Date.now()+'-'+randomUUID().slice(0,8)
     mkdirSync(path(id))
   }else if(mode==='export'){
     const prior=version(id)
     if(prior.report.issues.length||ticket(prior.edits)!==ticket(edits))throw Error('动作已修改或仍有问题，请重新检查')
     if(existsSync(idPath(id,'成片.json')))throw Error('这一版已导出')
   }else if(mode==='cut'){
     const v=version(id)
     if(!ref||v.report.issues.length||ticket(v.edits)!==ticket(edits))throw Error('请选已通过检查的动作版本')
     asset({id,kind:'film'})
   }else throw Error('未知制作方式')
   controller=new AbortController()
   const {signal}=controller
   job={id,mode,running:true,percent:1,line:'准备工程…'}
   const file=p=>idPath(id,p)
   const blender=process.env.STARLIGHT_BLENDER_BIN,ff=process.env.STARLIGHT_FFMPEG
   const runBlender=(scene,args,line)=>execute(blender,['-b','--factory-startup','--disable-autoexec','-t','7',scene,'--python-exit-code','1',...args],signal,line)
   const script=(scene,action,cb)=>runBlender(scene,['-P',join(root,'act_bake.py'),'--',path(id),action],cb)
   function update(percent,line){Object.assign(job,{percent,line})}
   async function review(){
     put(file('调整.json'),edits);put(file('curves.json'),sequence(edits))
     update(4,'保存两人的动作和机位…')
     await script(model,'apply')
     const scene=file('动作工程.blend'),hash=sha(scene)
     update(10,'检查手脚、钢板和两人之间的接触…')
     await script(scene,'verify',line=>{
       const m=line.match(/^ACT (\d+) (\d+)/)
       if(m)update(Math.round(10+55*m[1]/m[2]),'检查动作 · '+m[1]+' / '+m[2])
     })
     const report=read(file('动作检查.json'))
     if(!Number.isInteger(report.samples)||report.samples<333||!Array.isArray(report.issues))throw Error('动作检查未完成')
     if(!report.issues.length){
       update(67,'试渲 6 张关键画面…')
       await script(scene,'proof',line=>{
         const m=line.match(/^PROOF (\d+)/);if(m)update(67+5*Number(m[1]),'试渲关键画面 · '+m[1]+' / 6')
       })
       for(const n of frames)if(!statSync(file('p'+n+'.png')).size)throw Error('缺少试渲画面')
     }
     if(signal.aborted||sha(scene)!==hash)throw Error('工程变化或检查中止')
     put(file('checked.json'),{id,ticket:ticket(edits),hash,source:sourceHash(),report,reportHash:sha(file('动作检查.json')),proofs:report.issues.length?[]:proofHashes(id)})
     job.report=report;update(100,report.issues.length?'请先修正标记的动作':'请查看 6 张关键画面')
   }
   async function render(){
     const part='render-'+randomUUID()
     mkdirSync(file(part))
     const frame=join(file(part),'f###')
     update(2,'正在渲染五秒样片…')
     await runBlender(file('动作工程.blend'),['-o',frame,'-s','1','-e','150','-a'],line=>{
       const m=line.match(/Saved: .*f(\d{3})\.png/);if(m)update(Math.floor(92*m[1]/150)+2,'渲染画面 · '+Number(m[1])+' / 150')
     })
     version(id);update(95,'合成并逐帧解码检查…')
     const temp=file(part+'/output.mp4')
     await execute(ff,['-v','error','-xerror','-n','-framerate','30','-start_number','1','-i',file(part+'/f%03d.png'),'-an','-c:v','libx264','-crf','15','-pix_fmt','yuv420p','-movflags','+faststart',temp],signal)
     const meta=JSON.parse(await execute(join(dirname(ff),'ffprobe'),['-v','error','-count_frames','-show_entries','stream=width,height,r_frame_rate,nb_read_frames,duration','-of','json',temp],signal))
     const v=meta.streams[0]
     if(signal.aborted||v.width!==720||v.height!==640||v.r_frame_rate!=='30/1'||Number(v.nb_read_frames)!==150||Number(v.duration)!==5)throw Error('视频帧数或尺寸异常，未发布')
     const dest=file('五秒样片.mp4')
     if(existsSync(dest))throw Error('已存在同名文件，保留原文件，请重新检查另存')
     renameSync(temp,dest);put(file('成片.json'),{hash:sha(dest),...v})
     update(100,'已导出五秒样片 · 150 帧全部解码通过')
   }
   async function full(){
     const dest=await cut({take:asset({id,kind:'film'}),id,dir:path(id),root,ref,ff,update,run:(bin,args)=>execute(bin,args,signal),validate:()=>version(id)})
     job.output=dest;update(100,'有声审片已生成，611 帧通过技术检查。请复核人物动作。')
   }
   const done=(mode==='review'?review():mode==='cut'?full():render()).catch(err=>{job.error=true;job.line=err.message})
     .finally(()=>{controller=null;job.running=false})
   return {id,done}
 }
 return {start,asset,init,version,status,save,stop:()=>controller?.abort(),list}
}
