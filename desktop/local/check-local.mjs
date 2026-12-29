import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const [engine,root,dir]=process.argv.slice(2).map(x=>resolve(x))
const {studio}=await import(pathToFileURL(engine))
globalThis.fetch=()=>{throw Error('离线验收禁止联网')}
const app=studio(dir,root)
const r=app.save({tuning:{nearYaw:8,nearLeft:-5,farCoat:2,nearGrip:132,windows:6},proofOnly:false,draft:true})
const expected=app.inspect(r)
const {id,done}=app.start(r,expected.signature)
console.log(id)
const t=setInterval(()=>console.log(app.status().line),9000)
const result=await done.finally(()=>clearInterval(t))
assert.equal(result.qc.content.geometry.renderer,'Blender Cycles')
assert.equal(result.qc.content.exposure.frames,531)
assert.equal(result.reviewed,false)
assert.equal(app.previous(result.paths[0]).tuning.nearYaw,8)
assert.equal(JSON.parse(readFileSync(join(dir,'镜头制作',id,'request.json'))).useModel,false)
console.log(result.note)
