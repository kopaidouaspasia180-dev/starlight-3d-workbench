// End-to-end smoke run through the same workspace uploader, composer and job dispatcher as the desktop.
import {shot} from '../server/shot.ts'
import {intent,makeOrder} from '../src/lib/filmIntent.ts'
import {saveUpload} from '../server/workspaces.ts'
import {join,basename,resolve} from 'node:path'
import {mkdirSync,createReadStream,statSync,existsSync} from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
const [input,out,request='用这条出一个视频试一试']=process.argv.slice(2)
const dir=resolve(out)
const ref=createReadStream(input);ref.headers={'content-length':statSync(input).size}
if(!existsSync(dir))mkdirSync(dir,{recursive:true})
const receipt=await saveUpload(ref,dir,basename(input))
const attached=[{file:{name:receipt.name},uploadedPath:receipt.path}]
if(intent(request,attached)!=='review')throw Error('没有进入制作单')
const order={...makeOrder(request,attached),localTemplate:true}
const call=(op,params={})=>shot(dir,process.cwd(),{},{op,...params})
const expected=await call('preflight',order)
if(expected.mode!=='lift'||expected.online)throw Error('未匹配本机三维案例')
console.log(expected.status,expected.seconds)
const ticket=await call('autofilm',{...order,expected,confirmed:true,linked:false})
console.log(ticket)
let last=''
for(;;){
 const {auto}=await call('film-status')
 if(auto.id!==ticket.id)throw Error('任务已切换')
 if(auto.error)throw Error(auto.error)
 if(!auto.running){console.log(JSON.stringify(auto.result));break}
 if(last!==auto.line){console.log(auto.line);last=auto.line}
 await pause(4000)
}
