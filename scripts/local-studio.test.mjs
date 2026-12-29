import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFileSync} from 'node:child_process'
import {studio} from '../desktop/local/engine.mjs'
import {fields,tuning,localDesign} from '../src/lib/liftTuning.ts'
const directory=()=>mkdtempSync(join(tmpdir(),'starlight-offline-'))
test('只更改指定人物或物料区，设备占用时该区留空，预设不能传递脚本',()=>{
 const a=tuning(),b=tuning({nearPitch:12,nearLeft:-8,farCoat:2,nearDelay:201,bay:3,size:121,yaw:56})
 const original=localDesign(a,false),changed=localDesign(b,true)
 assert.equal(changed.motion.near.reaction,.201)
 assert.equal(changed.equipment.size,1.21)
 assert.equal(changed.equipment.yaw,56)
 assert.equal(changed.layout.backCenter,'empty')
 assert.deepEqual(changed.motion.far,original.motion.far)
 assert.equal(a.nearPitch,0)
 for(const [key,f] of Object.entries(fields)){
  for(const v of [NaN,f.min-1,f.max+1,'1',false,.5,null])assert.throws(()=>tuning({[key]:v}))
 }
 for(const r of [null,[],{exec:'x'},{constructor:1},JSON.parse('{"__proto__":1}')])assert.throws(()=>tuning(r))
})
test('本地制作不接受模型调用、图片生成、越界路径或过期确认，重开保留修改',()=>{
 const dir=directory(),root=resolve('motion'),app=studio(dir,root)
 const r=app.save({useModel:true,apiKey:'must-not-persist',tuning:{nearPitch:11,farCoat:2}})
 const again=studio(dir,root)
 assert.equal(again.restore().tuning.nearPitch,11)
 assert.ok(!readFileSync(join(dir,'制作参数.json'),'utf8').includes('must-not-persist'))
 assert.equal(r.useModel,false)
 assert.throws(()=>app.previous('../a'))
 assert.throws(()=>app.add('character',Buffer.alloc(24)))
 assert.throws(()=>app.add('device',Buffer.alloc(24)))
 mkdirSync(join(dir,'uploads'))
 writeFileSync(join(dir,'uploads','a.png'),'unusable')
 assert.throws(()=>app.inspect({...r,equipment:'uploads/a.png'}),/GLB/)
 assert.throws(()=>app.inspect({...r,nearCast:'../actor.glb'}))
 if(!process.env.STARLIGHT_BLENDER_BIN&&process.platform!=='darwin')return
 const a=app.inspect(r),b=app.inspect({...r,tuning:{nearPitch:12}})
 assert.equal(a.plan.sceneFlow,'local-studio-v1')
 assert.equal(a.plan.model,null)
 assert.equal(a.online,false)
 assert.notEqual(a.signature,b.signature)
 assert.throws(()=>app.start(r,b.signature))
 assert.equal(app.status(),null)
})
test('深色地板不能掩盖人物局部黑影，坐标不完整时拒绝发布',()=>{
 execFileSync('python3',['-B','-c',`
import sys
sys.path.insert(0,'motion')
from lift_guard import scan
from unittest.mock import patch
from types import SimpleNamespace
p=bytearray([86])*129600
p[35000:38000]=bytes(3000)
other=bytearray(p)
for y in range(235,246):
 other[y*270+130:y*270+141]=bytes(11)
with patch('subprocess.run',return_value=SimpleNamespace(stdout=p+other)):
 assert scan('','',2,[[.5,.5],[.5,.5]])==[1]
 try:scan('','',2,[[.5,.5]])
 except ValueError:pass
 else:raise AssertionError()
`])
})
test('继续后期只接受最后中断的本地完整画面，拒绝越界、缺帧及旧票据',async()=>{
 const dir=directory(),app=studio(dir,resolve('motion'))
 const id='1800000000000-facade00',base=join(dir,'镜头制作'),folder=join(base,id)
 mkdirSync(folder)
 const save=(name,data)=>writeFileSync(join(folder,name),JSON.stringify(data))
 const req={...app.save({draft:true}),visualReview:false,confirmed:true}
 save('request.json',req)
 save('visual.audit.json',{checked:531,renderedFrames:530,reusedFrames:0,errorCount:0})
 for(const n of ['visual.mp4','visual.blend'])save(n,1)
 writeFileSync(join(base,'自动制作记录.json'),JSON.stringify({running:true,useModel:false,id}))
 assert.equal(app.status().recovery,undefined)
 assert.throws(()=>app.finish({recover:id}))
 assert.throws(()=>app.finish({name:'../'+id+'.mp4',title:'x',voice:'auto'}))
 save('visual.audit.json',{checked:531,renderedFrames:531,reusedFrames:0,errorCount:0})
 save('request.json',{...req,useModel:true})
 assert.equal(app.status().recovery,undefined)
 save('request.json',{...req,proofOnly:true})
 assert.equal(app.status().recovery,undefined)
 save('request.json',req)
 assert.equal(app.status().recovery.id,id)
 assert.throws(()=>app.finish({recover:'1800000000001-cafecafe'}))
 const {symlinkSync,renameSync}=await import('node:fs')
 renameSync(join(folder,'visual.mp4'),join(dir,'outside.mp4'))
 symlinkSync(join(dir,'outside.mp4'),join(folder,'visual.mp4'))
 assert.equal(app.status().recovery,undefined)
 assert.throws(()=>app.finish({recover:id}))
})
test('单帧仅允许指定机位和本地模型，不能用于合成',()=>{
 const dir=directory(),app=studio(dir,resolve('motion'))
 for(const target of [null,{},'../near','near-left.png','near-back','constructor',''])
  assert.throws(()=>app.quick({},target),/机位/)
 assert.throws(()=>app.quick({},'device'),/选择设备/)
 assert.throws(()=>app.quick({equipment:'uploads/p.png'},'device'),/GLB/)
 assert.throws(()=>app.quick({tuning:{farGrip:0}},'far-right'),/范围/)
 assert.throws(()=>app.finish({name:'1800000000001-cafecafe.png',title:'',voice:'none'}),/成片/)
 assert.equal(app.status(),null)
 assert.deepEqual(app.history(),[])
})
test('真实 Blender 单帧只检查指定机位，重开可恢复参数和原渲染器',{skip:!process.env.RUN_LIFT_DETAIL,timeout:180000},async t=>{
 const dir=directory(),root=resolve('motion'),app=studio(dir,root)
 t.mock.method(global,'fetch',()=>{throw Error('单帧禁止联网')})
 const r={tuning:{nearLeft:21},unreal:true,draft:false}
 const {id,done}=app.quick(r,'near-left')
 assert.throws(()=>app.quick(r,'near'),/正在制作/)
 const result=await done
 const again=studio(dir,root),file=id+'.png'
 assert.deepEqual(result.paths,[file])
 assert.equal(result.sceneBuilt,false)
 assert.deepEqual(again.history(),[file])
 const {tuning,unreal,draft,camera}=again.previous(file)
 assert.equal(tuning.nearLeft,21)
 assert.equal(unreal,true)
 assert.equal(draft,false)
 assert.equal(camera,'near-left')
 assert.equal(again.status().recovery,undefined)
 const {readdirSync}=await import('node:fs')
 const folder=join(dir,'镜头制作',id)
 const detail=JSON.parse(readFileSync(join(folder,'detail.json'),'utf8'))
 assert.equal(detail.frame,36)
 assert.equal(detail.checked,1)
 assert.equal(detail.target,camera)
 assert.equal(readdirSync(folder).filter(n=>/\.(blend|mp4|glb|jpg)$|^approved/.test(n)).length,0)
 assert.deepEqual(readFileSync(join(folder,'detail-near-left.png')),readFileSync(join(dir,'镜头制作',file)))
})
