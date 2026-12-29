import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,existsSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {checkGlb,selectEquipment,stageEquipment,equipmentList} from '../server/liftAssets.ts'
import {renderUE} from '../server/liftUE.ts'
function dir(t){
 const d=mkdtempSync(join(tmpdir(),'lift-asset-'))
 t.after(()=>rmSync(d,{recursive:true,force:true}))
 mkdirSync(join(d,'uploads'))
 return d
}
function glb(doc){
 const b=Buffer.from(JSON.stringify({meshes:[{}],...doc}))
 const h=Buffer.alloc(20)
 h.write('glTF');h.writeUInt32LE(2,4);h.writeUInt32LE(b.length+20,8);h.writeUInt32LE(b.length,12);h.write('JSON',16)
 return Buffer.concat([h,b])
}
test('设备拒绝外部依赖、骨架、错误头部',()=>{
 assert.throws(()=>checkGlb(glb({images:[{uri:'file:///x'}]})))
 assert.throws(()=>checkGlb(glb({skins:[{}]})))
 assert.throws(()=>checkGlb(Buffer.alloc(30)))
})
test('未确认 Tripo 时不能上传，拒绝路径替换和检查后改图',async t=>{
 const d=dir(t),file='uploads/p.png',sig=new AbortController().signal
 writeFileSync(join(d,file),'image')
 symlinkSync(join(d,file),join(d,'uploads/q.png'))
 assert.deepEqual(equipmentList(d),[file])
 const item=selectEquipment(d,file)
 await assert.rejects(stageEquipment(d,d,item,false,sig),/单独确认/)
 assert.throws(()=>selectEquipment(d,'../p.png'))
 writeFileSync(join(d,file),'other')
 await assert.rejects(stageEquipment(d,d,item,true,sig),/已改变/)
 assert.ok(!existsSync(join(d,'tripo.json')))
})
test('复用 GLB 时不启动生成服务',async t=>{
 const d=dir(t),file='uploads/e.glb'
 writeFileSync(join(d,file),glb({}))
 const item=selectEquipment(d,file)
 assert.equal(await stageEquipment(d,d,item,false,new AbortController().signal),item.hash)
})
test('UE 仅退出或帧不足不能登记成功',async t=>{
 const d=dir(t)
 await assert.rejects(renderUE(d,'ffmpeg','','',[540,960],async()=>{},new AbortController().signal),/531/)
 assert.ok(!existsSync(join(d,'visual.audit.json')))
})
test('模拟 Tripo 从上传到下载只创建一次任务，保留 GLB 供复用',async t=>{
 const d=dir(t),file='uploads/control.png',calls=[]
 writeFileSync(join(d,file),Buffer.from('89504e470d0a1a0a','hex'))
 const item=selectEquipment(d,file)
 t.mock.method(global,'fetch',async(url,options)=>{
   calls.push(url)
   if(url==='https://fixture.invalid/files')return Response.json({file_token:'upload'})
   if(url==='https://fixture.invalid/generation/image-to-model'){
     assert.equal(JSON.parse(options.body).input,'upload')
     return Response.json({task_id:'asset-1'})
   }
   if(url==='https://fixture.invalid/tasks/asset-1')return Response.json({status:'success',output:{model_url:'https://file.invalid/test.glb'}})
   assert.equal(url,'https://file.invalid/test.glb')
   assert.ok(!options.headers)
   return new Response(glb({}))
 })
 const key=async()=>({base:'https://fixture.invalid',key:'test-only'})
 await stageEquipment(d,d,item,true,new AbortController().signal,key)
 assert.equal(calls.length,4)
 assert.ok(existsSync(join(d,'tripo.json')))
 assert.ok(equipmentList(d).some(x=>x.startsWith('models/device-')))
})
