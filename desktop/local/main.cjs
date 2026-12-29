const {app,BrowserWindow,dialog,Menu,ipcMain,shell,session}=require('electron')
const {join,basename}=require('node:path')
const {readFileSync,writeFileSync,existsSync,mkdirSync,statSync,realpathSync,readdirSync}=require('node:fs')
const {pathToFileURL}=require('node:url')
const {execFileSync}=require('node:child_process')
const embedded=basename(__dirname)==='refine'
if(!embedded)app.setName('星际思维 3D 工作台 · 本地制作')
let win,engine,dir
const diagnostic=process.argv.includes('--check-local-ui')
const data=join(app.getPath('appData'),'Starlight3D-Local')
if(!embedded)app.setPath('userData',data)
const prefs=join(data,'tools.json')
const ui=embedded?join(process.resourcesPath,'runtime','refine-ui'):__dirname
const index=join(ui,'index.html')
const root=embedded?join(process.resourcesPath,'runtime','refine-motion'):join(process.resourcesPath,'motion')
const vars={blender:'STARLIGHT_BLENDER_BIN',ffmpeg:'STARLIGHT_FFMPEG',ue:'STARLIGHT_UE_EDITOR'}
const titles={blender:'Blender',ffmpeg:'FFmpeg',ue:'UE 5.9'}
function tools(){
 const vol=readdirSync('/Volumes').map(n=>join('/Volumes',n))
 const ue=['/Users/Shared/Epic Games',...vol].map(p=>join(p,'UE_5.9/Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor'))
 const paths={blender:'/Applications/Blender.app/Contents/MacOS/Blender',ffmpeg:['/opt/homebrew/bin/ffmpeg','/usr/local/bin/ffmpeg'].find(existsSync),ue:ue.find(existsSync)}
 const custom=existsSync(prefs)?JSON.parse(readFileSync(prefs,'utf8')):{}
 const ok={}
 for(const [k,v] of Object.entries(vars)){
  const path=custom[k]||paths[k]
  if(path)process.env[v]=path
  else delete process.env[v]
  ok[k]=!!path&&existsSync(path)&&(k!=='ffmpeg'||existsSync(join(path,'../ffprobe')))
 }
 return ok
}
async function choose(k){
 if(engine.status()?.running||!Object.hasOwn(vars,k))throw Error('请先停止当前任务')
 const res=await dialog.showOpenDialog(win,{title:'选择 '+titles[k]+(k==='ffmpeg'?' 可执行文件，旁边需有 ffprobe':' 应用'),properties:['openFile','showHiddenFiles']})
 if(res.canceled)return tools()
 const picked=res.filePaths[0]
 const bin=k==='ffmpeg'?picked:join(picked,'Contents/MacOS',k==='ue'?'UnrealEditor':'Blender')
 if(!existsSync(bin)||!statSync(bin).isFile()||(k==='ffmpeg'&&(basename(bin)!=='ffmpeg'||!existsSync(join(bin,'../ffprobe')))))throw Error('没有找到所需可执行文件')
 const previous=existsSync(prefs)?JSON.parse(readFileSync(prefs,'utf8')):{}
 writeFileSync(prefs,JSON.stringify({...previous,[k]:bin}),{mode:0o600})
 return tools()
}
function output(name){
 if(!engine.history().includes(name))throw Error('找不到该版本')
 const folder=realpathSync(join(dir,'镜头制作'))
 const file=join(folder,name)
 if(realpathSync(file)!==file)throw Error('不支持符号链接')
 return file
}
function python(){
 try{return execFileSync('python3',['-c','import sys;print(int(sys.version_info>=(3,9)))'],{encoding:'utf8',timeout:5000}).trim()==='1'}catch{return false}
}
async function boot(parent,contents,profile=session.defaultSession){
 if(embedded)win=parent
 mkdirSync(data,{recursive:true,mode:0o700})
 dir=join(app.getPath('documents'),'星际思维 3D 工作台','本地制作')
 if(!embedded)process.env.PATH='/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
 const {studio,actionStudio,filmStudio,fields,groups,metalReady}=await import('./engine.mjs')
 engine=studio(dir,root)
 const motion=actionStudio(dir,root)
 profile.setPermissionRequestHandler((_w,_p,cb)=>cb(false))
 const allowed=new Set()
 function permit(path){
  const url=pathToFileURL(path).href
  allowed.add(url)
  return url
 }
 for(const file of ['index.html','studio.css','studio.js','motion.js','motion.css','free.css','mark.png','example.png'])permit(join(ui,file))
 profile.webRequest.onBeforeRequest((request,cb)=>cb({cancel:!allowed.has(request.url)&&!request.url.startsWith("blob:file:")&& !request.url.startsWith("blob:null/")}))
 const film=filmStudio(dir,root,permit)
 const handlers={
  filmSelect:film.select,filmLayer:film.layer,filmDetect:film.detect,filmList:film.list,filmSave:film.save,filmOpen:film.open,
  filmBlank:({seconds,ratio})=>film.create({seconds,ratio}),
  filmImport:v=>v.kind==='video'?film.create(v):v.kind==='voice'?film.voice(v):film.add(v),
  filmModel:v=>({bytes:film.model(v),bind:v.asset==='actor'?JSON.parse(readFileSync(join(root,'action/actor.json'),'utf8')):null}),
  filmStart:film.start,filmFrame:film.frame,filmFinish:film.finish,filmAbort:film.abort,
  filmFolder:pid=>shell.openPath(film.folder(pid)),
  motionInit:motion.init,motionSave:motion.save,motionList:motion.list,motionVersion:motion.version,
  motionScene:()=>({mesh:readFileSync(join(root,'action/scene.glb')),take:JSON.parse(readFileSync(join(root,'action/take.json'),'utf8'))}),
  motionStatus:motion.status,motionStop:motion.stop,
  motionCut:async v=>{
    if(engine.status()?.running||film.busy()||motion.status().running)throw Error('请先完成当前制作')
    if(!tools().ffmpeg)throw Error('合成审片需要 FFmpeg')
    const r=await dialog.showOpenDialog(win,{title:'选择《十不吊》原片，使用原声、标题和片尾',properties:['openFile'],filters:[{name:'参考视频',extensions:['mp4']}]})
    if(r.canceled)return null
    return motion.start({...v,mode:'cut',ref:r.filePaths[0]}).id
  },
  motionResult:()=>{
    const file=motion.status().output
    if(!file||motion.status().running)throw Error('尚未完成')
    shell.showItemInFolder(file);return permit(file)
  },
  motionStart:v=>{
   if(!['review','export'].includes(v.mode))throw Error('无效操作')
   if(engine.status()?.running)throw Error('长片正在制作，请等它完成')
   const t=tools()
   if(!t.blender||v.mode==='export'&&!t.ffmpeg)throw Error('请先在环境检查中设置 Blender，导出视频还需要 FFmpeg 和 ffprobe')
   return motion.start(v).id
  },
  motionMedia:v=>permit(motion.asset(v)),
  motionReveal:v=>shell.showItemInFolder(motion.asset(v)),
  motionReference:async()=>{
   const r=await dialog.showOpenDialog(win,{title:'选择本地参考视频',properties:['openFile'],filters:[{name:'视频',extensions:['mp4','mov','m4v']}]})
   if(!r.canceled&&/\.(mp4|mov|m4v)$/i.test(r.filePaths[0]))return permit(realpathSync(r.filePaths[0]))
  },
  init:()=>({tools:tools(),python:python(),options:engine.options(),form:engine.restore(),history:engine.history(),fields,groups,dir}),
  check:()=>{const found=tools();return {tools:found,python:python(),metal:found.ue&&metalReady()}},
  inspect:v=>engine.inspect(v).signature,
  quick:({form,target})=>engine.quick(form,target).id,
  run:({form,signature})=>{if(!form.proofOnly&&!python())throw Error('完整制作需要 Python 3.9 或以上');return engine.start(form,signature).id},
  finish:ticket=>{if(!python())throw Error('后期合成需要 Python 3.9 或以上');return engine.finish(ticket).id},
  save:v=>engine.save(v),status:engine.status,choose,stop:engine.stop,history:engine.history,previous:n=>engine.previous(n),
  preview:n=>permit(output(n)),
  isReplay:n=>{
   output(n)
   const folder=join(realpathSync(join(dir,'镜头制作')),n.split('.')[0])
   return realpathSync(folder)===folder&&existsSync(join(folder,'replay.json'))
  },
  remake:async n=>{
   output(n)
   const r=await dialog.showOpenDialog(win,{title:'选择吊装「十不吊」原片 · 20.37 秒',buttonLabel:'开始复刻',properties:['openFile'],filters:[{name:'原版 MP4',extensions:['mp4']}]})
   if(!r.canceled)return engine.remake(n,r.filePaths[0]).id
  },
  pictures:n=>{
   output(n)
   const film=realpathSync(join(dir,'镜头制作'))
   const list=name=>{
    const folder=join(film,name.split('.')[0])
    if(realpathSync(folder)!==folder)throw Error('无效工程路径')
    return readdirSync(folder,{withFileTypes:true}).filter(f=>f.isFile()&&
      /^(detail-((near|far)(-head|-left|-right)?|device|workshop)|[0-9]{4})[.]png$/.test(f.name))
     .map(f=>f.name).sort().map(file=>({name:file,path:join(folder,file)}))
   }
   const current=list(n),earlier=new Map()
   const missing=new Set(current.map(f=>f.name))
   // One search for the nearest previous version of each camera, even if the
   // user checked a different part between two edits.
   for(const old of engine.history()){
    if(!missing.size)break
    if(old>=n)continue
    try{
     for(const file of list(old)){
      if(!missing.delete(file.name))continue
      earlier.set(file.name,{version:old,url:permit(file.path)})
     }
    }catch{/* older project may have been moved */}
   }
   return current.map(f=>({name:f.name,url:permit(f.path),prior:earlier.get(f.name)}))
  },
  reveal:n=>n?shell.showItemInFolder(output(n)):shell.openPath(dir),
  add:async kind=>{
   const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'三维模型',extensions:['glb']}]})
   if(!r.canceled){
    if(statSync(r.filePaths[0]).size>128*1024**2)throw Error('模型上限 128 MB')
    const file=engine.add(kind,readFileSync(r.filePaths[0]))
    return {file,options:engine.options()}
   }
  }
 }
 const api=embedded?contents.ipc:ipcMain
 api.handle('studio',async(e,key,data)=>{
  if(!win||e.sender!==(embedded?contents:win.webContents)||e.senderFrame!==e.sender.mainFrame||e.senderFrame.url!==pathToFileURL(index).href||!Object.hasOwn(handlers,key))throw Error('无效操作')
  if(['filmImport','filmStart'].includes(key)){
   if(motion.status().running||engine.status()?.running)throw Error('请先等待示例制作完成')
   tools()
  }
  if(film.busy()&&['run','remake','quick','finish','choose','motionStart','motionCut'].includes(key))throw Error('视频处理中')
  if(motion.status().running&&['run','remake','quick','finish','choose'].includes(key))throw Error('动作正在制作，请等待或停止')
  return handlers[key](data)
 })
 if(embedded){
  const guard=e=>{if(film.busy()||motion.status().running||engine.status()?.running){e.preventDefault();dialog.showMessageBox(parent,{message:'精修正在制作，请先停止任务或等待完成。'})}}
  parent.on('close',guard)
  contents.once('destroyed',()=>parent.off('close',guard))
  contents.setWindowOpenHandler(()=>({action:'deny'}))
  contents.on('will-navigate',e=>e.preventDefault())
  await contents.loadFile(index)
  return
 }
 Menu.setApplicationMenu(Menu.buildFromTemplate([{label:app.name,submenu:[{role:'about'},{role:'quit'}]},{role:'editMenu'},{role:'windowMenu'}]))
 win=new BrowserWindow({show:!diagnostic,width:1250,height:900,minWidth:990,minHeight:680,backgroundColor:'#f5f6fa',webPreferences:{preload:join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}})
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 win.webContents.on('will-navigate',e=>e.preventDefault())
 win.on('close',e=>{if(film.busy()||motion.status().running||engine.status()?.running){e.preventDefault();dialog.showMessageBox(win,{message:'正在制作，请先停止任务或等待完成。'})}})
 await win.loadFile(index)
 if(diagnostic){
  // Check the signed application itself, including ASAR, sandbox preload,
  // stylesheet, IPC and any saved preview. Do not start or change a job.
  for(let i=0;i<45;i++){
   await new Promise(resolve=>setTimeout(resolve,400))
   const state=await win.webContents.executeJavaScript(`(()=>{
    const el=id=>document.getElementById(id)
    if(el('proof').disabled||!document.querySelector('header img').naturalWidth||
       getComputedStyle(el('stage')).display!=='grid'||el('tabs').children.length!==4)return ''
    const video=el('stage').querySelector('video'),img=el('stage').querySelector('img')
    if(video?.videoWidth&&video.readyState>=2)return 'video'
    if(img?.naturalWidth)return 'image'
    return el('stage').querySelector('.sample')&&!el('versions').value?'empty':''
   })()`)
   if(state){console.log('LOCAL_UI_OK',state);app.exit(0);return}
  }
  throw Error('界面或媒体自检失败')
 }
}
if(embedded)module.exports=boot
else if(!app.requestSingleInstanceLock())app.quit()
else{
 app.on('second-instance',()=>{win?.show();win?.focus()})
 app.on('window-all-closed',()=>app.quit())
 app.whenReady().then(boot).catch(e=>{
  if(diagnostic){console.error('LOCAL_UI_FAILED',e.code||'CHECK');app.exit(1);return}
  dialog.showErrorBox(app.name,e.message);app.quit()
 })
}
