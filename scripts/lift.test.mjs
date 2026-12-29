import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {intent,makeOrder} from '../src/lib/filmIntent.ts'
import {shot} from '../server/shot.ts'
import {liftCues,liftShots} from '../src/lib/liftCase.ts'
function start(t){
 const dir=mkdtempSync(join(tmpdir(),'lift-check-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 mkdirSync(join(dir,'uploads'))
 return [dir,(order)=>shot(dir,process.cwd(),{},{...order,op:'preflight'})]
}
test('只有用户明确要求做片才进入视频制作，不改普通问答',()=>{
 const files=[{file:{name:'现场.mp4'},uploadedPath:'uploads/现场.mp4'}]
 assert.equal(intent('用这条出一个视频试一试',files),'review')
 assert.equal(intent('分析一下视频',files),'chat')
 assert.equal(intent('先不要出视频',files),'chat')
 const order=makeOrder('做成一条全三维视频，预演',files)
 assert.equal(order.useModel,false)
 assert.equal(order.mode,'reference')
 assert.equal(order.draft,true)
})
test('未知参考不能套用钢板动画，不可访问工作区以外的文件',async t=>{
 const [dir,check]=start(t)
 const path=join(dir,'uploads','测试.mp4')
 writeFileSync(path,'unrelated')
 const order=makeOrder('做成视频',[{file:{name:'测试.mp4'},uploadedPath:path}])
 await assert.rejects(check(order),/没有匹配/)
 await assert.rejects(check({...order,reference:'../上传.mp4'}),/工作区内/)
 await assert.rejects(check({...order,reference:'uploads/../测试.mp4'}),/工作区内/)
})
test('完整吊装案例固定六个镜头、八段字幕；模型选项和改稿不能静默覆盖',async t=>{
 const [dir,check]=start(t)
 const order=makeOrder('做一条钢板吊装翻落的三维事故视频',[])
 assert.equal(order.mode,'lift')
 const result=await check(order)
 assert.equal(result.online,false)
 assert.deepEqual(result.plan.size,[1080,1920])
 assert.equal(result.plan.count,531)
 assert.deepEqual(result.plan.cues,liftCues)
 assert.equal(liftShots.length,6)
 assert.equal(liftShots.reduce((n,x)=>n+x.count,0),531)
 assert.equal(liftCues.at(-1)[1],531)
 await assert.rejects(check({...order,script:'其他脚本'}),/固定分镜/)
 await assert.rejects(check({...order,useModel:true}),/配置支持图片/)
 const online=await shot(dir,process.cwd(),{model:'gpt-6.3-astra',baseUrl:'http://localhost'},{...order,useModel:true,op:'preflight'})
 assert.equal(online.online,true)
 assert.equal(online.plan.samples,16)
 assert.notEqual(online.signature,result.signature)
 assert.equal((await check({...order,draft:true})).plan.samples,3)
})
test('安全教学进入制作单校验，切回原版保留原分镜，不改变模型授权',async t=>{
 const [,check]=start(t)
 const order=makeOrder('制作钢板吊装翻落事故视频',[])
 const lesson=await check(order)
 const original=await check({...order,safetyLesson:false})
 const saved=await check({...order,safetyLesson:undefined})
 assert.equal(lesson.plan.safetyLesson,true)
 assert.equal(lesson.online,false)
 assert.equal(lesson.plan.unreal,false)
 assert.deepEqual(lesson.badges,['板边近景','翻落全景','工人反应','俯视站位','板角轨迹','隔离示范'])
 assert.deepEqual(lesson.plan.cuts.map(c=>[c.frame,c.count]),liftShots.map(c=>[c.frame,c.count]))
 assert.deepEqual(lesson.plan.cues,original.plan.cues)
 assert.notEqual(lesson.signature,original.signature)
 assert.equal(saved.signature,original.signature)
 assert.deepEqual(original.plan.cuts,liftShots)
})
test('恢复仅接受可解码且校验一致的三维渲染，改动、错误帧数或缺少记录均拒绝',async t=>{
 const {verifiedLiftRender}=await import('../server/liftRecovery.ts')
 const {execFileSync}=await import('node:child_process')
 const {readFileSync}=await import('node:fs')
 const {digest}=await import('../server/editorial.ts')
 const ff='/opt/homebrew/bin/ffmpeg'
 const {existsSync}=await import('node:fs')
 if(!existsSync(ff))return t.skip('requires local FFmpeg')
 const [dir]=start(t)
 const id='1798287146747-12345678',folder=join(dir,'镜头制作',id)
 mkdirSync(folder,{recursive:true})
 const file=name=>join(folder,name)
 const plan={mode:'lift',size:[48,64],count:5,fps:25,profile:'A'}
 const check=()=>verifiedLiftRender(dir,id,plan,ff)
 writeFileSync(file('plan.json'),JSON.stringify(plan))
 writeFileSync(file('visual.blend'),'test')
 execFileSync(ff,['-v','error','-f','lavfi','-i','testsrc2=size=48x64:rate=25','-frames:v','5','-an',file('visual.mp4')])
 assert.equal(check(),undefined)
 const proof={motionVersion:3,profile:"A",renderedFrames:5,reusedFrames:0,errorCount:0,checked:5,actors:2,renderer:'Blender Cycles',source:'workshop.blend',liveActionFrames:0,videoDigest:digest(readFileSync(file('visual.mp4')))}
 const audit=changes=>writeFileSync(file('visual.audit.json'),JSON.stringify({...proof,...changes}))
 audit({})
 assert.equal(check().version,3)
 audit({profile:'B'})
 assert.equal(check(),undefined)
 audit({motionVersion:2})
 assert.equal(check(),undefined)
 audit({checked:6})
 assert.equal(check(),undefined)
 audit({liveActionFrames:1})
 assert.equal(check(),undefined)
 audit({videoDigest:'0'.repeat(64)})
 assert.equal(check(),undefined)
 audit({})
 writeFileSync(file('visual.mp4'),'truncated')
 assert.equal(check(),undefined)
})

import {inspect,runProof,validateLook,baseLook} from '../server/liftDirector.ts'
test('审片退回后只采纳真正试渲通过的参数，不接受越界镜头',async()=>{
 const director={accept:true,look:baseLook,phase:'director',reason:'测试'}
 const changed={...baseLook,fill:1.4}
 const seen=[]
 const approved=await runProof(director,async (look,i)=>{
  seen.push(look)
  return {...director,look:i===1?changed:baseLook,accept:i===2}
 })
 assert.deepEqual(seen,[baseLook,changed])
 assert.deepEqual(approved,changed)
 await assert.rejects(runProof(director,async()=>({...director,accept:false,look:changed})),/试渲未通过/)
 await assert.rejects(runProof({...director,accept:false},()=>assert.fail()),/参考审核未通过/)
 for(const v of [{zoom:[1]},{exposure:1},{fill:NaN},{zoom:[1,2,1,1,1]}])assert.throws(()=>validateLook({...baseLook,...v}))
})
test('视觉调用携带模型和图像，网关失败不自动回退',async t=>{
 const config={model:'fixture',baseUrl:'https://example.invalid'}
 const signal=new AbortController().signal
 const mock=t.mock.method(global,'fetch',async(url,options)=>{
   const request=JSON.parse(options.body)
   assert.equal(request.model,'fixture')
   assert.match(request.messages[1].content[1].image_url.url,/^data:image\/png;base64,/)
   return Response.json({choices:[{message:{content:JSON.stringify({look:baseLook,accept:true,reason:'测试'})}}]})
 })
 const call=()=>inspect(config,signal,'proof',[Buffer.alloc(255,137)],'测试',baseLook)
 assert.equal((await call()).accept,true)
 mock.mock.mockImplementation(async()=>new Response('',{status:403}))
 await assert.rejects(call(),/403/)
 assert.equal(mock.mock.callCount(),2)
})
test('曝光检查拦截单帧黑影和整段丢失，仅容许成片预定淡出',async()=>{
 const {execFileSync}=await import('node:child_process')
 execFileSync('python3',['-B','-c',`
import sys
sys.path.insert(0,'motion')
from lift_guard import *
from unittest.mock import patch
from types import SimpleNamespace
ok=bytes([105])*58860
bad=bytes(1000)+ok[1000:]
with patch('subprocess.run',return_value=SimpleNamespace(stdout=bytes([255])*20000+ok[20000:])):
 assert scan('','',1)==[0]
with patch('subprocess.run',return_value=SimpleNamespace(stdout=ok+bad+ok+bad*2)):
 assert ranges(scan('','',5))==[(1,2),(3,5)]
 try: enforce('','',5,fade=2)
 except ValueError: pass
 else: raise AssertionError()
with patch('subprocess.run',return_value=SimpleNamespace(stdout=ok*3+bad*2)):
 assert enforce('','',5,fade=2)['blackoutFrames']==0
`])
})

test('文稿与现有场景的摄影机路径必须可执行，拒绝乱序和越界',async()=>{
 const {cameraPath}=await import('../server/autopilot.ts')
 const a={position:[5,3,7],target:[1,1,0],fov:44,at:0}
 const b={...a,at:1}
 assert.deepEqual(cameraPath([a,{...a,at:.5},b],101).map(k=>k.frame),[0,50,100])
 assert.deepEqual(cameraPath(undefined,10),[])
 for(const k of [[b,a],[a,a,b],[a,{...b,fov:125}],[a,{...b,target:b.position}]])assert.throws(()=>cameraPath(k,10))
})
