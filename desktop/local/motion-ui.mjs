import {actors,parts,beats,preset} from './motion-model.mjs'
import './free.mjs'
import {viewport} from './viewport.mjs'
const $=id=>document.getElementById(id),ipc=window.studio.invoke
let frame=80,who='Helper',part='upper_arm.L',scene,edits=[],previous=[],future=[],job=null,checked=null,film=false,playing=false,loop=false,ref=false,draft=null
let watching=0
const button=(el,label,act)=>{const b=document.createElement('button');b.textContent=label;b.onclick=act;el.append(b);return b}
const msg=(line,err=false)=>{$('actStatus').textContent=line;$('actStatus').classList.toggle('bad',err)}
const error=e=>msg(String(e.message||e).replace(/^Error invoking remote method 'studio': Error: /,''),true)
const safe=f=>async(...a)=>{try{await f(...a)}catch(e){error(e)}}
function pause(){playing=false;$('play').textContent='播放'}
function mode(act){
 pause()
 $('freePage').hidden=act!==null;$('freeMode').setAttribute('aria-pressed',act===null)
 if(act!==null)window.dispatchEvent(new Event('leave-film'))
 $('motionPage').hidden=act!==true;document.querySelector('main').hidden=act!==false
 if(act===true&&!loaded){loaded=true;loadMotion()}
 $('motionMode').setAttribute('aria-pressed',act);$('longMode').setAttribute('aria-pressed',act===false)
 draw()
}
$('freeMode').onclick=()=>mode(null)
$('motionMode').onclick=()=>mode(true);$('longMode').onclick=()=>mode(false)
const current=()=>edits.find(e=>e.who===who&&e.part===part&&e.frame===frame)
function draw(){
 scene?.update(frame,draft||edits,who,part,playing,!!job)
 $('dragHint').textContent=$('angle').value==='main'?'成片机位已固定。切换到人物近景，可拖动关节或转动视角。':'点人物选部位，拖动紫点调姿势。拖空白处转动视角，滚轮拉近。'
 $('scrub').value=frame;$('stamp').textContent=(frame/30).toFixed(2)+' 秒 · 第 '+frame+' 帧'
 if(ref&&Math.abs($('source').currentTime-frame/30)>.012)$('source').currentTime=frame/30
 const near=beats.reduce((a,b)=>Math.abs(frame-b[1])<Math.abs(frame-a[1])?b:a)
 Array.from($('beats').children).forEach((b,i)=>b.setAttribute('aria-pressed',near===beats[i]))
}
function jump(f){
 pause();frame=Math.max(0,Math.min(149,f));fields();draw()
}
function pick(k,name,f=frame){who=k;part=name;jump(f)}
function fields(){
 $('part').value=part
 Array.from($('cast').children).forEach(b=>b.setAttribute('aria-pressed',b.dataset.key===who))
 const p=current()
 $('clearPose').disabled=!p
 $('span').value=p?.span||Number($('span').value)
 Array.from($('degrees').children).forEach((el,i)=>{
    el.hidden=!parts[part][i+1];el.firstChild.textContent=parts[part][i+1]||''
    const v=p?.values[i]||0
    el.querySelector('input').value=v;el.querySelector('output').textContent=v+'°'
 })
 $('places').value=String(edits.indexOf(p))
}
function refresh(){
 $('poseForm').disabled=!!job||!scene
 $('reference').disabled=!!job||!scene
 $('review').disabled=!!job||!scene
 $('undo').disabled=!!job||!previous.length;$('redo').disabled=!!job||!future.length
 $('freeMode').disabled=$('longMode').disabled=!!job;$('savedActs').disabled=!!job
 $('review').hidden=!!job;$('actProgress').hidden=$('abortAct').hidden=!job
 $('showProof').hidden=!!job||!checked||!!checked.report.issues.length
 $('locate').hidden=!!job||!checked
 $('cutFilm').hidden=$('film').hidden=!!job||!film
 $('makeFilm').disabled=film||!!job
 $('makeFilm').textContent=film?'这版已导出':'确认画面并导出'
 $('pins').replaceChildren()
 $('places').replaceChildren(new Option(edits.length+' 处调整 · 跳到…','-1'))
 for(const e of edits.slice().sort((a,b)=>a.frame-b.frame)){
   const label=e.frame+' 帧 · '+actors[e.who]+' · '+parts[e.part][0]
   $('places').add(new Option(label,edits.indexOf(e)))
   const pin=button($('pins'),'',()=>pick(e.who,e.part,e.frame));pin.title=label
   pin.setAttribute('aria-label',label);pin.style.left=(e.frame/149*100)+'%'
 }
 fields();draw()
}
function store(){
 $('autosave').textContent='正在保存…'
 ipc('motionSave',edits).then(()=>{$('autosave').textContent='动作草稿已保存在本机';$('autosave').className=''}).catch(e=>{$('autosave').textContent='保存失败，请检查项目文件夹';$('autosave').className='bad';error(e)})
}
function change(list,record=true){
 if(job)return
 if(record){previous.push(edits);if(previous.length>80)previous.shift();future=[]}
 edits=list;draft=null;checked=null;film=false;$('report').replaceChildren();$('savedActs').value=''
 msg('已更新三维预览。请重新检查修改后的动作。');store();refresh()
}
function edit(values){
 if(job||!scene)return
 const p=current(),rest=edits.filter(e=>e!==p)
 if(rest.length>=120){msg('调整已达 120 处，请先清除一处调整。',true);return}
 draft=values.some(v=>v!==0)?[...rest,{frame,who,part,values,span:Number($('span').value)}]:rest
 values.forEach((v,i)=>{
    const el=$('degrees').children[i]
    el.querySelector('input').value=v;el.querySelector('output').textContent=v+'°'
 })
 draw()
}
function commit(){if(draft)change(draft)}
function adjust(x,y){
 if(job)return
 const v=[...(current()?.values||[0,0,0])],lim=t=>Math.max(-22,Math.min(22,Math.round(t)))
 const arm=part.includes('arm');v[arm?1:0]=lim(v[arm?1:0]+y/4)
 if(parts[part].length>2)v[2]=lim(v[2]+x/5)
 edit(v)
}
$('undo').onclick=()=>{if(previous.length&&!job){pause();future.push(edits);change(previous.pop(),false)}}
$('redo').onclick=()=>{if(future.length&&!job){pause();previous.push(edits);change(future.pop(),false)}}
$('recommend').onclick=()=>{pause();change(preset());jump(93)}
$('clearPose').onclick=()=>{pause();change(edits.filter(e=>e!==current()))}
$('places').onchange=()=>{const e=edits[Number($('places').value)];if(e)pick(e.who,e.part,e.frame)}
$('span').onchange=()=>{const e=current();if(e){edit(e.values);commit()}}
$('part').onchange=()=>pick(who,$('part').value)
for(const [k,n] of Object.entries(actors))button($('cast'),n,()=>pick(k,part)).dataset.key=k
for(const [k,[name]] of Object.entries(parts))$('part').add(new Option(name,k))
for(let i=0;i<3;i++){
 const label=document.createElement('label'),slider=document.createElement('input')
 slider.type='range';slider.min=-22;slider.max=22;slider.step=1
 slider.oninput=()=>{pause();edit(Array.from($('degrees').querySelectorAll('input'),el=>Number(el.value)))}
 slider.onchange=commit
 label.append(document.createElement('span'),slider,document.createElement('output'));$('degrees').append(label)
}
for(const [label,f] of beats){
 const b=button($('beats'),label,()=>jump(f)),t=document.createElement('time')
 t.textContent=(f/30).toFixed(2)+'s';b.append(t)
}
$('scrub').oninput=()=>jump(Number($('scrub').value))
$('back').onclick=()=>jump(frame-1);$('next').onclick=()=>jump(frame+1)
$('angle').onchange=$('recenter').onclick=()=>{scene?.camera($('angle').value);draw()}
$('loop').onclick=()=>{loop=!loop;$('loop').setAttribute('aria-pressed',loop);if(loop)jump(72)}
$('play').onclick=()=>{
 if(playing){jump(frame);return}
 if(frame===149||loop&&(frame<72||frame>104))frame=loop?72:0
 playing=true;$('play').textContent='暂停'
 let last=performance.now(),n=frame
 const token=++watching
 function tick(t){
   if(!playing||token!==watching)return
   n+=Math.min(150,t-last)*.03*Number($('rate').value);last=t
   if(loop&&n>=105)n=72+(n-72)%33
   if(n>=150){jump(149);return}
   if(Math.floor(n)!==frame){frame=Math.floor(n);draw();fields()}
   requestAnimationFrame(tick)
 }
 requestAnimationFrame(tick)
}
document.addEventListener('keydown',e=>{
 if($('motionPage').hidden||document.querySelector('dialog[open]')||/INPUT|SELECT|BUTTON/.test(e.target.tagName))return
 if(e.code==='Space'){e.preventDefault();$('play').click()}
 if(e.key==='ArrowLeft'||e.key==='ArrowRight')jump(frame+(e.key==='ArrowLeft'?-1:1))
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();$(e.shiftKey?'redo':'undo').click()}
})
$('reference').onclick=safe(async()=>{
 pause()
 const video=$('source')
 if(!ref){
   const url=await ipc('motionReference')
   if(!url)return
   $('compare').classList.remove('full')
   $('fitReference').textContent='看完整原片'
   video.src=url
   await new Promise((resolve,reject)=>{video.onloadedmetadata=resolve;video.onerror=()=>reject(Error('无法播放参考片，请选本地 MP4'))})
   if(video.duration<4.96)throw Error('参考片需要至少 5 秒')
   $('angle').value='main';$('angle').onchange()
 }else video.removeAttribute('src')
 ref=!ref;$('compare').hidden=!ref;$('reference').textContent=ref?'收起参考片':'对照原片';draw()
})
$('fitReference').onclick=()=>{
 const full=$('compare').classList.toggle('full')
 $('fitReference').textContent=full?'对齐机位':'看完整原片'
}
async function versions(){
 const versions=await ipc('motionList')
 $('savedActs').replaceChildren(new Option('当前草稿',''))
 for(const item of versions)$('savedActs').add(new Option(new Date(Number(item.id.slice(0,13))).toLocaleString('zh-CN')+(item.film?' · 已导出':' · 检查'),item.id))
 $('savedActs').value=checked?.id||''
 return versions
}
function showReport(){
 const r=checked.report
 $('report').replaceChildren()
 for(const issue of r.issues){
   const actor=issue.name.includes('同伴')?'Supervisor':'Helper'
   const body=issue.name.includes('右手')?'upper_arm.R':issue.name.includes('脚')?'lower_leg.R':'chest'
   const active=edits.filter(e=>(issue.name.includes('两人')||e.who===actor)&&Math.abs(issue.first-e.frame)<e.span)
   const key=active.findLast(e=>e.part===body)||active.at(-1)
   button($('report'),issue.name+' · 第 '+issue.frame+' 帧',()=>pick(actor,body,issue.frame))
   if(key)button($('report'),'查看附近调整 · '+parts[key.part][0]+' · '+key.frame+' 帧',()=>pick(key.who,key.part,key.frame))
 }
 msg(r.issues.length?'点击问题定位。修正后再检查。':r.samples+' 个采样位置未发现阻断问题。请看关键画面，确认动作是否自然。',!!r.issues.length)
 refresh()
}
$('savedActs').onchange=safe(async()=>{
 const id=$('savedActs').value
 if(!id){checked=null;film=false;$('report').replaceChildren();msg('当前动作可继续调整。');refresh();return}
 const v=await ipc('motionVersion',id)
 if($('savedActs').value!==id)return
 pause();change(v.edits);checked=v;film=(await versions()).some(a=>a.id===id&&a.film)
 showReport()
})
$('returnAct').onclick=()=>$('reviewSheet').close()
function setWide(wide){
 $('proofs').classList.toggle('wide',wide)
 $('seeWide').textContent=wide?'看人物近景':'看完整机位'
}
$('seeWide').onclick=()=>setWide(!$('proofs').classList.contains('wide'))
const proofs=safe(async()=>{
 if(!checked||checked.report.issues.length)return
 const id=checked.id
 const all=await Promise.all([55,80,85,93,103,142].map(async(n,i)=>{
   const img=new Image();img.src=await ipc('motionMedia',{id,kind:String(n)});await img.decode()
   const b=document.createElement('button');b.textContent=['扶板','失衡','落地','收腿','侧滚','俯身'][i]+' · '+n+' 帧'
   const detail=document.createElement('canvas')
   detail.width=320;detail.height=264
   detail.getContext('2d').drawImage(img,350,136,320,264,0,0,320,264)
   b.prepend(img,detail);b.onclick=()=>{$('reviewSheet').close();jump(n)}
   return b
 }))
 if(checked?.id!==id)return
 setWide(false);$('proofs').replaceChildren(...all);$('reviewSheet').showModal()
})
$('showProof').onclick=proofs
$('locate').onclick=safe(()=>ipc('motionReveal',{id:checked.id,kind:film?'film':'project'}))
$('film').onclick=safe(async()=>{
 pause();$('screen').querySelector('h2').textContent='五秒样片';$('player').src=await ipc('motionMedia',{id:checked.id,kind:'film'})
 $('screen').showModal();await $('player').play()
})
$('closeFilm').onclick=()=>$('screen').close()
$('screen').onclose=()=>$('player').pause()
async function start(mode){
 if(job)return
 pause();commit()
 job=mode;refresh();$('actProgress').value=0;msg('正在准备…')
 try{
   const id=await ipc(mode==='cut'?'motionCut':'motionStart',{edits,id:checked?.id,mode})
   if(!id)return
   let s
   do{
     await new Promise(r=>setTimeout(r,400));s=await ipc('motionStatus')
     if(s.id!==id)throw Error('任务已更换，请从历史版本查看')
     $('actProgress').value=s.percent;msg(s.line,!!s.error)
   }while(s.running)
   if(s.error)return
   if(mode==='cut'){
     $('screen').querySelector('h2').textContent='有声审片 · 含参考片原声及片尾'
     $('player').src=await ipc('motionResult');$('screen').showModal();await $('player').play();return
   }
   checked=await ipc('motionVersion',id);film=mode==='export'
   await versions()
   if(film)$('film').click()
   else{showReport();if(!checked.report.issues.length)await proofs()}
 }finally{job=null;refresh()}
}
$('cutFilm').onclick=safe(()=>start('cut'))
$('review').onclick=safe(()=>start('review'))
$('abortAct').onclick=safe(()=>ipc('motionStop'))
$('makeFilm').onclick=safe(()=>{$('reviewSheet').close();return start('export')})
let loaded=false
const loadMotion=safe(async()=>{
 const init=await ipc('motionInit');edits=init.edits;refresh()
 if(init.warning)error(Error(init.warning))
 $('autosave').textContent=init.warning||'自动保存到本机'
 await versions()
 scene=await viewport($('viewport'),{pick,adjust,commit,pause})
 refresh();$('viewport').dataset.ready='true'
})
