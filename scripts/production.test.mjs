import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync,realpathSync,mkdirSync,readFileSync } from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import {produce} from '../server/production.ts'
import {sceneSnapshot} from '../server/scene.ts'
import {workspaceStore} from '../server/workspaces.ts'
import {requirements} from '../src/lib/requirements.ts'

test('兼容旧对话和结构化清单',()=>{
 const items=requirements('## 最小可行模型清单\n如果要先做一版：\n- 1个工人\n- 1台中央大型加工设备\n- 1组厂房柱子和高窗\n- 地面、安全线、时间戳贴图')
 assert.deepEqual(items.map(i=>i.kind),['人物','设备','场景','场景','场景','设备'])
 assert.equal(requirements('```starlight-plan\n{"items":[{"name":"主角","kind":"人物"}]}\n```')[0].kind,'人物')
})
test('手动确认、角色分工、场景反馈、去重和真实 GLB 复用',async t=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'production-')))
 const project=join(root,'project')
 mkdirSync(project)
 const folder=workspaceStore(project).create('甲')
 const config={baseUrl:'http://mock',model:'mock'}
 const calls=[]
 const old=global.fetch
 t.after(()=>{global.fetch=old;rmSync(root,{recursive:true,force:true})})
 global.fetch=async(_,opts)=>{
  const msgs=JSON.parse(opts.body).messages
  calls.push(msgs[0].content)
  assert.equal(JSON.parse(msgs[1].content).scene.length,calls.length-1)
  return Response.json({choices:[{message:{content:JSON.stringify({origin:[calls.length,0,0],parts:[{shape:'box',size:[1,1,1],position:[0,.5,0],color:'#334499'}]})}}]})
 }
 for(const kind of ['人物','设备','场景']){
  const req={workspace:folder.id,task:{name:kind+'一',kind}}
  await assert.rejects(produce(project,config,req),/确认/)
  req.confirmed=true
  const {asset}=await produce(project,config,req)
  assert.ok((await produce(project,config,req)).existing)
  await produce(project,config,{...req,asset,workspace:'direct:test'})
 }
 assert.equal(new Set(calls).size,3)
 const list=sceneSnapshot(folder.path).scene.items
 assert.equal(list.length,3)
 const bytes=readFileSync(join(folder.path,list[0].src))
 const parsed=await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'')
 assert.ok(parsed.scene.children.length)
})
