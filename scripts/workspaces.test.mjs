import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, mkdirSync, symlinkSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import processes from 'node:child_process'
import net from 'node:net'
import { syncBuiltinESMExports } from 'node:module'
import { workspaceStore, saveUpload, safeTarget } from '../server/workspaces.ts'
import { createOpenCodeGateway } from '../server/opencode.ts'

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'starlight-test-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('工作区独立、同名区分、移除和跨启动恢复', t => {
  const dir = fixture(t)
  const store = workspaceStore(dir)
  assert.deepEqual(store.list(), [])
  const a = store.create('工厂')
  const ext = join(dir,'外部','工厂')
  mkdirSync(ext, {recursive:true})
  const b = store.add(ext)
  assert.notEqual(a.id,b.id)
  assert.equal(store.identify(a.path),a.id)
  store.select(a.id,true)
  assert.throws(() => store.root(a.id))
  assert.equal(store.identify(a.path),undefined)
  const refreshed = workspaceStore(dir)
  assert.equal(refreshed.select(a.id,false).path,a.path)
  assert.equal(refreshed.root(b.id),ext)
  assert.notEqual(store.root('direct:test1'),store.root('direct:test2'))
  assert.equal(store.identify(store.root('direct:test1')),'direct:test1')
})
test('拒绝目录越界和符号链接', t => {
  const dir = fixture(t)
  const store = workspaceStore(dir)
  for (const s of ['..','.','a/b','']) assert.throws(() => store.create(s))
  const {path} = store.create('安全')
  symlinkSync(dir,join(path,'link'))
  for (const s of ['../a','.env','link/file','/etc/passwd','folder/../a']) assert.throws(() => safeTarget(path,s))
  assert.throws(() => store.root('direct:../escape'))
})
test('大于 40 MB 流式上传、并发同名不覆盖、空文件清理', async t => {
  const root = fixture(t)
  const upload = chunks => saveUpload(Object.assign(Readable.from(chunks),{headers:{}}),root,'演示.mp4')
  const [a,b] = await Promise.all([upload(Array(42).fill(Buffer.alloc(1024**2, 7))),upload([Buffer.from('second')])])
  assert.equal(a.bytes,42*1024**2)
  assert.notEqual(a.path,b.path)
  assert.equal(readFileSync(b.path,'utf8'),'second')
  await assert.rejects(upload([]),/文件内容为空/)
  const c=await upload([Buffer.from('third')])
  assert.equal(c.name,'演示 (2).mp4')
})
test('OpenCode 网关并发仅启动一次、会话目录校验、附件历史和权限隔离', async t => {
  const dir = fixture(t)
  const server = new EventEmitter()
  let handler, starts=0
  server.middlewares={use:(_,h)=>handler=h}
  const old = process.env.OPENCODE_BIN
  process.env.OPENCODE_BIN = process.execPath
  const originalNet = net.createServer
  net.createServer = () => Object.assign(new EventEmitter(), {
    listen(port, host, ready) { this.port = port; queueMicrotask(ready) },
    address() { return { port: this.port } },
    close(done) { done() },
  })
  const originalSpawn = processes.spawn
  processes.spawn = () => {
    starts++
    const child = Object.assign(new EventEmitter(),{stdout:new EventEmitter(),kill(){}})
    setImmediate(()=>child.stdout.emit('data',Buffer.from('server password test\nserver listening on http://127.0.0.1:4097')))
    return child
  }
  syncBuiltinESMExports()
  t.after(()=>{
    server.emit('close')
    processes.spawn=originalSpawn
    net.createServer=originalNet
    syncBuiltinESMExports()
    if(old)process.env.OPENCODE_BIN=old
    else delete process.env.OPENCODE_BIN
  })
  const sessions=[]
  let prompt, answer
  t.mock.method(globalThis,'fetch',async (url,init) => {
    const path=new URL(url).pathname
    const body=init?.body && JSON.parse(init.body)
    let data
    if(path==='/api/session' && body){ sessions.push(body);data=body }
    else if(path==='/api/session')data=[...sessions,{id:'ses_random',location:{directory:'/unrelated'}}]
    else if(path.endsWith('/prompt'))prompt=body
    else if(path.endsWith('/message'))data=[{id:'m',type:'user',text:prompt.text}, ...(answer ? [{id:'a',type:'assistant',finish:'stop',content:[{type:'text',text:answer}]}] : [])].reverse()
    else if(path.endsWith('/active'))data={}
    else data=sessions[0]
    return Response.json({data})
  })
  createOpenCodeGateway(dir,dir,{baseUrl:'http://localhost',model:'test',apiKey:''}).configureServer(server)
  function call(url,body,method=body?'POST':'GET',origin='http://localhost') {
    return new Promise(resolve=>{
      const req=Object.assign(Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]),{method,url,headers:{host:'localhost',origin}})
      handler(req,{writeHead(status){this.status=status},end(text){resolve({status:this.status,...JSON.parse(text)})}})
    })
  }
  const {workspace:w}=await call('/workspaces',{name:'测试车间'})
  assert.equal(starts,0)
  await Promise.all([call('/health'),call('/sessions')])
  assert.equal(starts,1)
  const {session}=await call('/sessions',{workspace:w.id,title:'测试'})
  assert.equal(session.dir,w.path)
  assert.equal((await call('/sessions')).sessions.length,1)
  const child=(await call('/sessions',{workspace:w.id,role:'场景',title:'子任务'})).session
  const sceneList='/sessions?role='+encodeURIComponent('场景')+'&workspace='
  assert.deepEqual((await call(sceneList+w.id)).sessions.map(s=>s.id),[child.id])
  assert.equal((await call(sceneList+'other')).sessions.length,0)
  assert.deepEqual((await call('/sessions')).sessions.map(s=>s.id),[session.id])
  const childPath='/sessions/'+child.id+'/prompt'
  assert.equal((await call(childPath,{workspace:w.id,text:'非法混用'})).status,409)
  await call(childPath,{workspace:w.id,role:'场景',sceneEdit:true,text:'检查布局',reports:[{role:'场景',task:'布置走道'},{role:'设备',task:'无关私聊'}]})
  assert.match(prompt.text,/场景子智能体/)
  assert.match(prompt.text,/布置走道/)
  assert.doesNotMatch(prompt.text,/无关私聊/)
  const path='/sessions/'+session.id
  assert.equal((await call(path+'/prompt',{workspace:'other',text:'no'})).status,409)
  const text='分析视频\n\n【工作台附件清单】\n[{"name":"test.mp4","summary":"12 张关键帧","ok":true}]\n原文件：foo'
  assert.equal((await call(path+'/prompt',{workspace:w.id,text})).status,200)
  const {messages}=await call(path+'/messages')
  assert.equal(messages[0].text,'分析视频')
  assert.equal(messages[0].files[0].name,'test.mp4')
  await call(path+'/prompt',{workspace:w.id,text:'交给场景智能体搭一根柱子'})
  assert.match(prompt.text,/starlight-plan/)
  assert.doesNotMatch(prompt.text,/starlight-scene/)
  await call(childPath,{role:'场景',workspace:w.id,sceneEdit:true,text:'在场景里搭一根柱子'})
  assert.match(prompt.text,/starlight-scene/)
  answer='已搭建。\n```starlight-scene\n{"items":[{"id":"post","type":"cylinder","position":[1,1,0],"size":[0.3,2,1]}]}\n```'
  const workerPath='/sessions/'+child.id
  const view = await call(workerPath+'/messages')
  assert.equal(view.messages[0].text,'在场景里搭一根柱子')
  assert.equal(view.messages[1].text,'已搭建。')
  assert.equal((await call(workerPath+'/sync',{})).count,1)
  assert.equal((await call(workerPath+'/sync',{})).changed,false)
  const scenePath=join(w.path,'scene.json')
  assert.equal(JSON.parse(readFileSync(scenePath)).items[0].position[0],1)
  await call(childPath,{role:'场景',workspace:w.id,text:'向右移动两米',selected:'post'})
  assert.match(prompt.text,/当前选中：.*post/)
  answer='```starlight-scene\n{"items":[{"id":"post","position":[3,1,0]}]}\n```'
  assert.equal((await call(workerPath+'/sync',{})).count,1)
  assert.equal(JSON.parse(readFileSync(scenePath)).items[0].position[0],3)
  await call('/workspaces/'+w.id,null,'DELETE')
  assert.equal((await call('/sessions')).sessions.length,0)
  assert.equal((await call(path+'/messages')).status,403)
  await call('/workspaces/'+w.id,null,'PUT')
  assert.equal((await call('/sessions')).sessions.length,1)
  assert.equal((await call('/workspaces',null,'GET','https://untrusted.invalid')).status,403)
})
