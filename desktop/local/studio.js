'use strict'
const $=s=>document.getElementById(s)
const ipc=window.studio.invoke
let config,form,tab=0,timer,running=false,restored=false
const error=e=>{$('state').textContent=e.message.replace(/^Error invoking remote method 'studio': Error: /,'');$('state').className='error'}
window.addEventListener('unhandledrejection',e=>error(e.reason))
const text=t=>{$('state').className='';$('state').textContent=t}
function node(tag,label){const el=document.createElement(tag);if(label!=null)el.textContent=label;return el}
function choice(el,opts,val){
 el.replaceChildren()
 for(const [id,label] of opts)el.add(new Option(label,id))
 el.value=String(val)
 return el
}
function busy(v){
 running=v
 for(const id of ['controls','proof','render','tools','post','recover','remake'])$(id).disabled=v
 $('stop').hidden=!v;$('progress').hidden=!v
 $('restore').disabled=v||!$('versions').value
}
async function persist(){
 clearTimeout(timer)
 await ipc('save',form)
 $('saved').textContent='参数已保存在本机'
}
function changed(){
 clearTimeout(timer)
 $('saved').textContent='保存中…'
 timer=setTimeout(persist,350)
 text('参数已变化，试渲可查看新效果。')
}
function models(){
 $('models').replaceChildren()
 for(const [label,key] of [['近处工人','nearCast'],['远处工人','farCast'],['辅助设备','equipment']]){
  const device=key==='equipment',row=node('label',label)
  const items=device?config.options.devices:config.options.people
  const options=[['',device?'不添加':'内置工人'],...items.map(f=>[f,f.split('/').pop()])]
  if(form[key]&&!items.includes(form[key]))options.push([form[key],'文件缺失 · 请重新选择'])
  const el=choice(node('select'),options,form[key])
  el.onchange=()=>{form[key]=el.value;controls();changed()}
  const add=node('button','导入')
  add.onclick=async e=>{
   e.preventDefault()
   const r=await ipc('add',device?'device':'character')
   if(!r)return
   config.options=r.options;form[key]=r.file;models();controls();changed()
  }
  row.append(el,add);$('models').append(row)
 }
}
const cameras=[
 [['near','上半身'],['near-head','头部'],['near-left','左手'],['near-right','右手']],
 [['far','上半身'],['far-head','头部'],['far-left','左手'],['far-right','右手']],
 [['workshop','车间全景']],[['device','设备特写']]
]
const selected=cameras.map(list=>list[0][0])
$('camera').onchange=()=>{selected[tab]=$('camera').value}
function cameraLabel(key){
 for(const [i,list] of cameras.entries()){
  const shot=list.find(([id])=>id===key)
  if(shot)return (i<2?config.groups[i]+' · ':'')+shot[1]
 }
 return '局部'
}
function controls(){
 choice($('camera'),cameras[tab],selected[tab])
 $('camera').disabled=cameras[tab].length===1
 $('quick').disabled=tab===3&&!form.equipment
 const tabs=$('tabs'),sliders=$('sliders')
 tabs.replaceChildren();sliders.replaceChildren()
 config.groups.forEach((g,i)=>{
  const b=node('button',g)
  b.setAttribute('aria-pressed',String(tab===i))
  b.onclick=()=>{tab=i;controls()}
  tabs.append(b)
 })
 for(const [key,f] of Object.entries(config.fields)){
  if(f.group!==tab)continue
  const row=node('label',f.label),v=form.tuning[key]
  const locked=tab===3&&!form.equipment||!!form.equipment&&({left:1,right:2,rear:3})[key]===form.tuning.bay
  const el=node(f.choices?'select':'input')
  row.append(el)
  const out=node('output')
  if(f.choices){
   choice(el,f.choices.map((s,i)=>[i,s]),v)
   if(locked&&tab===2)el.replaceChildren(new Option('设备占用',''))
  }else{
   el.type='range';el.min=f.min;el.max=f.max;el.value=v
   out.textContent=v+' '+f.unit
   row.append(out)
  }
  el.disabled=locked
  el.oninput=()=>{form.tuning[key]=Number(el.value);out.textContent=el.value+' '+f.unit;changed()}
  sliders.append(row)
 }
 $('hint').textContent=['控制近处工人站立和避让时的姿态。上衣换色只适用于内置或可识别的蓝色工装。','观察远处工人的示警动作与反应时间。','设备所在区域自动留空。钢板和人物的运动通道保持不变。',form.equipment?'选中的设备会替换该区域原有的物料。':'请先导入或选择一个静态设备 GLB。'][tab]
}
function refresh(){
 models();controls()
 $('title').value=form.title;$('size').value=form.draft?'draft':'hd'
 $('renderer').value=form.unreal?'ue':'cycles';$('voice').value=form.voice
}
$('reset').onclick=()=>{
 for(const [k,f] of Object.entries(config.fields))if(f.group===tab)form.tuning[k]=f.initial
 controls();changed()
}
for(const k of ['title','size','renderer','voice'])$(k).oninput=()=>{
 form.title=$('title').value;form.draft=$('size').value==='draft';form.voice=$('voice').value
 form.exchange=form.unreal=$('renderer').value==='ue'
 changed()
}
let viewId=0
async function preview(){
 const id=++viewId
 const name=$('versions').value
 $('remake').hidden=!name.endsWith('.jpg')
 $('post').hidden=true
 const replay=name.endsWith('.mp4')&&await ipc('isReplay',name)
 if(id!==viewId)return
 $('post').hidden=replay||!name.endsWith('.mp4')
 const single=name.endsWith('.png')
 const compare=$('compare')
 compare.hidden=true
 compare.setAttribute('aria-pressed','false')
 $('stage').classList.remove('split')
 if(!name)return
 const video=name.endsWith('.mp4')
 const media=node(video?'video':'img')
 if(video)media.controls=true
 media.src=await ipc('preview',name)
 if(id!==viewId)return
 media.onerror=()=>text('预览读取失败，可定位文件查看。')
 $('stage').replaceChildren(media)
 $('heading').textContent=video?(replay?'十不吊 · 复刻成片':'成片预览'):single?'局部试渲 · 单帧':'试渲预览 · 12 帧'
 $('reveal').hidden=false
 const photos=await ipc('pictures',name)
 if(id!==viewId)return
 const gallery=$('pictures')
 gallery.hidden=single||!photos.length
 gallery.replaceChildren()
 const frames=photos.filter(p=>!p.name.startsWith('detail-'))
 function button(label,action){
  const btn=node('button',label)
  btn.onclick=()=>{action();for(const el of gallery.children)el.classList.toggle('active',el===btn)}
  gallery.append(btn)
  return btn
 }
 function show(p,label){
  const img=node('img')
  img.src=p.url
  img.alt=label
  $('heading').textContent=label+(single?' · 单帧':' · Blender 试渲')
  const prior=p.prior
  compare.hidden=!prior
  const split=!!prior&&compare.getAttribute('aria-pressed')==='true'
  compare.textContent=split?'单图查看':'与上一版对比'
  compare.onclick=()=>{
   compare.setAttribute('aria-pressed',String(!split))
   show(p,label)
  }
  $('stage').classList.toggle('split',split)
  if(!split){$('stage').replaceChildren(img);return}
  function panel(url,title){
   const box=node('figure'),photo=node('img')
   photo.src=url;photo.alt=title+' · '+label
   box.append(photo,node('figcaption',title))
   return box
  }
  $('stage').replaceChildren(panel(prior.url,'上一版 · '+prior.version.slice(14,18)),panel(p.url,'当前版 · '+name.slice(14,18)))
 }
 if(single){
  const p=photos.find(p=>p.name.startsWith('detail-'))
  if(p)show({...p,url:media.src},cameraLabel(p.name.slice(7,-4)))
  else media.alt='局部试渲'
  return
 }
 button(video?'全片':'总览',()=>{
  compare.hidden=true
  $('stage').classList.remove('split')
  $('stage').replaceChildren(media)
  $('heading').textContent=video?(replay?'十不吊 · 复刻成片':'成片预览'):single?'局部试渲 · 单帧':'试渲预览 · 12 帧'
 }).className='active'
 for(const [key,label] of [['near','近处工人'],['far','远处工人'],['device','设备']]){
  const p=photos.find(p=>p.name==='detail-'+key+'.png')
  if(p)button(label,()=>show(p,label))
 }
 frames.forEach((p,i)=>button(String(i+1),()=>show(p,'第 '+parseInt(p.name)+' 帧')))
 if(!video)media.onclick=e=>{
  const scale=Math.min(media.width/media.naturalWidth,media.height/media.naturalHeight)
  const x=(e.offsetX-(media.width-media.naturalWidth*scale)/2)/(media.naturalWidth*scale)
  const y=(e.offsetY-(media.height-media.naturalHeight*scale)/2)/(media.naturalHeight*scale)
  if(x>=0&&x<1&&y>=0&&y<1)gallery.children[gallery.children.length-frames.length+Math.floor(y*3)*4+Math.floor(x*4)]?.click()
 }
}
async function history(){
 const files=await ipc('history')
 choice($('versions'),files.length?files.map(f=>[f,new Date(Number(f.split('-')[0])).toLocaleString('zh-CN')+'　'+(f.endsWith('mp4')?'全片':f.endsWith('png')?'局部':'试渲')+' · '+f.slice(14,18)]):[['','暂无历史版本']],files[0]||'')
 $('restore').disabled=running||!files.length
 await preview()
}
$('restore').onclick=async()=>{
 const version=$('versions').value
 const prior=await ipc('previous',version)
 if(running||version!==$('versions').value)return
 const i=cameras.findIndex(list=>list.some(([key])=>key===prior.camera))
 if(i>=0){tab=i;selected[i]=prior.camera}
 form=prior
 refresh();changed()
}
$('versions').onchange=preview
$('reveal').onclick=()=>ipc('reveal',$('versions').value)
$('folder').onclick=()=>ipc('reveal')
function checkTools(){
 $('checks').replaceChildren()
 for(const [k,title] of Object.entries({blender:'Blender',ffmpeg:'FFmpeg / FFprobe',ue:'Unreal Editor 5.9',metal:'Metal 编译器（UE 全片）',python:'Python 3.9+'})){
  const ok=['python','metal'].includes(k)?config[k]:config.tools[k]
  const line=node('div',title+'　'+(ok?'已检测':'未检测'));line.className='line'
  if(!['python','metal'].includes(k)){
   const btn=node('button','选择路径')
   btn.onclick=async()=>{try{await ipc('choose',k);Object.assign(config,await ipc('check'));checkTools()}catch(e){alert(e.message)}}
   line.append(btn)
  }
  $('checks').append(line)
 }
 $('path').textContent='工程目录　'+config.dir
}
$('tools').onclick=async()=>{Object.assign(config,await ipc('check'));checkTools();$('setup').showModal()}
$('close').onclick=()=>$('setup').close()
async function poll(){
 const job=await ipc('status')
 if(job?.running){
  busy(true);$('progress').value=job.percent;text(job.line)
  setTimeout(()=>poll().catch(error),1400);return
 }
 busy(false)
 $('recover').hidden=!job?.recovery
 if(job?.recovery){
  $('recover').onclick=()=>finish({recover:job.recovery.id})
  const reason=job.error.startsWith('工作台已重启')?'检测到上次渲染记录。':job.error+'。'
  text(reason+'继续后期将核验原画面，按原参数另存新版本。')
 }
 else if(job?.error)error(new Error(job.error))
 else if(job?.result)text(job.result.note)
 else text('本地制作就绪。无需登录或配置模型。')
 if(job?.result||!restored)await history()
 restored=true
}
async function finish(ticket){
 if(running)return
 busy(true)
 try{
  await ipc('finish',ticket)
  text('正在核验原工程与渲染记录…')
  await poll()
 }catch(e){busy(false);error(e)}
}
$('remake').onclick=()=>$('replayDialog').showModal()
$('cancelReplay').onclick=()=>$('replayDialog').close()
$('pickReplay').onclick=async()=>{
 $('replayDialog').close()
 if(running)return
 busy(true)
 try{
  const id=await ipc('remake',$('versions').value)
  if(!id){busy(false);return}
  await poll()
 }catch(e){busy(false);error(e)}
}
$('post').onclick=async()=>{
 const name=$('versions').value
 const r=await ipc('previous',name)
 if(running||name!==$('versions').value)return
 $('postTitle').value=r.title
 $('postVoice').value=r.voice
 $('postVersion').textContent=$('versions').selectedOptions[0].textContent
 $('runPost').onclick=()=>{
  $('postDialog').close()
  finish({name,title:$('postTitle').value,voice:$('postVoice').value})
 }
 $('postDialog').showModal()
}
$('cancelPost').onclick=()=>$('postDialog').close()
async function run(proofOnly){
 if(running)return
 busy(true)
 try{
  form.proofOnly=proofOnly
  const ticket={...form,unreal:!proofOnly&&form.unreal,exchange:!proofOnly&&form.unreal}
  await persist()
  const signature=await ipc('inspect',ticket)
  await ipc('run',{form:ticket,signature})
  text('正在创建新版本…')
  await poll()
 }catch(e){busy(false);error(e)}
}
$('quick').onclick=async()=>{
 if(running)return
 const target=$('camera').value
 busy(true)
 try{
  await persist()
  await ipc('quick',{form,target})
  text('正在试渲 · '+cameraLabel(target))
  await poll()
 }catch(e){busy(false);error(e)}
}
$('proof').onclick=()=>run(true)
$('render').onclick=()=>run(false)
$('stop').onclick=async()=>{await ipc('stop');text('正在停止…')}
async function init(){
 config=await ipc('init');form=config.form
 refresh();await poll()
 // Only professional tools require Blender and FFmpeg.
}
init().catch(error)
