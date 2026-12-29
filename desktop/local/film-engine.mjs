import {copyFileSync,mkdirSync,existsSync,readFileSync,writeFileSync,renameSync,statSync,readdirSync} from 'node:fs'
import {join,dirname,extname,basename} from 'node:path'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {safeTarget} from '../../server/workspaces.ts'
const run=promisify(execFile),id=()=>randomUUID()
const valid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v)
function requireOk(test,msg='项目数据异常'){if(!test)throw Error(msg)}
const videoExt=['.mp4','.mov','.mkv','.m4v','.avi','.webm']
export function validateFilm(p){
 requireOk(p?.schema===1&&valid(p.id)&&typeof p.title==='string'&&p.title.trim()&&p.title.length<=120)
 requireOk([p.w,p.h].every(n=>Number.isInteger(n)&&n>=2&&n<=1280&&n%2===0))
 requireOk(Number.isInteger(p.frames)&&p.frames>0&&p.frames<=30*60*60)
 requireOk(['solid','video'].includes(p.bg)&&typeof p.video==='boolean'&&(p.bg!=='video'||p.video))
 const color=c=>/^#[a-f0-9]{6}$/i.test(c)
 requireOk(color(p.color)&&Array.isArray(p.items)&&p.items.length<=200)
 if(p.camera)for(const a of [p.camera.eye,p.camera.target])requireOk(Array.isArray(a)&&a.length===3&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<1e6))
 const seen=new Set()
 for(const obj of p.items){
  requireOk(valid(obj.id)&&!seen.has(obj.id)&&typeof obj.name==='string'&&obj.name.length<=120)
  seen.add(obj.id)
  const a=obj.first??0,b=obj.last??p.frames-1
  requireOk(Number.isInteger(a)&&Number.isInteger(b)&&a>=0&&a<=b&&b<p.frames,'对象显示范围无效')
  for(const [key,c] of Object.entries(obj.tints||{}))requireOk(/^\d+$/.test(key)&&(!c||color(c)))
  requireOk(['actor','model','box','ball','cylinder','patch','cutout'].includes(obj.kind)&&(!['model','cutout'].includes(obj.kind)||valid(obj.asset)))
  requireOk(typeof obj.hidden==='boolean'&&(!obj.color||color(obj.color)))
  requireOk(Number.isInteger(obj.clip)&&obj.clip>=-1&&Number.isFinite(obj.speed)&&obj.speed>=0.1&&obj.speed<=5)
  for(const [index,keys] of Object.entries(obj.tracks)){
    requireOk(/^\d{1,6}$/.test(index)&&Array.isArray(keys)&&keys.length<=p.frames)
    let prev=-1
    for(const k of keys){
      requireOk(Number.isInteger(k.f)&&k.f>prev&&k.f<p.frames)
      prev=k.f
      for(const [v,n] of [[k.p,3],[k.q,4],[k.s,3]])requireOk(Array.isArray(v)&&v.length===n&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<1e6))
      requireOk(Math.abs(Math.hypot(...k.q)-1)<.005&&k.s.every(x=>Math.abs(x)>.00001),'尺寸不能为零')
    }
  }
 }
 return p
}
export function filmStudio(dir,root,permit){
 const folder=safeTarget(dir,'自由项目');mkdirSync(folder,{recursive:true})
 const path=(pid,key)=>{requireOk(valid(pid));return safeTarget(folder,pid+(key?'/'+key:''))}
 const load=pid=>{const p=validateFilm(JSON.parse(readFileSync(path(pid,'项目.json'),'utf8')));requireOk(pid===p.id);return p}
 const list=()=>readdirSync(folder).filter(valid).flatMap(pid=>{
   try{const p=load(pid);return [{id:pid,title:p.title,time:statSync(path(pid,'项目.json')).mtimeMs}]}catch{return []}
 }).sort((a,b)=>b.time-a.time)
 function save(p){
  validateFilm(p)
  const tmp=path(p.id,id()+'.tmp'),data=JSON.stringify(p)
  requireOk(data.length<32*1024**2,'项目过大')
  writeFileSync(tmp,data,{flag:'wx'});renameSync(tmp,path(p.id,'项目.json'))
 }
 const media=join(root,'media')
 const native=async(...args)=>JSON.parse((await run(media,args)).stdout)
 const ff=()=>{const bin=process.env.STARLIGHT_FFMPEG;requireOk(bin&&existsSync(bin)&&existsSync(join(dirname(bin),'ffprobe')),'请在环境检查中设置 FFmpeg 和 FFprobe');return bin}
 const probe=async file=>JSON.parse((await run(join(dirname(ff()),'ffprobe'),['-v','error','-select_streams','v:0','-show_entries','stream=width,height,nb_frames,codec_name,r_frame_rate','-of','json',file])).stdout).streams[0]
 let busy=false,job=null
 async function create({file,seconds,ratio}){
  requireOk(!busy&&!job,'正在处理上个项目')
  busy=true
  try{
   const pid=id(),video=!!file
   let sound=false
   let [w,h]=ratio==='portrait'?[720,1280]:ratio==='square'?[960,960]:[1280,720],frames=Math.round(seconds*30)
   mkdirSync(path(pid))
   if(video){
     requireOk(videoExt.includes(extname(file).toLowerCase())&&statSync(file).isFile(),'请选择本地视频')
     const dest=path(pid,'底片.mp4')
     try{
      if(existsSync(media)&&['.mov','.mp4','.m4v'].includes(extname(file).toLowerCase())){
        const meta=await native('normalize',file,dest)
        w=meta.width;h=meta.height;frames=meta.frames;sound=meta.audio
        if(sound)copyFileSync(file,path(pid,'原声素材'+extname(file).toLowerCase()))
      }else{
      await run(ff(),['-nostdin','-v','error','-n','-protocol_whitelist','file','-format_whitelist','mov,matroska,webm,avi','-i',file,'-map','0:v:0','-an','-map_metadata','-1','-vf',"fps=30,scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",'-frames:v','108001','-c:v','libx264','-preset','veryfast','-crf','16','-g','15','-bf','0','-pix_fmt','yuv420p','-movflags','+faststart',dest])
      const info=await probe(dest);w=info.width;h=info.height;frames=Number(info.nb_frames)
      }
     }catch(err){throw Error('无法读取视频，请选可解码的 MP4 或 MOV。其他格式需要 FFmpeg。'+err.message.slice(-120))}
     requireOk(frames<=108000,'视频超过一小时，请先分段')
   }
   const p={schema:1,id:pid,title:video?basename(file,extname(file)).slice(0,100):'新项目 '+(list().length+1),frames,w,h,video,sound,bg:video?'video':'solid',color:'#dee4ea',items:[]}
   save(p);return open(pid)
  }finally{busy=false}
 }
 function open(pid){const p=load(pid);return {p,url:p.video?permit(path(pid,'底片.mp4')):null}}
 function readModel(buf){
   requireOk(buf.length>24&&buf.toString('ascii',0,4)==='glTF'&&buf.readUInt32LE(4)===2&&buf.readUInt32LE(8)===buf.length&&buf.toString('ascii',16,20)==='JSON','需要 GLB 2.0 模型')
   const doc=JSON.parse(buf.toString('utf8',20,20+buf.readUInt32LE(12)))
   requireOk(doc.meshes?.length&&![...(doc.buffers||[]),...(doc.images||[])].some(x=>x.uri),'请使用资源内嵌的 GLB 模型')
   return buf
 }
 function add({pid,file}){
   load(pid);requireOk(extname(file).toLowerCase()==='.glb'&&statSync(file).size<=128*1024**2,'请选 128 MB 以内的 GLB')
   const asset=id(),name=basename(file,'.glb').slice(0,100)
   writeFileSync(path(pid,asset+'.glb'),readModel(readFileSync(file)),{flag:'wx'})
   return {asset,name}
 }
 function model({pid,asset}){
   if(asset==='actor')return readFileSync(join(root,'action','actor.glb'))
   requireOk(valid(asset))
   return readModel(readFileSync(path(pid,asset+'.glb')))
 }
 function start({p,first,last,audio='mute'}){
   const local=existsSync(media)
   const sound=audio==='voice'&&valid(p.voice)?path(p.id,p.voice+'.m4a'):audio==='source'?['.mp4','.mov','.m4v'].map(x=>path(p.id,'原声素材'+x)).find(existsSync):null
   requireOk(audio==='mute'||['source','voice'].includes(audio)&&local&&sound&&existsSync(sound),'项目没有可用的原声素材')
   requireOk(!busy&&!job,'已有任务运行中');save(p)
   requireOk(Number.isInteger(first)&&Number.isInteger(last)&&0<=first&&first<=last&&last<p.frames,'选区无效')
   const key='输出-'+id(),out=path(p.id,key)
   mkdirSync(out);writeFileSync(path(p.id,key+'/项目快照.json'),JSON.stringify(p),{flag:'wx'})
   const tmp=path(p.id,key+'/渲染中.mp4')
   const proc=local?spawn(media,['encode',tmp,String(p.w),String(p.h),String(last-first+1)],{stdio:['pipe','ignore','pipe']}):spawn(ff(),['-nostdin','-n','-v','error','-f','image2pipe','-framerate','30','-vcodec','mjpeg','-i','pipe:0','-an','-c:v','libx264','-preset','veryfast','-crf','15','-movflags','+faststart','-pix_fmt','yuv420p',tmp],{stdio:['pipe','ignore','pipe']})
   const j=job={proc,p,key,tmp,local,sound,audio,first,last,count:0,err:''}
   proc.stderr.on('data',d=>{j.err=(j.err+d).slice(-300)})
   proc.stdin.on('error',e=>{j.err=e.message})
   j.closed=new Promise(ok=>{proc.once('error',()=>ok(-1));proc.once('close',ok)})
 }
 async function frame({n,bytes}){
   const j=job
   requireOk(j&&n===j.first+j.count&&n<=j.last&&bytes instanceof Uint8Array&&bytes.length<12*1024**2&&bytes[0]===255&&bytes[1]===216,'输出帧无效')
   if(j.local){
     const header=Buffer.alloc(4);header.writeUInt32BE(bytes.length)
     bytes=Buffer.concat([header,bytes])
   }
   await new Promise((resolve,reject)=>j.proc.stdin.write(bytes,e=>e?reject(e):resolve()))
   j.count++
 }
 async function finish(){
   const j=job;requireOk(j&&j.count===j.last-j.first+1,'画面数量不足')
   j.proc.stdin.end()
   requireOk(await j.closed===0,'合成失败 '+j.err)
   let result=j.tmp
   if(j.sound){
     result=path(j.p.id,j.key+'/合成中.mp4')
     try{await run(media,['mux',j.tmp,j.sound,String(j.audio==='voice'?0:j.first),result])}
     catch{throw Error('所选区间没有可合成的原声，请检查音频格式或改选无声')}
   }
   const meta=j.local?await native('inspect',result):null
   if(j.sound)requireOk(meta.audio&&Math.abs(meta.audioSeconds-meta.seconds)<=.05,'原声音轨与选区时长不符，请调整区间')
   const v=meta?{...meta,nb_frames:meta.frames,r_frame_rate:'30/1'}:await probe(result)
   requireOk(v.width===j.p.w&&v.height===j.p.h&&Number(v.nb_frames)===j.count&&v.r_frame_rate==='30/1','成片尺寸或帧数异常')
   const to=path(j.p.id,j.key+'/成片.mp4')
   writeFileSync(path(j.p.id,j.key+'/范围.json'),JSON.stringify({first:j.first,last:j.last,frames:j.count,audio:j.audio,encoder:j.local?'AVFoundation':'FFmpeg',media:meta}))
   renameSync(result,to);job=null;return permit(to)
 }
 function abort(){job?.proc.kill();job=null}
 async function detect({pid,first,last}){
    const p=load(pid)
    requireOk(!busy&&!job&&p.video&&Number.isInteger(first)&&Number.isInteger(last)&&first>=0&&last>=first&&last<p.frames&&last-first<=300,'请选择有效视频片段')
    busy=true
    try{
      const r=await run(join(root,'pose'),[path(pid,'底片.mp4'),String(first),String(last)],{timeout:100000,maxBuffer:8*1024**2})
      return JSON.parse(r.stdout)
    }catch{throw Error('本机人体识别不可用，请改用手动调整或换一段清晰画面')}
    finally{busy=false}
 }
 async function select({pid,n,x,y}){
    const p=load(pid)
    requireOk(!busy&&!job&&p.video&&Number.isInteger(n)&&n>=0&&n<p.frames&&[x,y].every(a=>Number.isFinite(a)&&a>=0&&a<=1),'请选择画面中的物体')
    const asset=id()
    busy=true
    try{
      await run(join(root,'foreground'),[path(pid,'底片.mp4'),String(n),String(x),String(y),path(pid,asset+'.png')],{timeout:45000})
      return asset
    }catch{throw Error('这里没有识别出独立前景。请点物体内部，或换一帧再试。')}
    finally{busy=false}
 }
 function layer({pid,asset}){
   requireOk(valid(asset));return readFileSync(path(pid,asset+'.png'))
 }
 function voice({pid,file}){
   load(pid)
   requireOk(!busy&&!job&&extname(file).toLowerCase()==='.m4a'&&statSync(file).isFile(),'请选择本地 M4A 音频')
   const key=id()
   copyFileSync(file,path(pid,key+'.m4a'))
   return key
 }
 return {list,save,open,create,voice,detect,select,layer,add,model,start,frame,finish,abort,busy:()=>busy||!!job,folder:pid=>{load(pid);return path(pid)}}
}
