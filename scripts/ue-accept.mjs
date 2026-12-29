import {assembleUE} from '../server/liftUE.ts'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {spawn} from 'node:child_process'
const folder=resolve(process.argv[2])
const source=JSON.parse(readFileSync(folder+'/approved.json')).receipt.sha256
const run=(bin,args,signal,timeout)=>new Promise((ok,fail)=>{
 const p=spawn(bin,args,{stdio:'inherit',signal,timeout})
 p.once('error',fail)
 p.once('close',code=>code===0?ok():fail(Error('UE exited '+code)))
})
await assembleUE(folder,resolve('motion'),[540,960],source,run,new AbortController().signal)
console.log('已验证 UE 工程装配回执')
