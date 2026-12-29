const {WebContentsView,session}=require('electron')
const {join}=require('node:path')
module.exports=function attach(parent,origin){
 let view,loading,rect
 const show=()=>{
  if(!view||parent.isDestroyed())return
  if(!rect){
   view.setVisible(false)
   view.webContents.setAudioMuted(true)
   return
  }
  const [x,y,width,height]=rect
  const {width:w,height:h}=parent.getContentBounds()
  const bounds={x,y,width:Math.max(0,Math.min(width,w-x)),height:Math.max(0,Math.min(height,h-y))}
  view.setBounds(bounds)
  view.webContents.setZoomFactor(Math.min(1,bounds.width/1000,bounds.height/690))
  view.webContents.setAudioMuted(false)
  view.setVisible(true)
 }
 const dispose=()=>{
  if(view&&!view.webContents.isDestroyed())view.webContents.close()
  view=null
 }
 parent.webContents.ipc.on('refinement-layout',async(event,bounds)=>{
  if(event.senderFrame!==parent.webContents.mainFrame||new URL(event.senderFrame.url).origin!==origin)return
  if(bounds!==null&&(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(n=>Number.isInteger(n)&&n>0)))return
  rect=bounds
  if(!rect||view||loading)return show()
  const profile=session.fromPartition('refinement')
  view=new WebContentsView({webPreferences:{session:profile,preload:join(__dirname,'refine','preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}})
  parent.contentView.addChildView(view)
  view.setVisible(false)
  try{
   loading=true
   await require('./refine/main.cjs')(parent,view.webContents,profile)
   show()
  }catch(err){
   console.error('Refinement:',err)
   dispose()
   if(!parent.isDestroyed())parent.webContents.send('refinement-error')
  }finally{loading=false}
 })
 parent.webContents.on('did-start-navigation',(_e,_url,inPlace,main)=>{if(main&&!inPlace){rect=null;show()}})
 parent.once('closed',dispose)
}
