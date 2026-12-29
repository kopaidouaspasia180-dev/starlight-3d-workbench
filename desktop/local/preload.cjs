const {contextBridge,ipcRenderer,webUtils}=require('electron')
contextBridge.exposeInMainWorld('studio',{
 invoke:(key,data)=>{
   if(key==='filmImport')throw Error('请选择本机文件')
   return ipcRenderer.invoke('studio',key,data)
 },
 importFile:(file,kind,pid)=>ipcRenderer.invoke('studio','filmImport',{file:webUtils.getPathForFile(file),kind,pid})
})
