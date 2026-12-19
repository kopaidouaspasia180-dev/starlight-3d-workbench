import { once } from 'node:events'
import { mkdir, mkdtemp, cp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { fixture } from '../scripts/pi-fixture.mjs'
const out = resolve(process.argv[2])
const sandbox = await mkdtemp(join(out,'accept-'))
const projectRoot = join(sandbox,'workbench')
process.env.CHARAKURU_DATA_DIR = join(sandbox,'characters')
await mkdir(projectRoot)
await cp(join(import.meta.dirname,'../plan'),join(projectRoot,'plan'),{recursive:true})
const {start} = await import(pathToFileURL(join(out,'app/host.mjs')))
const {server,requests} = fixture()
server.listen(0,'127.0.0.1')
await once(server,'listening')
const config = {baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',model:'fixture',apiKey:'fixture'}
const base = 'http://127.0.0.1:5197'
const token = 'local-test'
const stop = await start({resources:join(out,'runtime'),projectRoot,config,token})
try {
  assert.equal((await fetch(base+'/api/agent/health')).status,403)
  const headers = {'X-Starlight-Desktop':token,'Content-Type':'application/json'}
  assert.equal((await fetch(base+'/api/agent/health',{headers:{...headers,origin:'http://untrusted.invalid'}})).status,403)
  const plan = await (await fetch(base+'/api/plan',{headers})).json()
  const post = async (url,data) => (await fetch(base + url,{method:'POST',headers,body:JSON.stringify(data)})).json()
  assert.ok((await post('/api/plan/validate',plan)).ok)
  for (const [message,checks] of [['draft',[true,true,false,true,true]],['build',[false,true,true]]]) {
    const out = await post('/api/agent/agent',{message})
    console.log(message, out.status, out.steps?.map(s=>s.tool),out.error)
    assert.equal(out.status,'completed',JSON.stringify(out).slice(0,480))
    assert.deepEqual(out.steps.map(s=>s.ok),checks)
    if(message==='build') {
      const content=await readFile(join(sandbox,'08_设备模型',out.file))
      assert.equal(content.toString('ascii',0,4),'glTF')
    }
  }
  console.log('PASS, all simulated model responses from localhost:',requests.length)
} finally {
  stop()
  server.closeAllConnections()
  server.close()
}
