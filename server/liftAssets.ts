import {existsSync,readdirSync,statSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import {join} from 'node:path'
import {safeTarget} from './workspaces.ts'
import {digest} from './editorial.ts'
import {getTripoCredentials,tripoCall,tripoMultipart,deviceModel} from './device.ts'

export function equipmentList(dir:string){
  return ['models','uploads'].flatMap(sub=>{
    const path=safeTarget(dir,sub)
    if(!existsSync(path))return []
    return readdirSync(path,{withFileTypes:true}).filter(e=>e.isFile()&&!e.name.startsWith('.')&&
      (sub==='models'?/^device-.*\.glb$/i:/\.(glb|png|jpe?g)$/i).test(e.name)).map(e=>sub+'/'+e.name)
  }).sort()
}
export function selectEquipment(dir:string,file:string){
  if(!equipmentList(dir).includes(file))throw Error('请重新选择工作区中的设备')
  const path=safeTarget(dir,file),generate=!/\.glb$/i.test(file)
  if(statSync(path).size>(generate?20:128)*1024**2)throw Error('设备图片上限 20 MB，模型上限 128 MB')
  return {file,generate,hash:digest(readFileSync(path))}
}
export function checkGlb(data:Buffer){
  if(data.length<24||data.toString('ascii',0,4)!=='glTF'||data.readUInt32LE(4)!==2||
     data.readUInt32LE(8)!==data.length||data.toString('ascii',16,20)!=='JSON')throw Error('设备 GLB 格式错误')
  const doc=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)))
  if(!Array.isArray(doc.meshes)||!doc.meshes.length||doc.skins?.length||doc.animations?.length||doc.cameras?.length||
      [...(doc.buffers??[]),...(doc.images??[])].some(x=>x.uri))throw Error('请使用嵌入资源的静态设备 GLB')
}
export async function stageEquipment(dir:string,folder:string,item:ReturnType<typeof selectEquipment>,allow:boolean,signal:AbortSignal,credentials=getTripoCredentials){
  let bytes=readFileSync(safeTarget(dir,item.file))
  if(digest(bytes)!==item.hash)throw Error('设备素材已改变')
  if(item.generate){
    if(!allow)throw Error('生成新设备需单独确认付费，重试请先检查已有任务')
    const png=bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'
    if(!png&&bytes.readUInt16BE(0)!==0xffd8)throw Error('需要 PNG 或 JPEG 设备图')
    const c=await credentials()
    if(!c)throw Error('未配置 Tripo 账号')
    signal.throwIfAborted()
    const {body,contentType}=tripoMultipart(png?'device.png':'device.jpg',bytes,png?'image/png':'image/jpeg')
    const upload=await tripoCall(c,'/files',{raw:body,contentType})
    const input=upload.file_token||upload.token
    if(!input)throw Error('Tripo 上传失败')
    signal.throwIfAborted()
    const task=await tripoCall(c,'/generation/image-to-model',{body:{model:deviceModel,input,texture:true}})
    const id=task.id||task.task_id||task.uuid
    if(!id)throw Error('缺少 Tripo 任务号')
    writeFileSync(join(folder,'tripo.json'),JSON.stringify({id,source:item.hash}),{flag:'wx'})
    let url=''
    for(let i=0;i<180;i++){
      await wait(5000,undefined,{signal})
      const info=await tripoCall(c,'/tasks/'+encodeURIComponent(id))
      if(['failed','cancelled','expired'].includes(info.status))throw Error('Tripo 生成失败')
      if(['success','succeeded','completed'].includes(info.status)){
        const o=info.output
        url=typeof o==='string'?o:o?.model_url||o?.glb||o?.model||o?.file
        break
      }
    }
    if(!url||new URL(url).protocol!=='https:')throw Error('请核对 Tripo 任务记录，未取得模型')
    const res=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(180000)]),redirect:'error'})
    if(!res.ok||!res.body)throw Error('设备下载失败')
    let size=0
    const chunks:Uint8Array[]=[]
    for await(const chunk of res.body as any){
      if((size+=chunk.length)>128*1024**2)throw Error('设备模型过大')
      chunks.push(chunk)
    }
    bytes=Buffer.concat(chunks)
  }
  checkGlb(bytes)
  if(item.generate){
    mkdirSync(safeTarget(dir,'models'),{recursive:true})
    writeFileSync(safeTarget(dir,'models/device-'+digest(bytes).slice(0,16)+'-'+Date.now()+'.glb'),bytes,{flag:'wx'})
  }
  writeFileSync(join(folder,'equipment.glb'),bytes,{flag:'wx'})
  return digest(bytes)
}

export function castList(dir:string){
  return ['models','uploads'].flatMap(sub=>{
    const path=safeTarget(dir,sub)
    if(!existsSync(path))return []
    return readdirSync(path,{withFileTypes:true}).filter(e=>e.isFile()&&!e.name.startsWith('.')&&
      (sub==='models'?/^character-.*\.glb$/i:/\.glb$/i).test(e.name)).map(e=>sub+'/'+e.name)
  }).sort()
}
export function selectCast(dir:string,file:string){
  if(!castList(dir).includes(file))throw Error('请选择工作区的已绑骨 GLB')
  const path=safeTarget(dir,file)
  if(statSync(path).size>128*1024**2)throw Error('人物模型上限 128 MB')
  const data=readFileSync(path)
  if(data.toString('ascii',0,4)!=='glTF'||data.readUInt32LE(4)!==2||data.readUInt32LE(8)!==data.length)throw Error('人物 GLB 格式错误')
  const doc=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)))
  if(doc.skins?.length!==1||doc.skins[0].joints?.length!==59||doc.animations?.length||
    [...(doc.buffers??[]),...(doc.images??[])].some(x=>x.uri))throw Error('需要内嵌资源、无动画的 CharaKit 59 骨骼人物')
  return {file,hash:digest(data)}
}
