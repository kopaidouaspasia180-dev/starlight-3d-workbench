import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {actionStudio} from '../desktop/local/action-engine.mjs'
import {at,clean,preset,sequence} from '../desktop/local/motion-model.mjs'

const step={who:'Helper',part:'upper_arm.R',values:[-3,8,6],frame:32,span:10}
const dir=()=>mkdtempSync(join(tmpdir(),'starlight-motion-'))
test('局部调整渐入渐出且只影响所选关节',()=>{
 const rows=sequence([step])
 assert.equal(rows.length,150)
 assert.deepEqual(rows[22],{})
 assert.deepEqual(rows[27],{Helper:{'upper_arm.R':[-1.5,4,3]}})
 assert.deepEqual(rows[32],{Helper:{'upper_arm.R':[-3,8,6]}})
 assert.deepEqual(rows[27],rows[37])
 assert.deepEqual(rows[42],{})
 const sum=at([step,{...step,frame:31,values:[0,22,22]},{...step,frame:33,values:[0,22,22]}],32)
 assert.deepEqual(sum.Helper['upper_arm.R'],[-3,30,30])
})
test('不同人的动作可以叠加，重复项、非法关节和越界输入会被拒绝',()=>{
 assert.equal(Object.keys(at([step,{...step,who:'Supervisor'}],32)).length,2)
 assert.throws(()=>clean([step,step]))
 for(const bad of [{who:'__proto__'},{part:'constructor'},{part:'lower_leg.L'},{values:[0,0,23]},{values:[0,NaN,1]},{frame:150},{frame:-1},{frame:2.5},{span:55}])assert.throws(()=>clean([{...step,...bad}]))
})
test('重开后恢复草稿，输入损坏时保留原件并载入推荐动作',()=>{
 const d=dir(),app=actionStudio(d,d),file=join(d,'人物动作/草稿.json')
 app.save([{...step,apiKey:'ignored'}])
 assert.deepEqual(actionStudio(d,d).init().edits,[step])
 assert.ok(!readFileSync(file,'utf8').includes('ignored'))
 writeFileSync(file,'!')
 const state=actionStudio(d,d).init()
 assert.deepEqual(state.edits,preset())
 assert.match(state.warning,/无法读取/)
 assert.equal(readFileSync(file,'utf8'),'!')
})
test('动作文件只能从项目内指定的版本和资源中读取',()=>{
 const d=dir(),app=actionStudio(d,d)
 assert.throws(()=>app.asset({kind:'55',id:'../'}))
 assert.throws(()=>app.asset({kind:'x',id:'1234567890123-1234abcd'}))
 symlinkSync(dir(),join(d,'人物动作','1234567890123-1234abcd'))
 assert.throws(()=>app.version('1234567890123-1234abcd'))
})
test('修改动作、试渲图、接触记录或工程后不能沿用旧检查导出',()=>{
 const d=dir(),app=actionStudio(d,d),id='1234567890123-1234abcd',edits=[step]
 const hash=x=>createHash('sha256').update(x).digest('hex')
 const put=(n,x)=>writeFileSync(join(d,'人物动作',id,n),x)
 mkdirSync(join(d,'action'));mkdirSync(join(d,'人物动作',id))
 writeFileSync(join(d,'action/base.blend'),'take')
 const report={issues:[],samples:399},images=[55,80,85,93,103,142]
 for(const i of images)put('p'+i+'.png','still')
 put('动作检查.json',JSON.stringify(report))
 put('动作工程.blend','scene')
 put('调整.json',JSON.stringify(edits))
 put('checked.json',JSON.stringify({id,report,reportHash:hash(JSON.stringify(report)),source:hash('take'),hash:hash('scene'),ticket:hash(JSON.stringify({edits:clean(edits),version:1})),proofs:images.map(()=>hash('still'))}))
 assert.deepEqual(app.version(id).edits,edits)
 const run=()=>app.start({id,mode:'export',edits})
 assert.throws(()=>app.start({id,mode:'export',edits:[]}),/修改/)
 put('p55.png','changed');assert.throws(run,/关键画面/)
 put('p55.png','still');put('动作检查.json','{}');assert.throws(run,/检查记录/)
 put('动作检查.json',JSON.stringify(report));put('动作工程.blend','changed');assert.throws(run,/工程/)
})
