import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, realpathSync, writeFileSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { workspaceStore } from '../server/workspaces.ts'
import { beginSceneTurn, finishSceneTurn, sceneSnapshot, placeAsset, changeItem, createSceneGateway } from '../server/scene.ts'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Box3 } from 'three'

function setup(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'scene-test-')))
  t.after(() => rmSync(base,{recursive:true,force:true}))
  const project = join(base, 'project')
  mkdirSync(project)
  const store = workspaceStore(project)
  const first=store.create('车间一')
  const direct=store.root('direct:two')
  return { base,project,first,direct,dir:first.path }
}
function block(items,remove=[]) { return '```starlight-scene\n'+JSON.stringify({items,remove})+'\n```' }
const pillar={id:'post',type:'box',name:'柱子',position:[0,1,0],size:[0.3,2,0.3]}
function triangle() {
  const vertices=Buffer.from(new Float32Array([0,0,0,2,0,0,0,3,0]).buffer)
  const data=JSON.stringify({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[2,3,0]}],bufferViews:[{buffer:0,byteLength:36}],buffers:[{byteLength:36}]})
  const json=Buffer.from(data.padEnd(Math.ceil(data.length/4)*4))
  const header=Buffer.alloc(20),bin=Buffer.alloc(8)
  header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+36,8)
  header.writeUInt32LE(json.length,12);header.write('JSON',16)
  bin.writeUInt32LE(36);bin.write('BIN\0',4)
  return Buffer.concat([header,json,bin,vertices])
}
test('直接对话与工作区隔离，增改隐藏、冲突保护、删除与刷新恢复', t=>{
  const {dir,direct}=setup(t)
  finishSceneTurn(beginSceneTurn(dir),block([pillar]))
  const before=sceneSnapshot(dir)
  assert.equal(sceneSnapshot(direct).scene.items.length,0)
  const turn=beginSceneTurn(dir,'post')
  changeItem(dir,{revision:before.revision,id:'post',key:'position',axis:0,value:4})
  assert.throws(()=>changeItem(dir,{revision:before.revision,id:'post',key:'visible',value:false}),/变化/)
  assert.throws(()=>finishSceneTurn(turn,block([pillar])),/更新/)
  assert.equal(sceneSnapshot(dir).scene.items[0].position[0],4)
  changeItem(dir,{revision:sceneSnapshot(dir).revision,id:'post',key:'visible',value:false})
  assert.equal(sceneSnapshot(dir).scene.items[0].visible,false)
  finishSceneTurn(beginSceneTurn(dir),block([],['post']))
  assert.equal(sceneSnapshot(dir).scene.items.length,0)
})
test('智能体直接保存优先，错误 JSON 与越界文件保持原样',t=>{
  const {dir,direct}=setup(t)
  const turn=beginSceneTurn(dir)
  const file=join(dir,'scene.json')
  writeFileSync(file,JSON.stringify({items:[pillar]}))
  assert.equal(finishSceneTurn(turn,'ok').count,1)
  writeFileSync(file,'{')
  assert.throws(()=>sceneSnapshot(dir))
  assert.equal(readFileSync(file,'utf8'),'{')
  symlinkSync(file,join(direct,'scene.json'))
  assert.throws(()=>beginSceneTurn(direct))
})
test('只导出 GLB 时自动进场，过滤历史资产、上传素材，替换模型可识别', t=>{
  const {dir}=setup(t)
  writeFileSync(join(dir,'old.glb'),triangle())
  const turn=beginSceneTurn(dir)
  mkdirSync(join(dir,'uploads'))
  writeFileSync(join(dir,'uploads/ref.glb'),triangle())
  writeFileSync(join(dir,'设备.glb'),triangle())
  assert.equal(finishSceneTurn(turn,'已导出').count,1)
  const snap=sceneSnapshot(dir)
  assert.equal(snap.scene.items[0].src,'设备.glb')
  writeFileSync(join(dir,'设备.glb'),Buffer.alloc(12))
  assert.notEqual(sceneSnapshot(dir).models,snap.models)
})
test('设备和资产库入场去重，真实 GLB 可由 Three.js 解码，路由按项目隔离',async t=>{
  const {project,base,first,dir}=setup(t)
  mkdirSync(join(base,'08_设备模型'))
  writeFileSync(join(base,'08_设备模型','测试.glb'),triangle())
  for(let i=0;i<2;i++)placeAsset(project,first.id,'device:测试.glb')
  const {scene}=sceneSnapshot(dir)
  assert.equal(scene.items.length,1)
  const bytes=readFileSync(join(dir,scene.items[0].src))
  const gltf=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'')
  assert.equal(new Box3().setFromObject(gltf.scene).max.y,3)
  let handler
  createSceneGateway(project).configureServer({middlewares:{use:(_,fn)=>handler=fn}})
  async function request(url,origin='http://localhost'){
    const res={writeHead(code){this.code=code},end(json){this.data=JSON.parse(json)}}
    await handler({method:'GET',headers:{host:'localhost',origin},url},res)
    return res
  }
  assert.equal((await request('/current?workspace='+first.id)).data.scene.items.length,1)
  assert.equal((await request('/current?workspace=direct:two')).data.scene.items.length,0)
  assert.equal((await request('/current')).code,400)
  assert.equal((await request('/current?workspace='+first.id,'https://bad.invalid')).code,403)
  assert.notEqual((await request('/asset?workspace='+first.id+'&path=../test.glb')).code,200)
})
