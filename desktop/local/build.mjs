// Offline edition. Allowlist the local engine and the case's own outputs.
import {checkBundle} from './check-bundle.mjs'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {join,resolve,basename} from 'node:path'
import {existsSync,readFileSync,writeFileSync,mkdirSync,renameSync,cpSync} from 'node:fs'
const require=createRequire(import.meta.url)
const {build,Platform,Arch}=require('electron-builder')
const here=import.meta.dirname,root=resolve(here,'../..'),web=join(root,'public')
const out=resolve(process.argv[2]||join(here,'build-'+Date.now()))
if(existsSync(out))throw Error('请选择新的输出目录')
const code=join(out,'app'),runtime=join(out,'motion'),dist=resolve(here,'../node_modules/electron/dist')
const electronVersion=readFileSync(join(dist,'version'),'utf8').trim()
const productName='星际思维 3D 工作台 · 本地制作'
mkdirSync(code,{recursive:true})
mkdirSync(join(runtime,'library'),{recursive:true})
for(const n of ['main.cjs','preload.cjs','index.html','studio.js','studio.css','motion.css','free.css','example.png','使用说明.md'])cpSync(join(here,n),join(code,n))
writeFileSync(join(code,'index.html'),readFileSync(join(here,'index.html'),'utf8').replace('<!--free-->',readFileSync(join(here,'free.html'),'utf8')))
cpSync(join(web,'starlight-mark-v3.png'),join(code,'mark.png'))
const action=join(runtime,'action')
mkdirSync(action)
cpSync(join(here,'act_bake.py'),join(runtime,'act_bake.py'))
cpSync(join(root,'node_modules/three/LICENSE'),join(runtime,'Three-LICENSE'))
const take=process.env.STARLIGHT_ACTION_TAKE||resolve(root,'motion/library/rigid-take.blend')
cpSync(take,join(action,'base.blend'))
execFileSync(process.env.STARLIGHT_BLENDER_BIN||'/Applications/Blender.app/Contents/MacOS/Blender',['-b','--factory-startup','--disable-autoexec',take,'--python-exit-code','1','-P',join(here,'scene_pack.py'),'--',action],{stdio:'inherit'})
await require('esbuild').build({entryPoints:[join(here,'motion-ui.mjs')],bundle:true,format:'iife',platform:'browser',outfile:join(code,'motion.js'),minify:true})
const result=await require('esbuild').build({entryPoints:[join(here,'engine.mjs')],platform:'node',target:'node24',format:'esm',bundle:true,metafile:true,outfile:join(code,'engine.mjs')})
if(Object.keys(result.metafile.inputs).some(p=>/opensource|charakuru|node_modules/i.test(p)))throw Error('发现非本地制作依赖')
writeFileSync(join(out,'sources.json'),JSON.stringify(Object.keys(result.metafile.inputs),null,2))
writeFileSync(join(code,'package.json'),JSON.stringify({name:'starlight-local',productName,version:'1.9.0-beta.4',description:productName,author:'星际思维',main:'main.cjs'}))
for(const n of ['finish.py','quality.py','lift_lesson.py','lift_output.py','lift_movie.py','lift_set.py','lift_mcp.py','lift_guard.py','lift_cast.py','lift_exchange.py','lift_unreal.py','lift_replay.py','library/lift-zh.wav'])cpSync(join(root,'motion',n),join(runtime,n))
execFileSync(process.env.STARLIGHT_BLENDER_BIN||'/Applications/Blender.app/Contents/MacOS/Blender',['-b','--factory-startup','--disable-autoexec',join(root,'motion/library/workshop.blend'),'--python-exit-code','1','-P',join(here,'prepare.py'),'--',join(runtime,'library/workshop.blend')],{stdio:'inherit'})
execFileSync('swiftc',['-target','arm64-apple-macosx14.0','-O',join(root,'motion/Studio.swift'),'-o',join(runtime,'studio')])
execFileSync('swiftc',['-target','arm64-apple-macosx14.0','-O',join(here,'Pose.swift'),'-o',join(runtime,'pose')])
execFileSync('swiftc',['-target','arm64-apple-macosx14.0','-O',join(here,'Foreground.swift'),'-o',join(runtime,'foreground')])
execFileSync('swiftc',['-target','arm64-apple-macosx14.0','-O',join(here,'Media.swift'),'-o',join(runtime,'media')])
if(process.argv.includes('--resources-only')){
 console.log('Refinement resources ready',out)
 process.exit(0)
}
const icon = join(out,'Starlight.icns')
if (process.env.STARLIGHT_ICNS) cpSync(process.env.STARLIGHT_ICNS, icon)
else {
  const iconset = join(out,'Starlight.iconset')
  mkdirSync(iconset)
  for (const size of [16,32,128,256,512]) for (const scale of [1,2]) {
    const side = String(size * scale)
    execFileSync('/usr/bin/sips',['-z',side,side,join(web,'starlight-mark-v3.png'),'--out',join(iconset,'icon_'+size+'x'+size+(scale===1?'':'@2x')+'.png')])
  }
  execFileSync('/usr/bin/iconutil',['-c','icns',iconset,'-o',icon])
}
const copied = join(out,'electron')
execFileSync('/usr/bin/ditto',[dist,copied])
// Keep Electron's sample app out of the shipping bundle.
renameSync(join(copied, 'Electron.app/Contents/Resources/default_app.asar'), join(out,'electron-sample.asar'))
for(const name of ['LICENSE','LICENSES.chromium.html'])cpSync(join(dist,name),join(runtime,name))
await build({
  targets:Platform.MAC.createTarget('dir',Arch.arm64), projectDir:code, publish:'never',
  config:{appId:'sale.stardust.starlight3d.local',productName,electronVersion,electronDist:copied,asar:true,npmRebuild:false,
    electronFuses:{runAsNode:false,enableNodeOptionsEnvironmentVariable:false,enableNodeCliInspectArguments:false,
      // Electron's ASAR file loader needs this fuse. main.cjs denies every
      // request except the bundled UI and validated project previews.
      enableEmbeddedAsarIntegrityValidation:true,onlyLoadAppFromAsar:true,grantFileProtocolExtraPrivileges:true},
    executableName:'StarlightLocal',directories:{output:join(out,'release')},
    mac:{icon,category:'public.app-category.graphics-design',identity:null},
    extraResources:[{from:runtime,to:'motion'}],
  },
})
const app = join(out,'release/mac-arm64',productName+'.app')
renameSync(join(out,'release/mac-arm64/StarlightLocal.app'),app)
execFileSync('/usr/bin/codesign',['--force','--deep','--sign','-','--timestamp=none',app],{stdio:'inherit'})
checkBundle(app)
console.log('Built',app)
