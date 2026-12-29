import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Object3D} from 'three'
import {filmStudio,validateFilm} from '../desktop/local/film-engine.mjs'
import {insert,apply,pack} from '../desktop/local/film-track.mjs'
import {follow} from '../desktop/local/retarget.mjs'
test('空白项目可自选时长画幅，重开不串项目',async()=>{
 const d=mkdtempSync(join(tmpdir(),'film-')),a=filmStudio(d,d,x=>x)
 const {p}=await a.create({seconds:7,ratio:'square'})
 const {p:q}=await a.create({seconds:22,ratio:'wide'})
 assert.equal(p.frames,210);assert.equal(q.frames,660);assert.notEqual(p.id,q.id)
 p.title='起重机';a.save(p)
 const b=filmStudio(d,d,x=>x)
 assert.equal(b.open(p.id).p.title,p.title)
 assert.equal(b.open(q.id).p.title,q.title)
 assert.equal(b.list().length,2)
 assert.throws(()=>b.open('../'))
 assert.throws(()=>b.model({pid:p.id,asset:'../'}))
 assert.throws(()=>validateFilm({...p,frames:Infinity}))
 assert.throws(()=>a.start({p,first:0,last:210}))
})
test('移动和关节转动插值，重复记录同一帧会更新',()=>{
 const n=new Object3D(),keys=[pack(n,0)]
 n.position.x=5;insert(keys,pack(n,30))
 n.position.x=2;n.rotation.z=Math.PI/2;insert(keys,pack(n,30))
 assert.equal(keys.length,2);apply(n,keys,15)
 assert.ok(Math.abs(n.position.x-1)<1e-6&&Math.abs(n.rotation.z-Math.PI/4)<1e-6)
})
test('前后两个人时按点击位置跟随，失踪后停止，不能跳到旁人',()=>{
 const person=x=>Array.from({length:15},(_,i)=>[x,i<8?.6:.4,1])
 const rows=Array.from({length:12},(_,i)=>({frame:i*3,people:i<5?[person(.1),person(.8)]:[person(.1)]}))
 const result=follow(rows,[.8,.5],1)
 assert.equal(result.samples.length,5);assert.ok(Math.abs(result.samples[0].pts[2][0]-.8)<1e-9)
 assert.throws(()=>follow(rows,[.5,.1],1),/没有连续识别/)
})
test('空白项目拒绝不存在的原声、跨目录配音及未知导出模式',async()=>{
 const d=mkdtempSync(join(tmpdir(),'film-sound-')),a=filmStudio(d,d,x=>x)
 const {p}=await a.create({seconds:2,ratio:'wide'})
 for(const audio of ['source','voice','other']){
  assert.throws(()=>a.start({p:{...p,voice:'../../elsewhere'},first:0,last:59,audio}),/原声素材/)
  assert.equal(a.busy(),false)
 }
 assert.throws(()=>a.voice({pid:p.id,file:'wrong.mp4'}),/M4A/)
})
test('本地配音跟随项目保存，重开保留素材，不与其他项目共享',{skip:!process.env.TEST_M4A},async()=>{
 const d=mkdtempSync(join(tmpdir(),'film-voice-')),a=filmStudio(d,d,x=>x)
 const {p}=await a.create({seconds:2,ratio:'wide'})
 const {p:q}=await a.create({seconds:2,ratio:'wide'})
 p.voice=a.voice({pid:p.id,file:process.env.TEST_M4A})
 a.save(p)
 const b=filmStudio(d,d,x=>x)
 assert.equal(b.open(p.id).p.voice,p.voice)
 assert.throws(()=>b.start({p:{...q,voice:p.voice},first:0,last:59,audio:'voice'}))
})
