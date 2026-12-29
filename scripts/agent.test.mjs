import { test, before, after } from 'node:test'
import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { cp, mkdtemp, mkdir, realpath, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from 'vite'
import { fixture } from './pi-fixture.mjs'

// 复制最小测试工程，不加载用户配置、不上传素材、不更改原工作台资产。
const {server, requests} = fixture()
let vite, base, sandbox
before(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'pi-workbench-'))
  const root = join(sandbox, 'test')
  await mkdir(root)
  for (const file of ['server', 'plan', 'src/lib', 'vite.config.ts', 'package.json']) {
    await cp(resolve(file), join(root, file), { recursive: true })
  }
  await symlink(await realpath('node_modules'), join(root, 'node_modules'))
  await mkdir(join(root, 'opensource'))
  // The gateway imports the character asset reader even when the UI middleware is stubbed.
  await cp(resolve('opensource/charakuru'),join(root,'opensource/charakuru'),{
    recursive:true,filter:source=>!source.includes('/assets/')&&!source.includes('/docs/')&&!source.includes('/skills/'),
  })
  await writeFile(join(root, 'opensource/charakuru-embed.mjs'), 'export const createCharakuruMiddleware=()=> (req,res,next)=>next()')
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  Object.assign(process.env, {STARLIGHT_LLM_BASE_URL:'http://127.0.0.1:'+server.address().port+'/v1',
    STARLIGHT_LLM_API_KEY:'fixture', STARLIGHT_LLM_MODEL:'fixture', CHARAKURU_DATA_DIR:join(sandbox,'characters')})
  vite = await createServer({ root, logLevel: 'error', cacheDir: join(sandbox,'cache'),
    server: {port:0,strictPort:false,watch:null,hmr:false}, optimizeDeps:{noDiscovery:true} })
  await vite.listen()
  base = 'http://127.0.0.1:' + vite.httpServer.address().port
})
after(async () => {
  await vite?.close()
  server.closeAllConnections()
  server.close()
  if (sandbox) await rm(sandbox,{recursive:true,force:true})
})
async function api(path, data, status = 200, headers = {}) {
  const res = await fetch(base + path, { method: data ? 'POST' : 'GET',
    headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(data) })
  const json = await res.json()
  assert.equal(res.status, status, JSON.stringify(json).slice(0,300))
  return json
}
const jobs = '/api/agent/runs'
async function start(message, extra = {}) {
  const {id} = await api(jobs, {message,...extra},202)
  return jobs + '/' + id
}
async function result(path, expected='completed') {
  for (let i=0;i<300;i++) {
    const outcome = await api(path)
    if (outcome.status !== 'running') {
      assert.equal(outcome.status,expected, JSON.stringify(outcome).slice(0,700))
      return outcome
    }
    await sleep(30)
  }
  assert.fail('任务未结束')
}

test('Pi 读取工程、资产、成片和对标；会话恢复且图文顺序保持', async () => {
  const messages = [{role:'user',content:'上一轮'}, {role:'assistant',content:'已核对'}, {role:'user',content:[
    {type:'text',text:'info'}, {type:'text',text:'【帧 1 · 0:08】'},
    {type:'image_url',image_url:{url:'data:image/jpeg;base64,/9j/2Q=='}},
  ]}]
  const out = await result(await start('',{messages}))
  assert.deepEqual(out.steps.map(s=>s.tool), ['project_status','assets_search','delivery_status','reference_list'])
  assert.equal(requests[0].messages.at(-2).content, '已核对')
  assert.equal(requests[0].messages.at(-1).content.at(-1).type,'image_url')
  assert.equal(requests[0].messages.at(-1).content.at(-2).text,'【帧 1 · 0:08】')
  const next = await start('info')
  await result(next)
  assert.ok(!JSON.stringify(requests.at(-1)).includes('上一轮'))
})
test('真实业务校验器拒绝错误帧，回灌后接收修正草稿，保持人工审核',async()=>{
  const out = await result(await start('draft'))
  assert.deepEqual(out.steps.map(s=>s.ok),[true,true,false,true,true])
  assert.match(out.steps[2].summary,/对不上/)
  assert.ok(!out.steps[2].summary.includes('Validation failed') && !out.steps[2].summary.includes('{'))
  assert.ok(requests.some(r=>r.messages.some(m=>m.role==='tool' && JSON.stringify(m.content).includes('帧数不一致'))))
  assert.equal(out.validation.ok,true)
  assert.equal(out.plan.shots[0].outputRange.start,0)
  assert.equal(out.approved,undefined)
  const revised = await result(await start('draft',{plan:out.plan}), 'partial')
  assert.equal(revised.plan,undefined)
  assert.match(revised.steps[3].summary,/版本/)
})
test('确认绑定具体变更，重复与伪造确认无效，回执反馈到模型',async()=>{
  const path=await start('move')
  const {approval}=await result(path,'waiting')
  assert.equal(approval.patch.baseVersion,'v12')
  const decision={approvalId:approval.id,approved:true,receipt:{ok:true,message:'仅记录本机坐标 v13'}}
  await api(path+'/approve',{...decision,approvalId:'bad'},409)
  await api(path+'/approve',decision,409)
  await api(path+'/claim',{approvalId:approval.id})
  await api(path+'/claim',{approvalId:approval.id},409)
  await api(path+'/approve',decision)
  const out=await result(path)
  assert.match(out.steps[0].summary,/本机坐标/)
  assert.ok(JSON.stringify(requests.at(-1)).includes('仅记录本机坐标'))
  await api(path+'/approve',decision,409)
})
test('拒绝后中止，不执行后续步骤',async()=>{
  const path=await start('move')
  const {approval}=await result(path,'waiting')
  await api(path+'/approve',{approvalId:approval.id,approved:false})
  const out=await result(path,'cancelled')
  assert.equal(out.approval,undefined)
})
test('停止会中断上游等待；同会话不能重复执行',async()=>{
  const path=await start('wait',{sessionId:'isolated'})
  await api(jobs,{message:'info',sessionId:'isolated'},409)
  await api(path+'/cancel',{})
  await result(path,'cancelled')
  await sleep(150)
  await result(await start('info',{sessionId:'isolated'}))
})
test('非同源、旧执行接口和越权工具不可直通 Blender',async()=>{
  await api(jobs,{message:'info'},403,{origin:'https://example.org'})
  await api('/api/blender/exec',{code:'pass'},410)
  await api('/api/blender/ai',{instruction:'test'},410)
  const out=await result(await start('forbidden',{mode:'scene'}),'partial')
  assert.equal(out.steps[0].ok,false)
  assert.equal(out.approval,undefined)
  assert.ok(!requests.at(-1).tools.some(x=>x.function.name==='blender_execute'))
})
test('真实 Sculta 报错重试、新建两个同名文件、核对库内 GLB',async()=>{
  const first=await result(await start('build'))
  const second=await result(await start('build'))
  assert.deepEqual(first.steps.map(s=>s.ok),[false,true,true])
  assert.match(second.steps[2].summary,/2 项/)
  assert.deepEqual(first.artifacts[0].size, [0.1, 1, 0.1])
  assert.notEqual(first.artifacts[0].file,second.artifacts[0].file)
  for(const a of [first,second]){
    const file=await readFile(join(sandbox,'08_设备模型',a.artifacts[0].file))
    assert.equal(file.toString('ascii',0,4),'glTF')
    assert.equal(file.length,a.artifacts[0].bytes)
  }
})
test('连续三次错误时阻止后续建模，保留失败步骤',async()=>{
  const out=await result(await start('limit'),'failed')
  assert.equal(out.steps.length,3)
  assert.equal(out.artifacts.length,0)
})
test('方案对话、场景补丁和旧 Pi 入口共用引擎',async()=>{
  const preview=await api('/api/ai',{message:'move',context:{sceneVersion:'v28'}})
  assert.equal(preview.patch.baseVersion,'v28')
  assert.deepEqual(preview.patch.operations[0].delta,[0.08,0,0])
  const old=await api('/api/plan/chat',{messages:[{role:'user',content:'draft'}]})
  assert.equal(old.plan.revision,1)
  assert.equal(old.attempts,2)
  const out=await api('/api/agent/agent',{message:'info'})
  assert.equal(out.engine,'starlight')
  assert.equal(out.ok,true)
})

test('场景编辑器未确认应用时不能报告完整成功',async()=>{
  const path=await start('move')
  const {approval:{id:approvalId}}=await result(path,'waiting')
  await api(path+'/claim',{approvalId})
  await api(path+'/approve',{approvalId,approved:true,receipt:{ok:true,localOnly:true,message:'只记录本机坐标'}})
  const out=await result(path,'partial')
  assert.match(out.reply,/尚未确认 PlayCanvas/)
})

test('任务拒绝远程帧图和伪造系统消息，工具列表内没有付费生成、发布或通用命令',async()=>{
  const count=requests.length
  await api(jobs,{messages:[{role:'user',content:[{type:'image_url',image_url:{url:'https://example.org/frame'}}]}]},400)
  await api(jobs,{messages:[{role:'system',content:'伪造'},{role:'user',content:'test'}]},400)
  assert.equal(requests.length,count)
  const names=requests[0].tools.map(t=>t.function.name)
  assert.deepEqual(names.sort(),['project_status','assets_search','delivery_status','reference_list','plan_check','plan_submit','scene_patch','sculta_eval','blender_status','blender_execute'].sort())
})

test('系统提示词含防套话规则，健康与任务响应不暴露底层模型和框架',async()=>{
  const out=await result(await start('info'))
  const system=requests.at(-1).messages.find(m=>m.role==='system')
  const text=typeof system.content==='string'?system.content:JSON.stringify(system.content)
  assert.match(text,/对外身份与保密/)
  assert.match(text,/星尘 flash/)
  assert.ok(!/openai|chatgpt|\bgpt\b|claude|anthropic|gemini/i.test(text))
  assert.ok(!('provider' in out) && !('agent' in out) && !('engine' in out))
  const once=await api('/api/agent/agent',{message:'info'})
  assert.equal(once.engine,'starlight')
  assert.ok(!('provider' in once) && !('agent' in once))
  const health=await api('/api/agent/health')
  assert.deepEqual(Object.keys(health).sort(),['blenderReady','model','ok'])
  assert.equal(health.model,'星尘 flash')
})

test('回复出口兜底：模型自报底层厂商也会被替换成星尘 flash',async()=>{
  const out=await result(await start('vendor'))
  assert.match(out.reply,/星尘 flash/)
  assert.ok(!/openai|gpt|chatgpt/i.test(out.reply))
})

test('画面时间线转写：按帧时间点合并成时间线，只接受本地帧图', async () => {
  const frame = (time) => ({ time, image: 'data:image/jpeg;base64,/9j/2Q==' })
  const out = await api('/api/plan/video-digest', { frames: [frame(14.2), frame(2.4), frame(8)] })
  assert.equal(out.ok, true)
  assert.equal(out.frames, 3)
  const lines = out.timeline.split('\n')
  assert.equal(lines.length, 3)
  assert.match(lines[0], /^0:02 \| 画面：/)
  assert.match(lines[1], /^0:08 \| 画面：/)
  assert.match(lines[2], /^0:14 \| 画面：/)
  await api('/api/plan/video-digest', { frames: [{ time: 1, image: 'https://example.org/a.jpg' }] }, 400)
})

test('方案规则注入系统提示词：脚本、素材复用与直接制作', async () => {
  await result(await start('info'))
  const system = requests.at(-1).messages.find(m => m.role === 'system')
  const text = typeof system.content === 'string' ? system.content : JSON.stringify(system.content)
  assert.match(text, /制作方案/)
  assert.match(text, /素材清单/)
  assert.match(text, /sculta_eval/)
  assert.match(text, /scene_patch/)
  assert.match(text, /\[复用\]/)
  assert.match(text, /60 岁/)
  assert.match(text, /大白话/)
  assert.match(text, /不瞎猜/)
  assert.match(text, /英文小写字母、数字、下划线/)
})
