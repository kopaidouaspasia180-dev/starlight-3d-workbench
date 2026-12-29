// One private MCP connection per film. Blender owns the scene, never the user's open editor.
import {isDeepStrictEqual} from 'node:util'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {join} from 'node:path'
import {appendFileSync,readFileSync} from 'node:fs'
import {digest} from './editorial.ts'
import {proofFrames} from './liftDirector.ts'

export const detailFrames=new Map([
  ['near',36],['near-head',36],['near-left',36],['near-right',36],
  ['far',112],['far-head',112],['far-left',112],['far-right',112],
  ['workshop',36],['device',36]
])

export function openSet(blender:string,root:string,folder:string,signal:AbortSignal){
  signal.throwIfAborted()
  const args=['-b','--factory-startup','--disable-autoexec',join(root,'library/workshop.blend'),
    '--python-exit-code','1','-P',join(root,'lift_mcp.py'),'--',join(folder,'visual'),'--mcp']
  const worker=spawn(blender,args,{stdio:['pipe','pipe','pipe']})
  const lines=createInterface({input:worker.stdout})
  let tail='',id=0,dead='',pending:((error:string,value?:any)=>void)|undefined
  const fail=(reason:string)=>{dead=reason;pending?.(reason)}
  worker.stderr.on('data',chunk=>{tail=(tail+chunk.toString()).slice(-480)})
  worker.on('close',()=>fail('Blender MCP 进程已退出 '+tail))
  worker.on('error',e=>fail(e.message))
  worker.stdin.on('error',e=>fail(e.message))
  function close(){
    signal.removeEventListener('abort',close)
    fail('Blender MCP 已停止')
    worker.stdin.end()
    if(worker.exitCode===null)worker.kill('SIGTERM')
  }
  signal.addEventListener('abort',close,{once:true})
  lines.on('line',line=>{
    if(!line.startsWith('{'))return // Blender launch banner
    try{
      const msg=JSON.parse(line)
      if(msg.jsonrpc==='2.0'&&msg.id===id)pending?.(msg.error?.message||'',msg.result)
    }catch{fail('Blender MCP 回执损坏')}
  })
  function rpc(method:string,params:object={}){
    return new Promise<any>((resolve,reject)=>{
      if(dead||pending)return reject(Error(dead||'Blender MCP 正在执行另一操作'))
      const timer=setTimeout(()=>{fail('Blender MCP 超时');close()},method==='tools/call'?1800000:60000)
      pending=(error,value)=>{
        clearTimeout(timer);pending=undefined
        if(error)reject(Error(error))
        else resolve(value)
      }
      worker.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n')
    })
  }
  const log=(event:object)=>appendFileSync(join(folder,'scene-mcp.jsonl'),JSON.stringify({at:new Date(),...event})+'\n')
  async function call(name:string,args:object={}){
    try{
      const res=await rpc('tools/call',{name,arguments:args})
      if(res?.isError||!res?.content?.[0]?.text)throw Error('缺少 '+name+' 回执')
      const value=JSON.parse(res.content[0].text)
      log({name,args,result:value})
      return value
    }catch(e){log({name,error:String(e)});throw e}
  }
  return {close, async survey(){
    const protocolVersion='2024-11-05'
    const result=await rpc('initialize',{protocolVersion,capabilities:{},clientInfo:{name:'Starlight3D',version:'1.6.0-beta.1'}})
    if(result?.protocolVersion!==protocolVersion||!result.capabilities?.tools)throw Error('Blender MCP 初始化失败')
    worker.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n')
    const tools=(await rpc('tools/list')).tools
    const tool=tools.find((t:any)=>t.name==='build_workshop')
    if(!tool?.inputSchema||!tools.some((t:any)=>t.name==='render_proof'))throw Error('未连接 Blender 搭景工具')
    const info=await call('get_scene_info')
    if(info.actors?.length!==2)throw Error('Blender 场景缺少所需角色')
    return {info,tool}
  },async detail(design:object,target:string){
    if(!detailFrames.has(target))throw Error('未知的局部机位')
    const receipt=await call('render_detail',{design,target})
    const image=readFileSync(join(folder,'detail-'+target+'.png'))
    if(receipt?.target!==target||receipt.checked!==1||receipt.frame!==detailFrames.get(target)||
       image.length<33||image.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||
       image.readUInt32BE(16)!==720||image.readUInt32BE(20)!==720||receipt.sha256!==digest(image))
      throw Error('局部试渲画面与回执不一致')
    return {receipt,image}
  },async build(args:object,attempt:number){
    const scene=await call('build_workshop',args)
    if(!isDeepStrictEqual(scene?.motion,(args as any).motion)||!isDeepStrictEqual(scene?.layout,(args as any).layout))throw Error('回执中的动作或布局与导演指令不符')
    if(scene?.revision!==attempt||scene.blend!=='scene-'+attempt+'.blend'||scene.checked!==531||
       scene.lights?.length!==3||scene.sha256!==digest(readFileSync(join(folder,scene.blend))))throw Error('Blender 搭景回执不完整')
    return scene
  },async proof(attempt:number){
    const result=await call('render_proof')
    if(result.revision!==attempt||JSON.stringify(result.frames)!==JSON.stringify(proofFrames))throw Error('试渲版本或帧号不一致')
  }}
}
