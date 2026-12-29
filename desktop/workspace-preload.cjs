const {ipcRenderer,webFrame}=require('electron')
window.addEventListener('DOMContentLoaded',()=>{
 let current=null, previous=''
 const sync=()=>{
  const slot=document.getElementById('refinement-slot')
  if(slot!==current){
   observer.disconnect()
   current=slot
   if(slot)observer.observe(slot)
  }
  const rect=slot?.getBoundingClientRect()
  const zoom=webFrame.getZoomFactor()
  const bounds=rect?[rect.x,rect.y,rect.width,rect.height].map(x=>Math.round(x*zoom)):null
  const key=JSON.stringify(bounds)
  if(key!==previous){previous=key;ipcRenderer.send('refinement-layout',bounds)}
 }
 const observer=new ResizeObserver(sync)
 new MutationObserver(sync).observe(document.body,{childList:true,subtree:true})
 window.addEventListener('resize',sync)
 ipcRenderer.on('refinement-open',()=>document.getElementById('refinement-nav')?.click())
 ipcRenderer.on('refinement-error',()=>{
  const slot=document.getElementById('refinement-slot')
  if(slot)slot.textContent='精修加载失败，请切换板块后重试。'
 })
 sync()
})
