import {readFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const [engine,root,dir,person,device]=process.argv.slice(2).map(f=>resolve(f))
const {studio}=await import(pathToFileURL(engine))
globalThis.fetch=()=>{throw Error('离线验收不允许访问网络')}
const app=studio(dir,root)
const r=app.save({nearCast:app.add('character',readFileSync(person)),equipment:app.add('device',readFileSync(device)),tuning:{nearYaw:6,nearLeft:-6,farCoat:2,windows:6,yaw:25,side:1},useModel:true,unreal:true,proofOnly:process.env.PROOF==='1',draft:process.env.HD!=='1'})
assert.equal(app.restore().useModel,false)
assert.equal(app.restore().tuning.nearYaw,6)
const expected=app.inspect(r)
assert.equal(expected.online,false)
assert.throws(()=>app.start({...r,voice:'none'},expected.signature))
const {id,done}=app.start(r,expected.signature)
console.log('JOB',id)
let last=''
const timer=setInterval(()=>{const a=app.status();if(a.line!==last){console.log(a.line);last=a.line}},2500)
const result=await done.finally(()=>clearInterval(timer))
assert.equal(result.reviewed,false)
assert.ok(existsSync(join(dir,'镜头制作',result.paths[0])))
if(!result.proofOnly)assert.equal(result.qc.content.geometry.renderer,'UE5.9 MRQ')
assert.equal(app.previous(result.paths[0]).tuning.farCoat,2)
assert.equal(app.history()[0],result.paths[0])
assert.equal(app.status().running,false)
console.log(result.note)
