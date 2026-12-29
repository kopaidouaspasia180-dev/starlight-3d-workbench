const {BrowserWindow,app}=require('electron')
const {writeFileSync}=require('node:fs')
const {join}=require('node:path')
const wait=async fn=>{
 for(let i=0;i<120;i++){
  if(await fn())return
  await new Promise(done=>setTimeout(done,200))
 }
 throw Error('timeout: '+fn)
}
module.exports=async function check(w){
 const main=s=>w.webContents.executeJavaScript(s)
 await wait(()=>main("!!document.getElementById('refinement-nav')"))
 await main("document.getElementById('refinement-nav').click()")
 const panel=()=>w.contentView.children.find(c=>c.webContents&&c.webContents!==w.webContents)
 await wait(()=>panel()?.getVisible()&&panel().webContents.getURL().endsWith('/refine-ui/index.html'))
 const view=panel(),child=s=>view.webContents.executeJavaScript(s)
 await wait(()=>child("!!window.studio && !document.getElementById('startBlank').disabled && document.getElementById('state').textContent.includes('就绪')"))
 console.log('READY',view.getBounds())
 await child('startBlank.click();lengthSec.value=2;makeBlank.click()')
 await wait(()=>child('!busyDlg.open&&!addPerson.disabled'))
 await child('addPerson.click()')
 await wait(()=>child('!busyDlg.open&&partsFree.options.length>10'))
 await main("Array.from(document.querySelectorAll('.nav-item')).find(b=>b.innerText.trim()==='资产库').click()")
 await wait(()=>!view.getVisible())
 await main("document.getElementById('refinement-nav').click()")
 await wait(()=>view.getVisible())
 if(panel()!==view||BrowserWindow.getAllWindows().length!==1||!await child('partsFree.options.length>10'))throw Error('panel state lost')
 console.log('RETURN',await child('partsFree.options.length'),'windows',BrowserWindow.getAllWindows().length)
 const dir=app.getPath('documents')
 writeFileSync(join(dir,'精修.png'),(await view.webContents.capturePage()).toPNG())
 await child('encode.click();lastFrame.value=4;makeRange.click()')
 await wait(()=>child('player.videoWidth>0 && player.readyState>=2'))
 console.log('PASS',await child('[fnote.innerText,player.videoWidth,player.duration]'),dir)
}
