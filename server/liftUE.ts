import {existsSync,mkdirSync,readFileSync,writeFileSync,readdirSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './editorial.ts'
import {spawnSync} from 'node:child_process'
let verifiedUntil=0
export function metalReady(){
  if(process.platform!=='darwin')return false
  if(Date.now()<verifiedUntil)return true
  const check=(args:string[])=>spawnSync('/usr/bin/xcrun',['-sdk','macosx',...args],{timeout:12000,stdio:'ignore'}).status===0
  if(!check(['metal','--version'])||!check(['-f','metallib']))return false
  verifiedUntil=Date.now()+60000
  return true
}
export const editor=()=>process.env.STARLIGHT_UE_EDITOR||'/Volumes/ORICO /UE_5.9/Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor'
type Child=(bin:string,args:string[],signal:AbortSignal,timeout:number)=>Promise<void>
export async function assembleUE(folder:string,root:string,size:number[],source:string,child:Child,signal:AbortSignal,replay=false){
  const [count,fps]=replay?[480,30]:[531,25]
  const dir=join(folder,'UE'),project=join(dir,'Lift.uproject')
  const save=(file:string,value:object)=>writeFileSync(join(dir,file),JSON.stringify(value),{flag:'wx'})
  const manifest=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'))
  if(manifest.source!==source||manifest.fps!==fps||manifest.count!==count||digest(readFileSync(join(folder,'visual.blend')))!==source)throw Error('UE 交接工程已改变')
  mkdirSync(join(dir,'Content'))
  mkdirSync(join(dir,'Config'))
  save('Lift.uproject',{FileVersion:3,DisableEnginePluginsByDefault:true,EngineAssociation:'5.9',Modules:[],Plugins:['PythonScriptPlugin','EditorScriptingUtilities','SequencerScripting','MovieRenderPipeline'].map(Name=>({Name,Enabled:true}))})
  save('resolution.json',{size})
  writeFileSync(join(dir,'Config/DefaultEngine.ini'),'[/Script/EngineSettings.GameMapsSettings]\nEditorStartupMap=/Engine/Maps/Entry\nGameDefaultMap=/Engine/Maps/Entry\n[/Script/Engine.RendererSettings]\nr.DynamicGlobalIlluminationMethod=0\nr.ReflectionMethod=0\nr.DefaultFeature.MotionBlur=False\n',{flag:'wx'})
  const receipt=join(dir,'assembled.json')
  try{
    await child(editor(),[project,'-ExecutePythonScript='+join(root,'lift_unreal.py'),'-unattended','-NoSound','-NoSplash','-NoP4','-NoRestoreOpenAssets','-NoAnalytics','-NoLiveCoding','-nullrhi','-NoAssetRegistryCache'],signal,1800000)
  }finally{
    const log=join(dir,'assembly.log')
    if(!signal.aborted&&!existsSync(receipt)&&existsSync(log))throw Error('UE 装配未完成 '+readFileSync(log,'utf8').slice(-500))
  }
  if(!existsSync(receipt)||JSON.parse(readFileSync(receipt,'utf8')).source!==source||
    !['Workshop.umap','Sequence.uasset','Render.uasset'].every(f=>existsSync(join(dir,'Content/Lift',f))))throw Error('缺少 UE 装配回执、关卡、序列或预设')
}
export async function renderUE(folder:string,ff:string,source:string,profile:string,size:number[],child:Child,signal:AbortSignal,replay=false){
  const [count,fps]=replay?[480,30]:[531,25]
  const dir=join(folder,'UE'),frames=join(dir,'Frames')
  if(existsSync(frames))throw Error('UE 帧目录已存在，拒绝复用')
  await child(editor(),[join(dir,'Lift.uproject'),'/Game/Lift/Workshop','-game','-windowed','-ResX=480','-ResY=700','-ForceRes','-LevelSequence=/Game/Lift/Sequence.Sequence','-MoviePipelineConfig=/Game/Lift/Render.Render','-unattended','-NoSplash','-NoSound','-NoAnalytics'],signal,86400000)
  if(!existsSync(frames)||readdirSync(frames).filter(n=>n.endsWith('.png')).length!==count)throw Error('MRQ 未生成完整的 '+count+' 帧')
  for(let i=0;i<count;i++){
    const file=join(frames,'Lift.'+String(i).padStart(4,'0')+'.png')
    if(!existsSync(file)||statSync(file).size<32)throw Error('MRQ 缺帧 '+i)
    const png=readFileSync(file)
    if(png.readUInt32BE(16)!==size[0]||png.readUInt32BE(20)!==size[1])throw Error('MRQ 分辨率不符')
  }
  const movie=join(folder,'visual.mp4')
  await child(ff,['-v','error','-xerror','-nostdin','-n','-framerate',String(fps),'-start_number','0','-i',join(frames,'Lift.%04d.png'),'-c:v','libx264','-crf','14','-pix_fmt','yuv420p',movie],signal,1800000)
  writeFileSync(join(folder,'visual.audit.json'),JSON.stringify({motionVersion:3,profile,renderedFrames:count,reusedFrames:0,errorCount:0,sceneDigest:source,checked:count,renderer:'UE5.9 MRQ',actors:2,source:'workshop.blend',liveActionFrames:0,videoDigest:digest(readFileSync(movie)),scope:replay?'复刻时间线、MRQ 帧连续性与尺寸检查':'Blender 动作检查、UE 序列文件及 MRQ 帧连续性与尺寸检查'}),{flag:'wx'})
}
