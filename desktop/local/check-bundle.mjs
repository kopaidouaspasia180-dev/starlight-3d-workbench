// Exercise the installed Electron file loader. Unpacking app.asar misses fuse failures.
import {execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {copyFileSync,mkdirSync,mkdtempSync,realpathSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

export function checkBundle(app,still,movie){
 const bin=join(app,'Contents/MacOS/StarlightLocal')
 const root=realpathSync(mkdtempSync(join(tmpdir(),'starlight-ui-')))
 execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',app])
 for(const [kind,file] of [['empty',null],['image',still],['video',movie]]){
  if(kind!=='empty'&&!file)continue
  const home=join(root,kind)
  const docs=join(home,'Documents')
  mkdirSync(docs,{recursive:true})
  mkdirSync(join(home,'Library/Application Support'),{recursive:true})
  const project=join(docs,'星际思维 3D 工作台','本地制作','镜头制作')
  if(file){
   const dest=join(project,'1798395930095-ec183967')
   mkdirSync(dest,{recursive:true})
   copyFileSync(file,dest+(kind==='image'?'.jpg':'.mp4'))
  }
  const stdout=execFileSync(bin,['--check-local-ui'],{encoding:'utf8',timeout:60000,killSignal:'SIGKILL',
   env:{HOME:home,CFFIXED_USER_HOME:home,PATH:'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',TMPDIR:tmpdir()}})
  assert.ok(existsSync(project),'测试目录未隔离')
  assert.ok(stdout.includes('LOCAL_UI_OK '+kind),'打包版启动检查失败 '+kind)
  console.log('LOCAL_UI_OK',kind)
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(!process.argv[2])throw Error('需要 .app 路径，可附加工作台试渲 JPG、成片 MP4')
 checkBundle(resolve(process.argv[2]),process.argv[3],process.argv[4])
}
