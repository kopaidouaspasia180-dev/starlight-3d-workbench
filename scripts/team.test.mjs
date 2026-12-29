import test from 'node:test'
import assert from 'node:assert/strict'
import {collaborate,inventory,verifyItems,mergePlan,teamContext} from '../src/lib/team.ts'
import {sharePending} from '../server/sharedWork.ts'
import {planLocal,workshopMatch,validatedSet,lastAuto} from '../server/autopilot.ts'
import {shot} from '../server/shot.ts'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const jobs=['人物','设备','人物','场景'].map((kind,i)=>({kind,i,name:kind+i,detail:''}))
const cb={state(){},verify:async()=>{},stop:()=>false}
const scene={items:[{id:'x1',type:'model',name:'操作工',visible:true,src:'worker.glb'},{id:'x2',name:'龙门铣床',type:'model',src:'mill.glb',visible:true}]}
test('人物设备同时开工，单个工作室串行，全部交接后才放行',async()=>{
 let events=[],gate
 const wait=new Promise(r=>gate=r)
 await collaborate(jobs,{...cb,execute:async j=>{events.push(j.i);if(j.i===0)await wait;if(j.i===1)gate();return 'ok'},
 verify:async()=>events.push('核对'),finish:async()=>events.push('发布')})
 assert.deepEqual(events,[0,1,2,'核对',3,'发布'])
})
test('上游失败时独立岗位保留产出，场景和发布阻断',async()=>{
 const status={}
 await assert.rejects(collaborate(jobs,{...cb,execute:async j=>{if(j.i===1)throw Error('设备失败');return 'ok'},state:(j,s)=>status[j.i]=s,finish:async()=>assert.fail()}),/设备1/)
 assert.deepEqual(status,{0:'已核验',1:'失败',2:'已核验',3:'受阻'})
})
test('暂停不领取剩余任务，不发布',async()=>{
 let stop=false;const seen=[]
 await collaborate(jobs,{...cb,stop:()=>stop,execute:async j=>{seen.push(j.i);stop=true;return 'ok'},finish:async()=>assert.fail()})
 assert.deepEqual(seen,[0])
})
test('缺失、隐藏和素材警告均不允许入场通过',()=>{
 verifyItems({scene,warnings:[]},inventory(scene))
 assert.throws(()=>verifyItems({scene,warnings:['缺失']},[]),/缺失/)
 assert.throws(()=>verifyItems({scene,warnings:[]},[{name:'人乙'}]),/人乙/)
 assert.throws(()=>verifyItems({scene:{items:[{...scene.items[0],visible:false}]},warnings:[]},[{name:'操作工'}]),/操作工/)
})
test('相同任务重新规划保留已选资产，描述变化自动重查',()=>{
 const before=[{...jobs[0],asset:'worker',checked:false}]
 assert.equal(mergePlan(before,jobs)[0].asset,'worker')
 assert.equal(mergePlan(before,[{...jobs[0],detail:'新造型'}])[0].asset,undefined)
})
test('新窗口不把中断的工作当成进行中，优先展示本岗位',()=>{
 const a=teamContext({steps:{1:{role:'设备',phase:'已核验'},2:{role:'场景',phase:'进行中'}},owner:'one',complete:false},'场景','two')
 assert.deepEqual(a.map(x=>x.phase),['待核对','已核验'])
})
test('参考帧分析去重，失败后可重新请求',async()=>{
 let calls=0
 const f=sharePending(x=>x,async x=>{calls++;if(x===0)throw Error('failed');return x})
 assert.deepEqual(await Promise.all([f(1),f(1),f(2)]),[1,1,2]);assert.equal(calls,2)
 await assert.rejects(f(0));await assert.rejects(f(0));assert.equal(calls,4)
})
test('文稿按含义选择事件，字幕与镜头总时长一致',()=>{
 const p=planLocal({mode:'auto',script:'龙门铣床现场。手套接触刀柄。工人绕轴旋转。安全帽飞离。同伴赶来。'},[],scene)
 assert.equal(p.mode,'mill')
 assert.ok(p.cuts.find(x=>x.badge==='安全帽脱离'))
 assert.equal(p.cues.at(-1)[1],p.count)
 assert.equal(p.cuts.reduce((n,c)=>n+c.count,0),p.count)
 assert.deepEqual(p.size,[1080,1920])
})
test('无关题材不套用旧事故镜头，空工作区不自动调用模型',()=>{
 const input={mode:'auto',script:'仓库货架上的包装箱掉落。'}
 assert.equal(workshopMatch(input.script),false)
 assert.equal(planLocal(input,[],scene).mode,'scene')
 assert.throws(()=>planLocal(input,[],{items:[]}),/启用模型/)
 assert.throws(()=>planLocal({...input,mode:'mill'},[],scene),/不匹配/)
 assert.throws(()=>validatedSet({items:[{type:'model',src:'any.glb'}]}),/无效/)
})
test('后台互斥与中断恢复，错误不会登记成片',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'team-auto-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const call=(op,data={})=>shot(dir,process.cwd(),{},{op,...data})
 const {id}=await call('autofilm',{confirmed:true,mode:'mill',script:'无关文稿'})
 await new Promise(r=>setTimeout(r,5))
 const st=await call('status')
 assert.equal(st.job.id,id)
 assert.match(st.job.error,/不匹配/)
 assert.deepEqual(st.state.outputs,[])
 const path=join(dir,'镜头制作','自动制作记录.json')
 writeFileSync(path,JSON.stringify({id,running:true}))
 assert.match(lastAuto(dir).error,/重启/)
})
test('V6 工作区映射与模板校验',()=>{
 const sample=JSON.parse(readFileSync('motion/library/V5.json'))
 const p=planLocal({mode:'sample'},sample,scene)
 assert.equal(p.count,2838);assert.equal(p.cues.at(-1)[1],2838)
 assert.equal(inventory(scene)[0].kind,'人物')
})
test('仅检查不能启动任务、读模型或生成制作目录',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'team-check-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 await assert.rejects(shot(dir,process.cwd(),{},{op:'preflight',mode:'auto',script:'货架倒塌，纸箱落地。'}),/启用模型/)
 await assert.rejects(shot(dir,process.cwd(),{},{op:'preflight',mode:'new',script:'货架倒塌，纸箱落地。',useModel:true}),/配置模型/)
 assert.deepEqual((await import('node:fs')).readdirSync(dir),[])
})
test('重试不能沿用未再次授权的模型，拒绝时保留上次制作单',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'team-retry-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const call=(op,data={})=>shot(dir,process.cwd(),{},{op,...data})
 const {id}=await call('autofilm',{mode:'new',useModel:true,script:'货架倒塌，纸箱落地。',confirmed:true})
 await new Promise(r=>setTimeout(r,10))
 await assert.rejects(call('autofilm',{resume:id,confirmed:true}),/勾选/)
 assert.equal(lastAuto(dir).id,id)
 assert.equal(lastAuto(dir).useModel,true)
 assert.deepEqual((await call('status')).state.outputs,[])
})
