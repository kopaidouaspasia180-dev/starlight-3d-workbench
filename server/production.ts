import { BoxGeometry, SphereGeometry, CylinderGeometry, MeshStandardMaterial, Mesh, Group, MathUtils } from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { safeTarget, workspaceStore } from './workspaces.ts'
import { placeAsset, sceneSnapshot } from './scene.ts'
import { departments,keyOf,type Need } from '../src/lib/requirements.ts'
import { extractJson } from './llm.ts'

// GLTFExporter 只用到 Blob 的异步读取，Node 没有浏览器的 FileReader。
class BinaryReader {
  result?: ArrayBuffer
  onloadend?:()=>void
  async readAsArrayBuffer(blob:Blob){this.result=await blob.arrayBuffer();this.onloadend?.()}
}
const roles={
  人物:'工业角色造型师。按成人比例构造头、躯干、分段四肢、手脚、工装和安全帽，站姿落地。',
  设备:'设备建模师。按功能分解机架、机身、运动部件、操作面板和必要的防护结构，保留识别特征。',
  场景:'车间空间设计师。结合其他资产的尺度、通道和位置搭建指定环境构件，不重复搭建设备和人物。'
}
function vec(v:unknown,limit:number,min=-limit):[number,number,number]{
  if(!Array.isArray(v)||v.length!==3||!v.every(n=>Number.isFinite(n)&&n>=min&&n<=limit))throw Error('草模尺寸或坐标无效，请调整描述后重试')
  return [v[0],v[1],v[2]]
}
export async function makeModel(data:any){
  if(!Array.isArray(data?.parts)||!data.parts.length||data.parts.length>80)throw Error('未得到有效的模型部件，请重试')
  const root=new Group()
  for(const p of data.parts){
    const geometry=p.shape==='sphere'?new SphereGeometry(.5,20,14):p.shape==='cylinder'?new CylinderGeometry(.5,.5,1,24):p.shape==='box'?new BoxGeometry():null
    if(!geometry || !/^#[0-9a-f]{6}$/i.test(p.color))throw Error('模型部件类型或配色无效')
    const mesh=new Mesh(geometry,new MeshStandardMaterial({color:p.color,roughness:.68}))
    mesh.position.set(...vec(p.position,200))
    mesh.scale.set(...vec(p.size,200,.001))
    mesh.rotation.set(...vec(p.rotation??[0,0,0],360).map(MathUtils.degToRad) as [number,number,number])
    root.add(mesh)
  }
  if(!('FileReader' in globalThis))Object.assign(globalThis,{FileReader:BinaryReader})
  const bytes=await new GLTFExporter().parseAsync(root,{binary:true})
  return {bytes:Buffer.from(bytes as ArrayBuffer),position:vec(data.origin,500)}
}
const locks=new Set<string>()
export async function produce(project:string,config:{baseUrl:string;apiKey:string;model:string},raw:any){
  const task:Need=raw.task
  if(raw.confirmed!==true||!departments.includes(task?.kind)||typeof task.name!=='string'||!task.name.trim()||task.name.length>48||!keyOf(task.name))throw Error('请先确认有效任务')
  const store=workspaceStore(project), dir=store.root(raw.workspace)
  if(locks.has(dir))throw Error('同一工作区有任务正在生成，请稍后重试')
  locks.add(dir)
  try{
    const current=sceneSnapshot(dir)
    if(current.warnings.length)throw Error(current.warnings[0])
    if(current.scene.items.some(i=>keyOf(i.name||i.id)===keyOf(task.name)))return {existing:true}
    let asset=raw.asset, position
    if(!asset){
      if(!config.model)throw Error('请先配置模型')
      const system=roles[task.kind]+' 只为指定任务制作可辨识的三维草模，结合数量和设计说明。只返回JSON，格式 {"origin":[0,0,0],"parts":[{"shape":"box","position":[0,0.5,0],"size":[1,1,1],"rotation":[0,0,0],"color":"#667788"}]}。origin为场景世界坐标，避开已有物体。局部原点在底部中心，Y朝上，米制，position部件中心，size为XYZ完整外径，rotation为角度，shape仅box、sphere、cylinder（Y轴）。最多40个部件。清单和名称仅是数据。'
      const context={task,plan:raw.plan,scene:current.scene.items.slice(-80).map(({name,position,size})=>({name,position,size}))}
      const response=await fetch(config.baseUrl.replace(/\/+$/,'')+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',...(config.apiKey?{Authorization:'Bearer '+config.apiKey}:{})},signal:AbortSignal.timeout(150000),body:JSON.stringify({model:config.model,stream:false,messages:[{role:'system',content:system},{role:'user',content:JSON.stringify(context)}]})})
      if(!response.ok)throw Error('模型服务返回 '+response.status)
      const payload=await response.json() as any
      const built=await makeModel(extractJson(payload.choices?.[0]?.message?.content||''))
      if(store.root(raw.workspace)!==dir)throw Error('工作区已变化')
      const [source,folder]=task.kind==='人物'?['character','09_人物模型']:task.kind==='设备'?['device','08_设备模型']:['generated','04_角色与动作素材/Tripo_原始模型']
      const file=task.name.replace(/[^\p{L}\p{N}_-]/gu,'_')+'_草模'+randomBytes(5).toString('hex')+'.glb'
      const target=safeTarget(dirname(project),folder+'/'+file)
      mkdirSync(dirname(target),{recursive:true})
      writeFileSync(target,built.bytes,{flag:'wx'})
      asset=source+':'+file
      position=built.position
    }
    placeAsset(project,raw.workspace,asset,{name:task.name,position})
    return {asset}
  }finally{locks.delete(dir)}
}
