import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {readSrt,narration,resolveText} from '../server/editorial.ts'
import {makeOrder} from '../src/lib/filmIntent.ts'
import {preflight} from '../server/autopilot.ts'
const root=join(process.cwd(),'motion')
const srt=readFileSync(join(root,'library/approved.srt'),'utf8')
const file=(name,text)=>({file:{name},result:{ok:true,text,truncated:false}})
const scene={scene:{items:[]}}
function check(t,input){
 const dir=mkdtempSync(join(tmpdir(),'film-check-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 return preflight(dir,root,{},input,scene)
}
test('制作单和旁白分离，验收要求不朗读',()=>{
 assert.equal(narration('# 制作单\n## 旁白\n第一句。\n第二句。\n## 画面\n不要念\n旁白：第三句。\n音效：砰'),'第一句。\n第二句。\n第三句。')
 assert.throws(()=>narration('制作单\n- 见成片字幕.srt\n- 必须拍清'),/旁白/)
})
test('定时旁白与原轨逐句核对，包括无声间隙',t=>{
 const c=check(t,makeOrder('',[file('单独上传.srt',srt)]))
 assert.equal(c.mode,'mill');assert.equal(c.cues,26);assert.equal(c.seconds,56.76)
 assert.equal(c.plan.cues[12][0]-c.plan.cues[11][1],12)
 assert.equal(c.locked,true);assert.equal(c.plan.art,true)
 assert.equal(c.plan.cuts.reduce((n,b)=>n+b.count,0),2838)
 assert.ok(c.badges.includes('安全帽脱离'))
})
test('同名改稿不可回退到样片，附加字幕不被拼接',t=>{
 const input=makeOrder('',[file('车间事故制作单.md','制作单 已修改 见成片字幕.srt'),file('成片字幕.srt',srt.replace('盯住这只手','注意机床'))])
 const changed=check(t,input)
 assert.equal(changed.locked,false);assert.equal(changed.plan.art,false);assert.equal(changed.plan.keepPicture,true)
 const c=resolveText(process.cwd(),root,input)
 assert.equal(c.approved,false);assert.match(c.script,/注意机床/);assert.doesNotMatch(c.script,/制作单/)
 assert.throws(()=>resolveText(process.cwd(),root,{script:input.script}),/SRT/)
})
test('乱序、重叠与重复附件在制作前拦截',()=>{
 assert.throws(()=>readSrt(srt.replace('00:00:01,160 -->','00:00:01,000 -->'),50),/重叠/)
 assert.throws(()=>readSrt(srt.replace('00:00:01,160','00:61:01,160'),50),/时间/)
 assert.throws(()=>makeOrder('',[file('a.srt',srt),file('b.srt',srt)]),/只选/)
})
test('同一句多动作可覆盖，修改文稿更新签名',t=>{
 const s='龙门铣床启动。手套接触刀柄，人被卷入，安全帽甩飞。工人摔落。同伴跑来。'
 const c=check(t,makeOrder(s,[]))
 assert.deepEqual(c.badges,['作业现场','接触细节','卷入过程','安全帽脱离','脱离与落点','人员反应'])
 assert.notEqual(c.signature,check(t,makeOrder(s.replace('启动','运转'),[])).signature)
 assert.equal(c.locked,false)
})
test('新题材不使用铣床或静止场景代替事故',t=>{
 assert.throws(()=>check(t,makeOrder('仓库货架上的箱子掉落。',[])),/启用模型/)
 assert.throws(()=>check(t,makeOrder('龙门铣床卷入之后发生火灾。',[])),/缺少/)
})
test('切换对话时不沿用上一版回执，工作区岗位记录保留', async t=>{
 const {conversationReports,reportKey}=await import('../src/lib/dispatch.ts')
 const {filmKey}=await import('../src/lib/filmIntent.ts')
 const store=new Map()
 global.localStorage={getItem:k=>store.get(k)||null}
 t.after(()=>delete global.localStorage)
 store.set(reportKey('甲'),JSON.stringify([{role:'制片',task:'对话制作',status:'旧回执'},{role:'人物',task:'工人',status:'已建模'}]))
 for(const [k,n] of [['one',26],['two',4]])store.set(filmKey('甲',k)+':job',JSON.stringify({id:'10-'+k,automatic:true,result:{note:n+'句'}}))
 assert.deepEqual(conversationReports('甲','one').map(r=>r.status),['26句','已建模'])
 assert.deepEqual(conversationReports('甲','two').map(r=>r.status),['4句','已建模'])
 assert.deepEqual(conversationReports('甲',null).map(r=>r.status),['已建模'])
})
