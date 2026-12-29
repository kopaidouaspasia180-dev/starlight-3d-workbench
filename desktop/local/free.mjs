import {cutout} from './cutout.mjs'
import {retarget} from './retarget.mjs'
import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {TransformControls} from 'three/addons/controls/TransformControls.js'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {pack,insert,apply} from './film-track.mjs'
const $=id=>document.getElementById(id),ipc=(k,v)=>window.studio.invoke('film'+k,v)
const uid=()=>crypto.randomUUID(),copy=x=>structuredClone(x)
let focus=null,capturing=false,p,f=0,chosen=null,index=0,playing=false,running=false,stop=false,renderer,orbit,tool,texture,down,token=0,rev=0
const scene=new T.Scene(),camera=new T.PerspectiveCamera(38,1,.01,2000),ray=new T.Raycaster()
const video=document.createElement('video'),objects=new Map(),undo=[],redo=[],canvasHost=$('surface')
video.muted=true;video.preload='auto';video.playsInline=true
const note=(s,err=false)=>{$('fnote').textContent=s;$('fnote').className=err?'bad':''}
const fail=e=>note(String(e.message||e).replace(/^Error invoking remote method 'studio': Error: /,''),true)
const safe=fn=>async(...a)=>{try{await fn(...a)}catch(e){fail(e)}}
const begin=()=>focus?.[0]??0,end=()=>focus?.[1]??(p.frames-1)
const place=n=>100*(n-begin())/Math.max(1,end()-begin())
function range(bounds=null){
 focus=bounds
 $('seekFrame').min=begin();$('seekFrame').max=end()
 $('firstFrame').value=begin();$('lastFrame').value=end()
 $('focusClip').textContent=focus?'回到全片':'只看这段'
 $('focusClip').setAttribute('aria-pressed',!!focus)
}
$('focusClip').onclick=()=>{
 pause()
 const r=obj()?.report
 if(focus)range()
 else if(r)range([r.first,r.requestEnd??r.last])
 else{
    const a=Math.min(Math.max(0,p.frames-150),Math.max(f-60,0))
    range([a,Math.min(p.frames-1,a+149)])
 }
 seek(f);choose(chosen,index)
 note(focus?'已放大第 '+begin()+' 至 '+end()+' 帧，播放将在这段内循环。':'已回到完整时间轴。')
}
const obj=()=>p?.items.find(o=>o.id===chosen)
const entry=()=>objects.get(chosen)
const node=()=>entry()?.nodes[index]
const pose=()=>obj()?.tracks[index]||[]
function pause(){playing=false;video.pause();$('fp').textContent='播放';token++}
window.addEventListener('leave-film',pause)
function draw(){
 if(!renderer||!p)return
 scene.background=texture&&p.bg==='video'?texture:new T.Color(p.color)
 renderer.render(scene,camera)
}
function resize(){
 if(!p||!renderer)return
 const w=canvasHost.clientWidth,h=canvasHost.clientHeight,k=Math.min(w/p.w,h/p.h)
 Object.assign(renderer.domElement.style,{width:p.w*k+'px',height:p.h*k+'px'})
 draw()
}
function home(){
 orbit.target.set(0,0,0);camera.position.set(0,0,4.8);orbit.update()
}
function init(){
 if(renderer)return
 renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
 const canvas=renderer.domElement;canvasHost.append(canvas)
 const sun=new T.DirectionalLight(0xfff5eb,2.3);sun.position.set(3,6,4)
 scene.add(sun,new T.HemisphereLight(0xffffff,0xaca8bf,1.8))
 tool=new TransformControls(camera,canvas);tool.setSize(.7);scene.add(tool.getHelper())
 orbit=new OrbitControls(camera,canvas);orbit.minDistance=.05;orbit.maxDistance=120
 orbit.addEventListener('change',draw)
 orbit.addEventListener('end',()=>{if(!running&&p)save()})
 tool.addEventListener('change',draw)
 tool.addEventListener('dragging-changed',e=>{orbit.enabled=!e.value})
 tool.addEventListener('mouseDown',()=>{pause();remember();down=null})
 tool.addEventListener('objectChange',()=>{numbers();draw()})
 tool.addEventListener('mouseUp',()=>{if(node())writeKey(false)})
 canvas.addEventListener('pointerdown',e=>{
  if(!capturing)return
  e.stopImmediatePropagation();e.preventDefault()
  const r=canvas.getBoundingClientRect()
  const pos=[(e.clientX-r.left)/r.width,1-(e.clientY-r.top)/r.height]
  const action=capturing;selectCapture(false);down=null
  safe(()=>action==='cut'?selectStill(pos):capture(pos))()
 },true)
 canvas.addEventListener('pointerdown',e=>{if(!running&&!tool.axis&&e.button===0)down=[e.clientX,e.clientY];else down=null})
 canvas.addEventListener('pointerup',e=>{
   if(!down||running||Math.hypot(e.clientX-down[0],e.clientY-down[1])>4)return
   down=null;pause()
   const r=canvas.getBoundingClientRect()
   ray.setFromCamera(new T.Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height),camera)
   const hit=ray.intersectObjects([...objects.values()].filter(v=>v.root.visible).map(v=>v.root),true)[0]
   if(!hit){choose(null);return}
   for(const [id,v] of objects){
    if(!v.nodes.includes(hit.object))continue
    let part=0
    if($('scope').value==='mesh'&&!hit.object.isSkinnedMesh)part=v.nodes.indexOf(hit.object)
    if($('scope').value==='bone'||$('scope').value==='mesh'&&hit.object.isSkinnedMesh){
      let best=Infinity
      v.nodes.forEach((n,i)=>{
        if(!n.isBone)return
        const d=n.getWorldPosition(new T.Vector3()).distanceTo(hit.point)
        if(d<best){part=i;best=d}
      })
    }
    choose(id,part);return
   }
 })
 new ResizeObserver(resize).observe(canvasHost)
 video.onseeked=()=>{if(texture){texture.needsUpdate=true;draw()}}
}
function remember(){
 if(!p)return
 undo.push({p:copy(p),chosen,index});if(undo.length>60)undo.shift()
 redo.length=0
}
function save(){
 if(!p)return
 p.camera={eye:camera.position.toArray(),target:orbit.target.toArray()}
 ipc('Save',p).catch(fail)
 $('un').disabled=!undo.length;$('re').disabled=!redo.length
}
function axisName(n){
 const name=n.userData.name||n.name||n.type
 const [base,side]=name.split('.')
 const cn={hips:'骨盆',chest:'胸部',head:'头部',neck:'颈部',spine:'脊柱',upper_arm:'上臂',lower_arm:'小臂',upper_leg:'大腿',lower_leg:'小腿',foot:'脚',hand:'手',shoulder:'肩'}
 return (side==='L'?'左':side==='R'?'右':'')+(cn[base]||name)
}
async function make(o){
 const root=new T.Group();let clips=[]
 if(o.kind==='cutout'){
   const data=await ipc('Layer',{pid:p.id,asset:o.asset})
   const layer=await cutout(data,p,camera)
   root.position.set(layer.x,layer.y,0)
   root.add(layer.mesh)
 }else if(o.kind==='model'||o.kind==='actor'){
   const {bytes,bind}=await ipc('Model',{pid:p.id,asset:o.asset||'actor'})
   const loader=new GLTFLoader(new T.LoadingManager().setURLModifier(url=>{
     if(!url.startsWith('blob:'))throw Error('请使用没有外部资源的模型')
     return url
   }))
   const gltf=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'')
   const model=gltf.scene;clips=gltf.animations
   if(bind){
     const names={}
     model.traverse(n=>{const k=n.userData.name||n.name;names[k]=n
       if(n.isBone&&bind.pose[k]){
        const [w,x,y,z]=bind.pose[k];n.quaternion.multiply(new T.Quaternion(x,y,z,w))
       }
     })
     const h=names.HelperCap,t=bind.hat
     if(h&&names.head){
      names.head.add(h);h.position.fromArray(t);h.quaternion.set(t[4],t[5],t[6],t[3]);h.scale.fromArray(t,7)
     }
     model.rotation.x=-Math.PI/2
   }
   const wrap=new T.Group();wrap.add(model)
   model.traverse(n=>{if(n.isMesh){n.frustumCulled=false;if(n.isSkinnedMesh)n.boundingSphere=null}})
   const box=new T.Box3().setFromObject(wrap,true),size=box.getSize(new T.Vector3()),c=box.getCenter(new T.Vector3())
   const extent=Math.max(...size.toArray())
   if(!Number.isFinite(extent)||extent<1e-6)throw Error('模型中没有可见几何体')
   const inner=new T.Group();inner.add(wrap);wrap.position.copy(c).multiplyScalar(-1)
   inner.scale.setScalar(1.85/extent);root.add(inner)
 }else{
   const patch=o.kind==='patch'
   const g=patch?new T.CircleGeometry(.46,64):o.kind==='box'?new T.BoxGeometry(.9,.9,.9):o.kind==='ball'?new T.SphereGeometry(.52,48,24):new T.CylinderGeometry(.42,.42,1.1,48)
   const m=patch?new T.MeshBasicMaterial({transparent:true,opacity:.46,side:T.DoubleSide,depthWrite:false}):new T.MeshStandardMaterial({roughness:.6})
   const shape=new T.Mesh(g,m);shape.name=patch?'调色范围':'外形';root.add(shape)
 }
 const nodes=[],colors=[]
 root.traverse(n=>{
  nodes.push(n)
  if(n.isMesh)for(const m of [].concat(n.material))if(m.color)colors.push([n,m,m.color.clone()])
 })
 const mixer=new T.AnimationMixer(root)
 const v={root,nodes,colors,clips,mixer,rest:nodes.map(n=>pack(n,0)),clip:-1}
 objects.set(o.id,v);scene.add(root)
 return v
}
function remove(id){
 const v=objects.get(id);if(!v)return
 v.mixer.stopAllAction();v.mixer.uncacheRoot(v.root);scene.remove(v.root);objects.delete(id)
 v.root.traverse(n=>{if(n.isMesh){n.geometry.dispose();for(const m of [].concat(n.material)){for(const t of Object.values(m))if(t?.isTexture)t.dispose();m.dispose()}}})
}
function sample(){
 for(const o of p.items){
   const v=objects.get(o.id);if(!v)continue
   v.root.visible=!o.hidden&&f>=(o.first??0)&&f<=(o.last??p.frames-1)
   if(v.clip!==o.clip){
     v.mixer.stopAllAction();v.clip=o.clip
     if(v.clips[o.clip])v.mixer.clipAction(v.clips[o.clip]).play()
   }
   for(let i=0;i<v.nodes.length;i++)if(v.clip<0||o.tracks[i])apply(v.nodes[i],[v.rest[i]],0)
   if(v.clip>=0){v.mixer.setTime(f/30*o.speed)}
   for(const [i,keys] of Object.entries(o.tracks))if(v.nodes[i])apply(v.nodes[i],keys,f)
   for(const [n,m,c] of v.colors){
     m.color.copy(c)
     const tint=o.tints?.[v.nodes.indexOf(n)]||o.color
     if(tint)m.color.set(tint)
   }
 }
}
async function seek(n,exact=false){
 f=Math.max(exact?0:begin(),Math.min(exact?p.frames-1:end(),Math.round(n)||0))
 if(texture&&p.bg==='video'&&(video.seeking||Math.abs(video.currentTime-f/30)>.0005)){
   if(exact)await new Promise((ok,no)=>{
     const done=()=>{clearTimeout(timer);ok()}
     const timer=setTimeout(()=>{video.removeEventListener('seeked',done);no(Error('视频定位超时'))},8000)
     video.addEventListener('seeked',done,{once:true});video.currentTime=f/30
   });else video.currentTime=f/30
 }
 if(texture)texture.needsUpdate=true
 sample()
 if(node()&&!running&&!playing){
   if(entry().root.visible&&tool.object!==node())tool.attach(node())
   if(!entry().root.visible&&tool.object)tool.detach()
 }
 draw()
 $('seekFrame').value=f;$('ftime').textContent=(f/30).toFixed(2)+' / '+(p.frames/30).toFixed(2)+' 秒 · '+f+' 帧'
 numbers()
}
function numbers(){
 if(!node())return
 const n=node(),values=[...n.position.toArray(),...n.rotation.toArray().slice(0,3).map(T.MathUtils.radToDeg),...n.scale.toArray()]
 document.querySelectorAll('#axes input').forEach((el,i)=>el.value=+values[i].toFixed(4))
 $('rmKey').disabled=!pose().some(k=>k.f===f)
}
function setMode(m){
 tool?.setMode(m)
 document.querySelectorAll('#giz button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===m))
}
function choose(id,i=0){
 const changed=chosen!==id||index!==i
 chosen=id;index=i;tool.detach()
 $('layers').replaceChildren()
 for(const o of p.items){
   const b=document.createElement('button');b.textContent=(o.hidden?'已隐藏 · ':'')+o.name;b.title=o.name
   b.setAttribute('aria-pressed',o.id===id);b.onclick=()=>{pause();choose(o.id)}
   $('layers').append(b)
 }
 $('cut').disabled=$('capture').disabled=$('durationPose').disabled=!p.video||p.bg!=='video'
 $('props').hidden=!node();$('marks').replaceChildren();$('issues').replaceChildren()
 if(node()){
   const o=obj(),v=entry(),n=node()
   $('appear').value=o.first??0;$('leave').value=o.last??p.frames-1
   $('diagnosis').hidden=!o.report&&o.kind!=='cutout'
   if(o.kind==='cutout')$('diagnosis').textContent='这是单帧前景副本。原视频仍保留原物体。可切换纯色背景查看。'
   if(o.report){
     const r=o.report
     for(const range of r.gaps||[]){
       const b=document.createElement('button');b.title='未跟踪到人物 · '+range.join(' 至 ')+' 帧'
       if(range[1]<begin()||range[0]>end())continue
       b.style.left=place(Math.max(begin(),range[0]))+'%';b.style.width=Math.max(.3,place(Math.min(end(),range[1]))-place(Math.max(begin(),range[0])))+'%'
       b.onclick=()=>{pause();seek(range[0]);note(b.title+'。请重新选人或手动补帧。',true)}
       $('issues').append(b)
     }
     $('diagnosis').textContent='动作草稿 · 第 '+r.first+' 至 '+r.last+' 帧。识别 '+r.detected+'/'+r.requested+' 个采样点，部分关节缺失 '+r.partial+' 处。请核对手脚、方向和遮挡。'
   }
   $('objName').value=o.name;$('hideItem').textContent=o.hidden?'显示':'隐藏'
   $('partsFree').replaceChildren(new Option('整体','0'))
   v.nodes.forEach((n,i)=>{if(n.isBone||n.isMesh&&!n.isSkinnedMesh)$('partsFree').add(new Option((n.isBone?'关节 · ':'零件 · ')+axisName(n),i))})
   $('partsFree').value=i
   $('clipBox').hidden=$('speedBox').hidden=!v.clips.length
   $('clip').replaceChildren(new Option('静止','-1'),...v.clips.map((c,i)=>new Option(c.name||'动作 '+(i+1),i)))
   $('clip').value=o.clip;$('clipSpeed').value=o.speed
   $('objColor').value=o.tints?.[i]||o.color||'#ffffff'
   $('objColor').disabled=$('noColor').disabled=n.isBone
   if(v.root.visible&&!running&&!playing)tool.attach(n)
   if(changed&&n.isBone)setMode('rotate')
   numbers()
   for(const k of pose()){
     if(k.f<begin()||k.f>end())continue
     const b=document.createElement('button');b.style.left=place(k.f)+'%';b.title='第 '+k.f+' 帧'
     b.onclick=()=>{pause();seek(k.f)};$('marks').append(b)
   }
 }
 draw()
}
function writeKey(push=true){
 if(!node())return
 if(push)remember()
 const n=node()
 for(const a of ['x','y','z'])n.scale[a]=Math.max(.001,Math.min(1000,n.scale[a]))
 insert(obj().tracks[index]??=[],pack(n,f))
 save();choose(chosen,index);note('已保存第 '+f+' 帧的调整。拖动时间轴可继续添加姿势。')
}
async function refresh(){
 tool.detach()
 const ids=new Set(p.items.map(o=>o.id))
 for(const id of objects.keys())if(!ids.has(id))remove(id)
 for(const o of p.items)if(!objects.has(o.id))await make(o)
 $('bgColor').value=p.color;$('backdrop').value=p.bg;$('backdrop').options[0].disabled=!p.video
 $('titleEdit').value=p.title
 await seek(f);choose(chosen,index);save()
}
async function history(from,to){
 if(!from.length||running)return
 pause();const prev=from.pop();to.push({p:copy(p),chosen,index})
 p=prev.p;chosen=prev.chosen;index=prev.index;await refresh()
}
async function projects(){
 const list=await ipc('List')
 $('projects').replaceChildren(new Option('打开已有项目',''),...list.map(o=>new Option(o.title,o.id)))
 $('projects').value=p?.id||''
}
function enable(){
 for(const el of document.querySelectorAll('#freePage button,#freePage select,#freePage input'))if(!['blank','importMovie','movieFile','startBlank','startVideo','projects'].includes(el.id))el.disabled=!p
}
async function task(text,fn,cancel=false){
 if(running)return
 if(capturing)selectCapture(false)
 pause();running=true;stop=false;$('doing').textContent=text;$('encProg').removeAttribute('value');$('halt').hidden=!cancel;$('busyDlg').showModal()
 try{await fn()}finally{
  running=false;$('busyDlg').close()
  if(p)choose(chosen,index)
 }
}
$('busyDlg').oncancel=e=>e.preventDefault()
$('halt').onclick=()=>{stop=true}
async function open(res){
 init();selectCapture(false);pause();tool.detach()
 for(const id of objects.keys())remove(id)
 texture?.dispose();texture=null;video.removeAttribute('src')
 p=res.p;f=0;chosen=null;index=0;undo.length=redo.length=0
 if(res.url){
   await new Promise((ok,no)=>{video.onloadeddata=ok;video.onerror=()=>no(Error('无法解码项目视频'));video.src=res.url;video.load()})
   texture=new T.VideoTexture(video);texture.colorSpace=T.SRGBColorSpace
 }
 $('empty').hidden=true
 camera.aspect=p.w/p.h;camera.updateProjectionMatrix()
 renderer.setSize(p.w,p.h,false)
 if(p.camera){camera.position.fromArray(p.camera.eye);orbit.target.fromArray(p.camera.target);orbit.update()}else home()
 $('seekFrame').max=p.frames-1;$('info').textContent=p.w+' × '+p.h+' · '+p.frames+' 帧 · 30 帧/秒'
 range()
 enable();resize();await refresh();await projects()
 note('添加人物或导入模型，点选后拖动彩色轴。选关节可以单独调整姿势。')
}
$('projects').onchange=safe(()=>{const id=$('projects').value;if(id)return task('正在打开项目…',async()=>open(await ipc('Open',id)))})
$('importMovie').onclick=$('startVideo').onclick=()=>$('movieFile').click()
$('movieFile').onchange=safe(async e=>{
 const file=e.target.files[0];e.target.value=''
 if(file)await task('正在读取视频并制作本地预览…',async()=>open(await window.studio.importFile(file,'video')))
})
$('titleEdit').onchange=safe(async e=>{p.title=e.target.value.trim()||p.title;save();await projects()})
$('where').onclick=safe(()=>ipc('Folder',p.id))
$('homeCam').onclick=()=>{home();save()}
$('blank').onclick=$('startBlank').onclick=()=>$('blankDlg').showModal()
$('cancelBlank').onclick=()=>$('blankDlg').close()
$('makeBlank').onclick=safe(async()=>{
 const seconds=Number($('lengthSec').value)
 if(seconds<1||seconds>3600||!Number.isFinite(seconds))return $('lengthSec').reportValidity()
 $('blankDlg').close()
 await task('正在创建…',async()=>open(await ipc('Blank',{ratio:$('aspect').value,seconds})))
})
async function add(o){
 const v=await make(o);remember()
 if(o.kind==='model'&&o.clip===-1&&v.clips.length&&!Object.keys(o.tracks).length)o.clip=0
 p.items.push(o);chosen=o.id;index=0;setMode('translate')
 await refresh()
 note(o.kind==='patch'?'拖动圆形色片到目标位置，缩放调整范围。可逐帧改变位置，原视频保持不变。':'已加入场景。在下方拖动时间轴，记下动作的起点和终点。')
}
const newItem=(kind,name,extra={})=>({id:uid(),kind,name,clip:-1,hidden:false,speed:1,tracks:{},...extra})
$('addPerson').onclick=safe(()=>task('正在载入人物…',()=>add(newItem('actor','人物 '+(p.items.length+1)))))
$('shape').onchange=safe(e=>{
 const kind=e.target.value,name=e.target.selectedOptions[0].textContent;e.target.value=''
 if(kind)return task('正在添加…',()=>add(newItem(kind,name,{color:'#b97540'})))
})
$('patch').onclick=safe(()=>task('正在添加…',()=>add(newItem('patch','调色区域',{color:'#efbd73'}))))
$('loadModel').onclick=()=>$('modelFile').click()
$('modelFile').onchange=safe(async e=>{
 const file=e.target.files[0];e.target.value=''
 if(file)await task('正在读取模型和骨架…',async()=>{
   const a=await window.studio.importFile(file,'model',p.id)
   await add(newItem('model',a.name,{asset:a.asset}))
 })
})
$('copyItem').onclick=safe(()=>task('正在复制…',async()=>{
 const o=copy(obj());o.id=uid();o.name=(o.name+' 副本').slice(0,100);o.hidden=false
 if(!o.tracks[0]?.length)o.tracks[0]=[pack(entry().root,f)]
 for(const k of o.tracks[0])k.p[0]+=.35
 await add(o)
}))
$('removeItem').onclick=safe(async()=>{pause();remember();p.items=p.items.filter(o=>o.id!==chosen);chosen=null;index=0;await refresh()})
$('partsFree').onchange=e=>{pause();choose(chosen,+e.target.value)}
$('scope').onchange=()=>{if(chosen&&$('scope').value==='root')choose(chosen)}
for(const b of document.querySelectorAll('#giz button'))b.onclick=()=>{pause();if(node())tool.attach(node());setMode(b.dataset.mode)}
$('keyframe').onclick=()=>{pause();writeKey()}
$('rmKey').onclick=safe(async()=>{pause();remember();obj().tracks[index]=pose().filter(k=>k.f!==f);await refresh()})
$('un').onclick=safe(()=>history(undo,redo));$('re').onclick=safe(()=>history(redo,undo))
const modify=fn=>safe(async e=>{pause();remember();fn(e.target.value);await refresh()})
$('appear').onchange=modify(v=>obj().first=T.MathUtils.clamp(Math.round(+v),0,obj().last??p.frames-1))
$('leave').onchange=modify(v=>obj().last=T.MathUtils.clamp(Math.round(+v),obj().first??0,p.frames-1))
$('objName').onchange=modify(v=>obj().name=v.trim()||obj().name)
$('clip').onchange=modify(v=>obj().clip=+v)
$('clipSpeed').onchange=modify(v=>obj().speed=T.MathUtils.clamp(+v||1,.1,5))
$('hideItem').onclick=modify(()=>obj().hidden=!obj().hidden)
$('backdrop').onchange=modify(v=>p.bg=v)
$('bgColor').onchange=modify(v=>{p.color=v;p.bg='solid'})
function tint(v){if(!index)obj().color=v;else (obj().tints??={})[index]=v}
$('objColor').onchange=modify(tint);$('noColor').onclick=modify(()=>tint(null))
for(const name of ['','X','Y','Z']){const s=document.createElement('span');s.textContent=name;$('axes').append(s)}
for(const [i,title] of ['位置','角度','尺寸'].entries()){
 const b=document.createElement('span');b.textContent=title;$('axes').append(b)
 for(const axis of 'xyz'){
   const el=document.createElement('input');el.type='number';el.step=i===1?1:.05;el.setAttribute('aria-label',title+axis)
   el.onchange=()=>{
    pause();if(el.value==='')return numbers()
    const v=T.MathUtils.clamp(+el.value,-9999,9999)
    node()[['position','rotation','scale'][i]][axis]=i===1?T.MathUtils.degToRad(v):v
    writeKey()
   }
   $('axes').append(el)
 }
}
$('seekFrame').oninput=e=>{pause();seek(+e.target.value);choose(chosen,index)}
$('fpPrev').onclick=()=>{pause();seek(f-1);choose(chosen,index)}
$('fpNext').onclick=()=>{pause();seek(f+1);choose(chosen,index)}
$('fp').onclick=()=>{
 if(playing){pause();choose(chosen,index);return}
 if(f===end())seek(begin())
 playing=true;$('fp').textContent='暂停';tool.detach()
 const id=++token;let n=f,time=performance.now()
 function tick(now){
   if(!playing||id!==token)return
   n+=(now-time)*.03*Number($('fpspeed').value);time=now
   if(focus&&n>=end()+1)n=begin()
   if(Math.floor(n)!==f)seek(Math.floor(n))
   if(n>=p.frames){pause();choose(chosen,index);return}
   requestAnimationFrame(tick)
 }
 requestAnimationFrame(tick)
}
$('voiceFile').onchange=safe(async e=>{
 const file=e.target.files[0]
 if(!file)return
 e.target.value=''
 p.voice=await window.studio.importFile(file,'voice',p.id)
 p.voiceTitle=file.name
 $('voiceLabel').textContent=file.name
 $('audioMode').options[1].disabled=false
 $('audioMode').value='voice'
 await ipc('Save',p)
})
$('encode').onclick=()=>{pause();$('audioMode').options[0].disabled=!p.sound;$('voiceLabel').textContent=p.voiceTitle||'';$('audioMode').options[1].disabled=!p.voice;$('audioMode').value=p.voice?'voice':p.sound?'source':'mute';$('spec').textContent=$('info').textContent+' · MP4';$('rangeDlg').showModal()}
$('cancelRange').onclick=()=>$('rangeDlg').close()
$('makeRange').onclick=safe(async()=>{
 const first=+$('firstFrame').value,last=+$('lastFrame').value
 $('rangeDlg').close()
 await task('准备导出…',async()=>{
   const saved=f;tool.detach();orbit.enabled=false
   try{
     await ipc('Start',{p,first,last,audio:$('audioMode').value})
     $('encProg').max=last-first+1
     for(let n=first;n<=last;n++){
       if(stop)throw Error('本次已停止，之前的成片保留。')
       await seek(n,true)
       const blob=await new Promise(ok=>renderer.domElement.toBlob(ok,'image/jpeg',.97))
       await ipc('Frame',{n,bytes:new Uint8Array(await blob.arrayBuffer())})
       $('encProg').value=n-first+1;$('doing').textContent='正在导出 '+(n-first+1)+' / '+(last-first+1)+' 帧'
     }
     const url=await ipc('Finish')
     note('已导出 '+(last-first+1)+' 帧'+($('audioMode').value!=='mute'?'有声':'无声')+' MP4。可在项目文件夹中查看视频和项目快照。')
     $('player').src=url;$('screen').querySelector('h2').textContent=p.title;$('screen').showModal()
     await $('player').play().catch(()=>{})
   }catch(e){await ipc('Abort');throw e}
   finally{orbit.enabled=true;await seek(saved)}
 },true)
})
function selectCapture(active){
 capturing=active;orbit.enabled=!active
 tool.enabled=!active;renderer.domElement.style.cursor=active?'crosshair':''
 $('capture').textContent=active===true?'取消选人':'提取人物动作'
 $('cut').textContent=active==='cut'?'取消点选':'点选视频前景'
 $('cut').setAttribute('aria-pressed',active==='cut')
 $('capture').setAttribute('aria-pressed',active===true)
}
$('capture').onclick=()=>{
 pause()
 selectCapture(capturing!==true)
 if(capturing){choose(null);note('点视频里人物的胸口或腰部。将新建可调整的三维人物，识别从当前帧开始。')}
 else note('已取消选人。')
}
$('cut').onclick=()=>{
 pause();selectCapture(capturing==='cut'?false:'cut')
 if(capturing){choose(null);note('点视频里要提取的物体。将生成单帧透明前景，原片不会改变。')}
 else note('已取消点选。')
}
async function selectStill([x,y]){
 await task('正在提取当前帧的前景…',async()=>{
   const asset=await ipc('Select',{pid:p.id,n:f,x,y:1-y})
   home()
   await add(newItem('cutout','前景 · '+f+' 帧',{asset,first:f}))
   note('已添加静态前景。可移动、改色或添加关键帧。原片中仍有原物体。')
 })
}
async function capture(click){
 const first=f,last=Math.min(p.frames-1,f+Number($('durationPose').value)*30-1)
 await task('正在本机识别人物动作…',async()=>{
    const rows=await ipc('Detect',{pid:p.id,first,last})
    const o=newItem('actor','动作人物 '+(p.items.length+1))
    const v=await make(o)
    try{
      const cam=camera.clone();cam.position.set(0,0,4.8)
      Object.assign(o,retarget(v,rows,click,cam))
      o.first=o.report.first;o.last=o.report.last;o.report.requestEnd=last
    }catch(e){remove(o.id);throw e}
    remember();home()
    p.items.push(o);chosen=o.id;index=0;f=o.report.first;range([f,last]);$('lastFrame').value=o.last;setMode('translate');await refresh()
    note('已放大动作区间。橙色表示未跟踪到人物。切换纯色可检查姿势，导出默认截至最后识别帧。')
 })
}
enable();setMode('translate');safe(projects)()
