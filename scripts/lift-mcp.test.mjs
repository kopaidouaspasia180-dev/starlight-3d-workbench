import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,copyFileSync,mkdtempSync,readFileSync,existsSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {shot} from '../server/shot.ts'
import {makeOrder} from '../src/lib/filmIntent.ts'
import {baseLook,inspect,runProof} from '../server/liftDirector.ts'
import {digest} from '../server/editorial.ts'

const config={model:'gpt-6.3-astra',baseUrl:'https://fixture.invalid'}
const order={...makeOrder('制作钢板吊装翻落事故视频',[]),useModel:true,proofOnly:true,exchange:true}
const design={motion:{near:{reaction:.14,strideScale:1,pace:1,guard:1},far:{reaction:.23,strideScale:1.05,pace:1.02,guard:1.1}},layout:{west:'pipes',east:'pallets',backLeft:'cabinets',backMid:'plates',backCenter:'rack',backRight:'pipes',farRight:'empty'},stackLayers:9,backWindows:5,windowGlow:1.65,keySide:'left',keyWatts:1800,rimWatts:760,oxidation:.24,aislePaint:'yellow'}
function temp(t){
 const dir=mkdtempSync(join(tmpdir(),'starlight-test-'))
 if(!process.env.KEEP_LIFT_TEST)t.after(()=>rmSync(dir,{recursive:true,force:true}))
 else console.log(dir)
 return dir
}
test('吊装搭景校验模型和制作方式，旧模板不得充当搭景试渲',async t=>{
 const dir=temp(t)
 const pre=(model,changes={})=>shot(dir,process.cwd(),{...config,model},{...order,op:'preflight',...changes})
 await assert.rejects(pre('other'),/gpt-6.3-astra/)
 await assert.rejects(pre(config.model,{useModel:false}),/启用/)
 const proof=await pre(config.model)
 assert.equal(proof.plan.sceneFlow,'blender-mcp-v1')
 assert.notEqual(proof.signature,(await pre(config.model,{proofOnly:false})).signature)
})
test('旧审片 JSON 不能冒充搭景工具，允许只改布景的第二轮',async t=>{
 const v={look:baseLook,accept:true,reason:'测试'}
 t.mock.method(global,'fetch',async()=>Response.json({choices:[{message:{content:JSON.stringify(v)}}]}))
 await assert.rejects(inspect(config,new AbortController().signal,'director',[],'',baseLook,false,{}),/搭景指令/)
 t.mock.restoreAll()
 t.mock.method(global,'fetch',async()=>Response.json({model:'different-model',choices:[{message:{content:JSON.stringify(v)}}]}))
 await assert.rejects(inspect(config,new AbortController().signal,'proof',[],'',baseLook,false,{}),/型号/)
 const seen=[]
 await runProof({...v,build:design},async(_,i,build)=>{
  seen.push(build.keySide)
  return {...v,accept:i===2,build:{...design,keySide:'right'}}
 })
 assert.deepEqual(seen,['left','right'])
})
test('真实 Blender MCP 搭景、两轮渲染、工程一致性，模型用本机测试回复',{skip:!process.env.RUN_LIFT_MCP,timeout:process.env.RUN_LIFT_UE?7200000:600000},async t=>{
 const dir=temp(t)
 const full=process.env.RUN_LIFT_UE==='1'
 const ticket={...order}
 if(full)Object.assign(ticket,{unreal:true,proofOnly:false,draft:process.env.LIFT_HD!=='1'})
 if(process.env.TEST_REF){
  mkdirSync(join(dir,'uploads'))
  copyFileSync(process.env.TEST_REF,join(dir,'uploads/source.mp4'))
  Object.assign(ticket,{mode:'reference',reference:'uploads/source.mp4'})
 }
 if(process.env.TEST_DEVICE){
  mkdirSync(join(dir,'models'))
  ticket.equipment='models/device-test.glb'
  copyFileSync(process.env.TEST_DEVICE,join(dir,ticket.equipment))
  design.equipment={bay:'farRight',size:1.4,yaw:15,roughness:.6}
 }
 if(process.env.TEST_CAST){
  mkdirSync(join(dir,'models'),{recursive:true})
  ticket.nearCast='models/character-test.glb'
  copyFileSync(process.env.TEST_CAST,join(dir,ticket.nearCast))
 }
 let rounds=0
 t.mock.method(global,'fetch',async(url,opts)=>{
  assert.equal(url,config.baseUrl+'/chat/completions')
  const message=JSON.parse(opts.body).messages[1].content
  const {scene}=JSON.parse(message[0].text)
  if(full&&rounds===3){
   assert.match(message[1].image_url.url,/^data:image\/jpeg/)
   rounds++
   return Response.json({model:config.model,choices:[{message:{content:JSON.stringify({look:baseLook,reason:'模拟终审，仅验证调用链，未获得真实模型审核',accept:true})}}]})
  }
  assert.equal(scene.info.actors.length,2)
  assert.equal(scene.tool.name,'build_workshop')
  rounds++
  if(rounds>1)assert.match(message[1].image_url.url,/^data:image\/jpeg/)
  const tool={name:'build_workshop',arguments:rounds===1?design:{...design,keySide:'right',layout:{...design.layout,backCenter:'plates'}}}
  const data={look:baseLook,reason:'测试桩',accept:rounds!==2,tool:rounds===3?undefined:tool}
  return Response.json({model:config.model,choices:[{message:{content:JSON.stringify(data)}}]})
 })
 const call=(op,args)=>shot(dir,process.cwd(),config,{op,...args})
 const expected=await call('preflight',ticket)
 const {id}=await call('autofilm',{...ticket,confirmed:true,expected})
 const root=join(dir,'镜头制作'), folder=join(root,id)
 let last=''
 for(;;){
  const {auto}=await call('film-status')
  if(auto.error)throw Error(auto.error)
  if(!auto.running){
   if(full){
    assert.equal(auto.result.qc.frames,531)
    assert.equal(auto.result.qc.content.geometry.renderer,'UE5.9 MRQ')
    assert.equal(auto.result.qc.content.lesson.tracked,89)
    assert.ok(auto.result.qc.content.lesson.actors.every(a=>a.frames===148&&a.outside))
    assert.ok(existsSync(join(folder,'UE/assembled.json')))
   }else assert.ok(auto.result.proofOnly)
   break
  }
  if(last!==auto.line){last=auto.line;console.log(last)}
  await delay(1000)
 }
 assert.equal(rounds,full?4:3)
 const approved=JSON.parse(readFileSync(join(folder,'approved.json')))
 assert.equal(approved.receipt.revision,2)
 if(process.env.TEST_CAST)assert.deepEqual(approved.receipt.cast,['Helper.glb'])
 assert.deepEqual(approved.receipt.motion,design.motion)
 const manifest=JSON.parse(readFileSync(join(folder,'UE/manifest.json')))
 assert.equal(manifest.frames.length,531)
 assert.equal(manifest.source,approved.receipt.sha256)
 assert.equal(Object.keys(manifest.files).filter(n=>n.endsWith('.fbx')).length,6+Object.keys(manifest.parts).length)
 assert.equal(manifest.frames[230].roof,false)
 assert.equal(manifest.frames[0].roof,true)
 assert.equal(manifest.frames[382].objects['示范隔离栏'].visible,false)
 assert.ok(manifest.frames.slice(383).every(f=>f.objects['示范隔离栏'].visible))
 for(const map of ['ConcreteWear','PlateScale','RolledSteel','Enamel','SignalOrange'])assert.ok(manifest.files[map+'.png'])
 const lesson=JSON.parse(readFileSync(join(folder,'lesson.json')))
 assert.equal(lesson.trace.length,89)
 assert.ok(lesson.trace.every((line,i)=>line.length===i+1))
 assert.ok(lesson.trace.at(-1).at(-1)[0]-lesson.trace[0][0][0]>.25)
 if(lesson.actors[0].integratedHelmet)assert.ok(!Object.values(manifest.parts).includes('HelperCap'))
 for(const [name,hash] of Object.entries(manifest.files))assert.equal(digest(readFileSync(join(folder,'UE',name))),hash)
 assert.equal(approved.receipt.sha256,digest(readFileSync(join(root,id+'.blend'))))
 assert.equal(approved.proof,digest(readFileSync(full?join(folder,'proof-2.jpg'):join(root,id+'.jpg'))))
 assert.notEqual(approved.proof,digest(readFileSync(join(folder,'proof-1.jpg'))))
 assert.ok(existsSync(join(folder,'scene-mcp.jsonl')))
 assert.equal(readdirSync(root).filter(x=>x.endsWith('.mp4')).length,full?1:0)
})
test('未确认使用本地模板时不能静默生成影片',async t=>{
 const dir=temp(t)
 const call=(op,args)=>shot(dir,process.cwd(),config,{op,...args})
 const local={...order,useModel:false,proofOnly:false}
 const expected=await call('preflight',local)
 const {id}=await call('autofilm',{...local,confirmed:true,expected})
 await delay(30)
 const {auto}=await call('film-status')
 assert.match(auto.error,/明确选择本地固定模板/)
 assert.equal(existsSync(join(dir,'镜头制作',id,'visual.json')),false)
})
