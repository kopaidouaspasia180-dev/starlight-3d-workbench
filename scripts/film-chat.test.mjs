import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {filmKey,readBrief,makeOrder,intent,adjustments} from '../src/lib/filmIntent.ts'
import {shot} from '../server/shot.ts'
import {planLocal} from '../server/autopilot.ts'
const doc={file:{name:'案例.docx'},result:{ok:true,truncated:false,text:'龙门铣床作业现场。工人绕轴旋转。安全帽飞离。'}}
test('制作、问答和修改共用输入框，普通问题不派生产任务',()=>{
 for(const s of ['视频怎么做？','先别做视频，给我建议','写一份15秒视频脚本','分析一下参考视频','介绍一下怎么制作短片'])assert.equal(intent(s,[]),'chat')
 assert.equal(intent('帮我做一条铣床事故视频',[]),'review')
 assert.equal(intent('这是怎么回事？',[doc]),'chat')
 assert.equal(intent('',[doc]),'review')
 assert.equal(intent('直接做视频',[{file:{name:'对标.mp4'}}]),'chat')
 assert.equal(intent('用当前场景，先做预演，关闭配音',[],true),'adjust')
 assert.deepEqual(adjustments('用当前场景，先做预演，关闭配音'),{mode:'scene',draft:true,voice:'none'})
})
test('导入说明和旁白分开，复用回复，拒绝残缺文档',()=>{
 const order=makeOrder('帮我按文档做一条视频，不要配音',[doc])
 assert.equal(order.script,doc.result.text);assert.equal(order.voice,'none');assert.equal(order.useModel,false)
 assert.equal(makeOrder('把这段做成视频',[],doc.result.text).script,doc.result.text)
 assert.equal(makeOrder('帮我做视频，旁白：'+doc.result.text,[]).script,doc.result.text)
 assert.throws(()=>makeOrder('',[{...doc,result:{...doc.result,truncated:true}}]),/部分/)
 assert.throws(()=>makeOrder('',[{file:doc.file}]),/正文/)
 const plan=planLocal(order,[],{items:[]})
 assert.equal(plan.mode,'mill')
 assert.equal(plan.cues.length,3)
})
test('纯主题不能被直接念成旁白，读取制作状态不生成制作文件',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'chat-production-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const order=makeOrder('做一条龙门铣床卷入事故视频',[])
 assert.equal(order.topic,true)
 await assert.rejects(shot(dir,process.cwd(),{},{...order,op:'preflight'}),/补充旁白/)
 assert.equal((await shot(dir,process.cwd(),{},{op:'film-status'})).running,null)
 assert.deepEqual(readdirSync(dir),[])
})
test('恢复时不继承模型开关，项目和会话都独立',()=>{
 const data=new Map()
 globalThis.localStorage={getItem:key=>data.get(key)}
 data.set(filmKey('a','x'),JSON.stringify({...makeOrder('',[doc]),useModel:true}))
 assert.equal(readBrief('a','x').useModel,false)
 assert.equal(readBrief('a','y'),null);assert.equal(readBrief('b','x'),null)
 delete globalThis.localStorage
})
test('已有方案时口头确认只定位确认按钮，不重置当前文稿',()=>{
 for(const s of ['开始制作','好的，按这个制作','直接出片','按这版做吧'])assert.equal(intent(s,[],true),'confirm')
 assert.equal(intent('先别开始制作',[],true),'chat')
 assert.equal(intent('改为当前场景，关闭配音',[],true),'adjust')
})
