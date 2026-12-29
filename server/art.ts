import {sharePending} from './sharedWork.ts'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync,readFileSync,mkdirSync,writeFileSync,statSync} from 'node:fs'
import {dirname} from 'node:path'
import {safeTarget} from './workspaces.ts'
import {extractJson} from './llm.ts'
import {sceneSnapshot,placeAsset} from './scene.ts'
// @ts-ignore bundled Charakuru module
import {registerImages} from '../opensource/charakuru/scripts/register-images.mjs'
// @ts-ignore bundled Charakuru module
import {requestStore} from '../opensource/charakuru/scripts/requests/store.mjs'
// @ts-ignore bundled Charakuru module
import {dataRoot} from '../opensource/charakuru/scripts/store/paths.mjs'

const run=promisify(execFile)
type Config={baseUrl:string;apiKey:string;model:string}
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0,20)
const bearer=(key:string)=>key?{Authorization:'Bearer '+key}:{}
const frames=sharePending((dir:string,video:string)=>JSON.stringify([dir,video]),extractFrames)
async function extractFrames(dir:string,video:string){
  if(!/^uploads\/[^/\\]+\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(video))throw Error('请先在首页上传对标视频并选择它')
  const file=safeTarget(dir,video)
  const stat=statSync(file)
  const ff=process.env.STARLIGHT_FFMPEG||'ffmpeg'
  const duration=Number((await run(ff.replace(/ffmpeg$/,'ffprobe'),['-v','error','-show_entries','format=duration','-of','csv=p=0',file],{timeout:20000})).stdout)
  if(!(duration>0))throw Error('无法读取对标视频时长')
  const id=hash([video,stat.mtimeMs,stat.size])
  const images:Buffer[]=[]
  for(const t of [.12,.42,.72,.91]){
    const path=safeTarget(dir,'设计图/参考帧/'+id+'-'+t+'.jpg')
    if(!existsSync(path)){
      mkdirSync(dirname(path),{recursive:true})
      await run(ff,['-v','error','-nostdin','-ss',String(duration*t),'-i',file,'-frames:v','1','-vf','scale=1024:-2','-q:v','3','-n',path],{timeout:40000})
    }
    images.push(readFileSync(path))
  }
  return {images,id}
}
const directions:Record<string,string>={front:'正面',left:'左侧面',right:'右侧面',back:'背面',side:'右侧面'}
export const views=['head-front','head-left','head-right','head-back','body-front','body-left','body-right','body-back','full-front','full-side','full-back']

/** 让对话模型看图后写一段文字描述，结果按文件缓存（同一视频/同一张图不重复花额度）。 */
const describe=sharePending((dir:string,cache:string,config:Config,..._rest:[string,Buffer[],string])=>JSON.stringify([dir,cache,config.baseUrl,config.model]),describeOnce)
async function describeOnce(dir:string,cache:string,config:Config,instruction:string,images:Buffer[],mime:string){
  const file=safeTarget(dir,cache)
  if(existsSync(file)){try{const t=readFileSync(file,'utf8').trim();if(t)return t}catch{/* 缓存坏了就重写 */}}
  const content:any[]=[{type:'text',text:instruction},...images.map(b=>({type:'image_url',image_url:{url:'data:'+mime+';base64,'+b.toString('base64')}}))]
  const res=await fetch(config.baseUrl.replace(/\/+$/,'')+'/chat/completions',{method:'POST',headers:{...bearer(config.apiKey),'Content-Type':'application/json'},body:JSON.stringify({model:config.model,stream:false,messages:[{role:'user',content}]}),signal:AbortSignal.timeout(150000)})
  if(!res.ok)throw Error('画面分析服务返回 '+res.status+'，请检查对话模型')
  const text=String((await res.json() as any).choices?.[0]?.message?.content||'').trim().slice(0,1200)
  if(!text)throw Error('画面分析没有返回描述')
  mkdirSync(dirname(file),{recursive:true})
  writeFileSync(file,text,'utf8')
  return text
}

/** 生图统一走 /images/generations（中转站只开放这个接口），兼容 b64_json 与 url 两种返回。 */
async function generate(base:string,key:string,model:string,prompt:string){
  const res=await fetch(base+'/images/generations',{method:'POST',headers:{...bearer(key),'Content-Type':'application/json'},body:JSON.stringify({model,prompt,size:'1024x1024',quality:'high',n:1}),signal:AbortSignal.timeout(300000)})
  if(!res.ok){
    let detail=''
    try{const t=await res.json() as any;detail=t?.error?.message||t?.error||t?.message||''}catch{/* 非 JSON 响应 */}
    throw Error('GPT Image 服务返回 '+res.status+(detail?'：'+String(detail).slice(0,160):'，请检查图像接口、模型和额度'))
  }
  const result=await res.json() as any
  const item=result?.data?.[0]
  let bytes:Buffer
  if(item?.b64_json)bytes=Buffer.from(String(item.b64_json),'base64')
  else if(item?.url){const r=await fetch(item.url,{signal:AbortSignal.timeout(120000)});if(!r.ok)throw Error('生图结果下载失败 '+r.status);bytes=Buffer.from(await r.arrayBuffer())}
  else throw Error('生图服务没有返回图片，请检查接口兼容性')
  if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('生图服务未返回 PNG，请检查接口兼容性')
  return bytes
}

export async function artwork(dir:string,config:Config,raw:any,source?:Buffer,guard?:()=>Promise<void>){
  const {task,video,view='source',character}=raw
  if(raw.confirmed!==true||!['人物','设备'].includes(task?.kind)||typeof task.name!=='string'||task.name.length>48)throw Error('请先确认设计任务')
  const person=task.kind==='人物'
  if(view!=='source'&&(!person||!views.includes(view)&&view!=='register'))throw Error('视图类型无效')
  const {images,id}=source?{images:[source],id:createHash('sha256').update(source).digest('hex').slice(0,20)}:await frames(dir,video)
  const model=process.env.STARLIGHT_IMAGE_MODEL||'gpt-image-2.5'
  const path='设计图/'+task.name.replace(/[^\p{L}\p{N}_-]/gu,'_')+'-'+hash([id,task.kind,task.name,task.detail,model])
  const png=(part:string)=>safeTarget(dir,path+'/'+part+'.png')
  // 用对标视频的 4 帧让对话模型提炼风格基准（按视频缓存，后续同类任务复用这段描述）。
  const styleGuide=source?'以人物工作室定稿为准':await describe(dir,'设计图/参考帧/'+id+'.style.txt',config,
    '下面是对标视频的 4 帧画面。请提炼一段不超过 300 字的「风格与外观基准」，供之后生成单个设备或人物的写实三维设计图时照着写提示词：年代感、工业环境类型、主色调与配色、材质与磨损、光源与色调、镜头质感、设备/工装/防护用品的造型特征。只输出这段描述，不要标题、不要列表，不要提画面里具体有哪些物件。',
    images,'image/jpeg')
  const style='严格沿用对标视频的工业环境风格（' + styleGuide + '）。真实物理尺度、摄影级写实三维工业资产，PBR、细致粗糙度与接缝，柔和棚拍光，白色背景，不要卡通、文字、水印、拼图或场景背景。只画一个主体，完整入画。需求：'+task.name+' '+String(task.detail||'').slice(0,500)
  if(view==='register'){
    if(!/^c_[a-z0-9]{8}$/.test(character))throw Error('缺少人物档案')
    if(guard)await guard()
    else await requestStore(dataRoot()).assertWritable(character)
    const file=(v:string)=>({filename:v+'.png',bytes:new Uint8Array(readFileSync(png(v))),prompt:style})
    if(!existsSync(safeTarget(dir,path+'/'+character+'.registered'))){
      await registerImages(character,{images:views.slice(0,8).map(key=>({...file(key),key})),views:views.slice(8).map(v=>({...file(v),view:v.split('-')[1]}))})
      writeFileSync(safeTarget(dir,path+'/'+character+'.registered'),'ok',{flag:'wx'})
    }
    return {path}
  }
  const target=png(view)
  if(!existsSync(target)){
    const [part,angle]=String(view).split('-')
    // 人物建模要求：标准 T 姿势、无动作无场景；头/身分视图各自只画本部位（不能互相混入）。
    const T_POSE='【姿势硬性要求】人物全身入画、正对镜头直立：双腿并拢站直，双臂向身体两侧水平伸直、与肩同高，手掌向下，手指自然伸直；目视正前方，表情中性。不要弯腰、不要低头、不要伸手操作或拿任何东西、不要与设备互动；纯白背景，无场景无道具，画面里只有这一个人物。'
    const T_POSE_BODY='【姿势硬性要求】身体正对镜头直立：双臂向身体两侧水平伸直、与肩同高，手掌向下，手指自然伸直；双腿并拢站直。不要弯腰、不要伸手拿东西、不要任何设备道具；纯白背景，无场景。'
    const APPEARANCE_ONLY='（只写外观：年龄感、体型比例、脸型与头部、发型、安全帽、服装颜色与款式、口袋/反光条/标志、手套与鞋、材质与磨损；不要写姿势、动作、手的位置、场景或背景）'
    let prompt
    if(person){
      if(view!=='source'){
        // 没有 image-to-image 接口：先把定稿图读成文字外观描述，再按同样描述生成正交分视图。
        const look=await describe(dir,path+'/source.look.txt',config,
          '用不超过 260 字详述这张角色定稿图的外观特征'+APPEARANCE_ONLY+'。只输出描述，不要标题。',
          [source??readFileSync(png('source'))],'image/png')
        if(part==='head'){
          prompt=style+'。角色定稿外观描述（必须与定稿完全一致）：'+look+'。严格正交'+directions[angle]+'。只画头部特写：完整的头和安全帽，头部居中占满画面约九成；颈部以下一律不画（不要肩膀、不要躯干、不要手臂、不要腿）；头部保持中立、目视正前方，表情中性；不要任何动作或道具，纯白背景。保持同一角色的安全帽、发型、脸型、肤色与光照。'
        }else if(part==='body'){
          prompt=style+'。角色定稿外观描述（必须与定稿完全一致）：'+look+'。严格正交'+directions[angle]+'。只画颈部以下的躯干与四肢的无头身体：不得出现头、脸或安全帽（颈部以上留空），穿同一套工装。'+T_POSE_BODY+' 保持同一角色的服装、比例与材质。白色背景，只画这一个无头身体，完整入画，鞋底完整。'
        }else{
          prompt=style+'。角色定稿外观描述（必须与定稿完全一致）：'+look+'。严格正交'+directions[angle]+'。完整人物含头部。'+T_POSE+' 保持同一成年角色、服装、安全帽、比例和材质。白色背景，只画这一个完整人物，完整入画。'
        }
      }else{
        prompt=style+'。角色标准建模定稿：虚构成年工人，符合真实人体比例，按现场穿戴防护装备。'+T_POSE+' 需求里只取身份、服装、装备与外观（其中的动作、站位、场景描述一律不要画）：'+task.name+' '+String(task.detail||'').slice(0,300)
      }
    }else{
      prompt=style+'。仅设备本体，完整三分之四正前视角，清晰展示侧面、支架、护罩与操作面板，无人无遮挡，适合图生三维。'
    }
    const base=(process.env.STARLIGHT_IMAGE_BASE_URL||config.baseUrl).replace(/\/+$/,'')
    const key=process.env.STARLIGHT_IMAGE_API_KEY||(base===config.baseUrl.replace(/\/+$/,'')?config.apiKey:'')
    if(!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(base))throw Error('请检查生图服务地址')
    const bytes=await generate(base,key,model,prompt)
    mkdirSync(dirname(target),{recursive:true})
    writeFileSync(target,bytes,{flag:'wx'})
  }
  return {path:path+'/'+view+'.png',...(view==='source'?{png:readFileSync(target).toString('base64')}:{})}
}

const script=String.raw`
import bpy,sys,json,math
from mathutils import Vector
config,glb,blend=sys.argv[sys.argv.index('--')+1:]
data=json.load(open(config,encoding='utf8'))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.render.engine='CYCLES'
scene.cycles.samples=128
scene.render.resolution_x=3840
scene.render.resolution_y=2160
scene.render.resolution_percentage=100
scene.world=bpy.data.worlds.new('Studio')
scene.world.color=(.25,.29,.34)
for p in data['parts']:
    x,y,z=p['position']; w,h,d=p['size']
    if p.get('shape')=='cylinder':bpy.ops.mesh.primitive_cylinder_add(vertices=64)
    else:bpy.ops.mesh.primitive_cube_add()
    o=bpy.context.object;o.location=(x,-z,y);o.dimensions=(w,d,h)
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    o.rotation_euler.z=math.radians(float(p.get('yaw',0)))
    b=o.modifiers.new('Machined edges','BEVEL');b.width=min(.022,min(w,h,d)*.08);b.segments=4
    o.modifiers.new('Normals','WEIGHTED_NORMAL')
    m=bpy.data.materials.new('Industrial');m.use_nodes=True
    n=m.node_tree.nodes;bs=n.get('Principled BSDF')
    c=p['color'].lstrip('#')
    bs.inputs['Base Color'].default_value=tuple((int(c[i:i+2],16)/255)**2.2 for i in (0,2,4))+(1,)
    bs.inputs['Metallic'].default_value=float(p.get('metalness',.15))
    bs.inputs['Roughness'].default_value=float(p.get('roughness',.55))
    noise=n.new('ShaderNodeTexNoise');noise.inputs['Scale'].default_value=55
    bump=n.new('ShaderNodeBump');bump.inputs['Strength'].default_value=.15;bump.inputs['Distance'].default_value=.003
    m.node_tree.links.new(noise.outputs['Fac'],bump.inputs['Height']);m.node_tree.links.new(bump.outputs['Normal'],bs.inputs['Normal'])
    o.data.materials.append(m)
if not data["preview"]:bpy.ops.export_scene.gltf(filepath=glb,export_format='GLB',export_apply=True)
def xyz(v):return Vector((v[0],-v[2],v[1]))
changes=[]
for f in data['existing']:
    before=set(scene.objects)
    bpy.ops.import_scene.gltf(filepath=f['path'])
    bpy.context.view_layer.update()
    imported=set(scene.objects)-before
    roots=[o for o in imported if o.parent not in imported]
    parent=bpy.data.objects.new(f['id'],None)
    scene.collection.objects.link(parent)
    for o in roots:o.parent=parent
    corners=[o.matrix_world@Vector(c) for o in imported if o.type=='MESH' for c in o.bound_box]
    scale=f['scale'];rot=f['rotation'];pos=f['position']
    if corners and f['grounded']:
        lo,hi=[Vector([op(c[i] for c in corners) for i in range(3)]) for op in [min,max]]
        center=(lo+hi)*.5;center.z=lo.z
        for o in roots:o.location-=center
        p=f.get('placement')
        if p and hi.z-lo.z>.00001:
            scale=[max(.001,min(1000,p['height']/(hi.z-lo.z)))]*3
            rot=[0,p['yaw'],0];pos=p['position']
            changes.append(dict(id=f['id'],position=pos,scale=scale,rotation=rot))
    parent.location=xyz(pos)
    parent.scale=(scale[0],scale[2],scale[1])
    parent.rotation_mode='YZX'
    parent.rotation_euler=tuple(math.radians(a) for a in xyz(rot))
top=max(p['position'][1]+p['size'][1]/2 for p in data['parts'])
for x,y in [(-4,-3),(4,3),(0,0),(-4,3),(4,-3)]:
    bpy.ops.object.light_add(type='AREA',location=(x,y,max(2.5,min(top-.85,8))));l=bpy.context.object.data;l.energy=850;l.size=5
cam=data['camera']
bpy.ops.object.camera_add(location=xyz(cam['position']))
scene.camera=bpy.context.object
scene.camera.rotation_euler=(xyz(cam['target'])-scene.camera.location).to_track_quat('-Z','Y').to_euler()
lens=scene.camera.data
lens.sensor_fit='VERTICAL'
lens.lens=lens.sensor_height/(2*math.tan(math.radians(cam['fov'])/2))
lens.clip_start=.02;lens.clip_end=2000
if data['preview']:
    scene.render.resolution_percentage=20;scene.cycles.samples=4
    scene.render.image_settings.file_format='JPEG'
    scene.render.filepath=config+'.jpg'
    bpy.ops.render.render(write_still=True)
else:
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    with open(config+'.transforms','w') as out:json.dump(changes,out)
`
export async function environment(project:string,dir:string,config:Config,raw:any){
  if(raw.confirmed!==true||raw.task?.kind!=='场景')throw Error('场景任务未确认')
  const blender=process.env.STARLIGHT_BLENDER_BIN||'/Applications/Blender.app/Contents/MacOS/Blender'
  if(!existsSync(blender))throw Error('找不到 Blender')
  const {images}=await frames(dir,raw.video)
  const current=sceneSnapshot(dir)
  const task=raw.task
  const old=current.scene.items.find(i=>i.name===task.name)
  if(old&&(!task.rebuild||!old.id.startsWith('job_')||!old.src?.includes('-环境_')))throw Error('同名物件已存在，请先核对')
  const models=current.scene.items.filter(i=>i.visible&&i.src?.endsWith('.glb')&&i!==old)
  const movable=models.filter(i=>i.grounded&&i.id.startsWith('job_')&&!i.src?.includes('-环境_'))
  const system='你是工业摄影测量和场景美术师。以第一帧为唯一目标机位，其他视频帧只补遮挡。按地面消失线、立柱、高窗、轨道、机器轮廓和接地点反推相机与距离，成年工人约1.72米。16:9，垂直视场角fov单位度。米制，Y向上，+Z向观众，yaw绕Y正转，单位度。已有资产不可重复建模，只有 movable 列表里的id可摆位，每个都给底部中心position、实际高度height、朝向yaw。仅为指定环境生成构件，按视频还原颜色、分缝、窗框、结构梁、地坪、标线、金属细节和磨损，不臆造缺失设备。parts位置为几何中心，size宽高深，最多160件。返回纯 JSON {"camera":{"position":[6,5,10],"target":[0,1,0],"fov":40},"placements":[{"id":"实际ID","position":[0,0,0],"height":2,"yaw":0}],"parts":[{"position":[0,1,0],"size":[1,2,1],"shape":"box","yaw":0,"color":"#778899","metalness":0.3,"roughness":0.45}]}，示例数字不要照抄。'
  const context={task,plan:raw.plan,scene:current.scene.items.filter(i=>i!==old).slice(-80),movable:movable.map(i=>({id:i.id,name:i.name}))}
  const vec=(v:any)=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=300)
  const ask=async(input:any,pics:Buffer[],prior?:any)=>{
    const content=[{type:'text',text:JSON.stringify(input)},...pics.map(b=>({type:'image_url',image_url:{url:'data:image/jpeg;base64,'+b.toString('base64')}}))]
    const res=await fetch(config.baseUrl.replace(/\/+$/,'')+'/chat/completions',{method:'POST',headers:{...bearer(config.apiKey),'Content-Type':'application/json'},body:JSON.stringify({model:config.model,messages:[{role:'system',content:system},{role:'user',content}],stream:false}),signal:AbortSignal.timeout(240000)})
    if(!res.ok)throw Error('场景规划服务返回 '+res.status)
    const rawPlan=extractJson((await res.json() as any).choices[0].message.content) as any
    const {camera,parts,placements=[]}={...prior,...rawPlan}
    if(!vec(camera?.position)||!vec(camera.target)||!(Number.isFinite(camera.fov)&&camera.fov>=10&&camera.fov<=110)||camera.position.every((x:number,i:number)=>Math.abs(x-camera.target[i])<.01))throw Error('机位数据无效')
    if(!Array.isArray(parts)||!parts.length||parts.length>160||parts.some(p=>!/^#[a-f0-9]{6}$/i.test(p.color)||!vec(p.position)||!vec(p.size)||p.size.some((n:number)=>n<=0)||!Number.isFinite(p.yaw??0)||![p.metalness??.15,p.roughness??.55].every(v=>Number.isFinite(v)&&v>=0&&v<=1)))throw Error('场景尺寸或材质数据无效')
    const checked=movable.map(i=>{
      const p=placements.find((v:any)=>v.id===i.id)
      if(!vec(p?.position)||!Number.isFinite(p.yaw)||Math.abs(p.yaw)>3600||!Number.isFinite(p.height)||p.height<=0||p.height>100)throw Error('缺少有效摆位 · '+i.name)
      return p
    })
    return {camera,parts,placements:checked}
  }
  let layout=await ask(context,images)
  const stem='环境_'+randomUUID().slice(0,12)
  const path=safeTarget(dir,'Blender/'+stem)
  mkdirSync(dirname(path),{recursive:true})
  const file=stem+'.glb'
  const out=safeTarget(dirname(project),'04_角色与动作素材/Tripo_原始模型/'+file)
  mkdirSync(dirname(out),{recursive:true})
  const build=async(preview:boolean)=>{
    const existing=models.map(i=>({...i,path:safeTarget(dir,i.src!),placement:layout.placements.find(p=>p.id===i.id)}))
    const json=path+(preview?'.draft':'')+'.json'
    writeFileSync(json,JSON.stringify({...layout,existing,preview}),{flag:'wx'})
    await run(blender,['--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python-expr',script,'--',json,out,path+'.blend'],{timeout:300000,maxBuffer:8e6}).catch(()=>{throw Error('Blender 搭建失败，请检查模型与本机版本')})
  }
  let refined=false
  try{
    await build(true)
    layout=await ask({...context,layout,instruction:'图一是目标，图二是初稿。比较消失点、地面占比、各物件边界和遮挡，修正机位、尺度与位置。无需改动的字段可省略，修改数组请返回完整数组。'},[images[0],readFileSync(path+'.draft.json.jpg')],layout)
    refined=true
  }catch{ /* 预览或复核不可用时保留首轮有效布局 */ }
  await build(false)
  const transforms=JSON.parse(readFileSync(path+'.json.transforms','utf8'))
  if(sceneSnapshot(dir).revision!==current.revision)throw Error('场景已变更，已保留 Blender 工程，请重新核对')
  placeAsset(project,raw.workspace,'generated:'+file,{name:task.name,position:[0,0,0],camera:layout.camera,transforms,replace:old?.id})
  return {asset:'generated:'+file,path:'Blender/'+stem+'.blend',refined}
}
