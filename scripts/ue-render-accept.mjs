/** Validate the actual MRQ branch against a newly assembled acceptance project. */
import {renderUE} from '../server/liftUE.ts'
import {readFileSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {digest} from '../server/editorial.ts'
const folder=resolve(process.argv[2])
const approval=JSON.parse(readFileSync(folder+'/approved.json'))
const {size}=JSON.parse(readFileSync(folder+'/UE/resolution.json'))
const source=approval.receipt.sha256
const assembled=JSON.parse(readFileSync(folder+'/UE/assembled.json'))
if(assembled.source!==source||assembled.frames!==531||digest(readFileSync(folder+'/visual.blend'))!==source)throw Error('UE 工程与审核记录不一致')
const run=(bin,args,signal,timeout)=>new Promise((ok,fail)=>{
 const p=spawn(bin,args,{stdio:'ignore',signal,timeout})
 p.once('error',fail)
 p.once('close',code=>code===0?ok():fail(Error('render exited '+code)))
})
let profile='mrq-acceptance'
if(existsSync(folder+'/plan.json')){
 const plan=JSON.parse(readFileSync(folder+'/plan.json'))
 const params=JSON.parse(readFileSync(folder+'/visual.json'))
 if(!plan.unreal||params.sceneDigest!==source||!plan.profile||params.profile!==plan.profile||JSON.stringify(size)!==JSON.stringify(plan.size))throw Error('原工程与渲染版本不一致')
 profile=plan.profile
}
await renderUE(folder,process.env.STARLIGHT_FFMPEG||'/opt/homebrew/bin/ffmpeg',source,profile,size,run,new AbortController().signal)
console.log('已验证工作台 MRQ 输出')
