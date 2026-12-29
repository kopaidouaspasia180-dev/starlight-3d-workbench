// Build with node desktop/build.mjs /path/to/new-output. No project files, tokens or browser data in the bundle.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve, basename } from 'node:path'
import { cpSync, renameSync, existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, chmodSync } from 'node:fs'
import { build as buildWeb } from 'vite'
const here = import.meta.dirname
const root = dirname(here)
const require = createRequire(import.meta.url)
const tools = process.env.DESKTOP_TOOLS || join(here,'node_modules')
const { build, Platform, Arch } = require(join(tools,'electron-builder'))
const editor = join(root, 'opensource/playcanvas-editor')
const esbuild = require(existsSync(join(tools,'esbuild/package.json')) && require(join(tools,'esbuild/package.json')).version === '0.28.1'
  ? join(tools,'esbuild') : join(editor,'node_modules/esbuild'))
const dist = join(tools,'electron/dist')
const electronVersion = readFileSync(join(dist,'version'),'utf8').trim()
if (electronVersion !== '45.6.1') throw Error('Require Electron 45.6.1')
const productName = '星际思维 3D 工作台'
const version = '1.9.0-beta.4'
const out = resolve(process.argv[2] || join(here,'build-' + Date.now()))
const code = join(out,'app')
const runtime = join(out,'runtime')
const web = join(runtime,'web')
const licenses = join(runtime,'licenses')
if (existsSync(out)) throw Error('请选择新的打包目录')
for (const dir of [code,licenses,join(runtime,'plan')]) mkdirSync(dir,{recursive:true})
writeFileSync(join(code,'package.json'),JSON.stringify({name:'starlight3d',version,productName,main:'main.cjs',description:productName,author:'星际思维'}))
cpSync(join(root,'motion'),join(runtime,'motion'),{recursive:true,filter:p=>!p.includes('__pycache__') && basename(p)!=='studio'})
execFileSync('swiftc',['-target','arm64-apple-macosx14.0','-module-cache-path',join(out,'modules'),'-O',join(root,'motion/Pose.swift'),'-o',join(runtime,'motion/pose')])
execFileSync('swiftc',['-target','arm64-apple-macosx14.0','-module-cache-path',join(out,'modules'),'-O',join(root,'motion/Studio.swift'),'-o',join(runtime,'motion/studio')])
cpSync(join(here,'main.cjs'),join(code,'main.cjs'))
const refine=process.env.STARLIGHT_REFINEMENT_DIR || join(out,'refine-stage')
if(!process.env.STARLIGHT_REFINEMENT_DIR)execFileSync(process.execPath,[join(here,'local/build.mjs'),refine,'--resources-only'],{stdio:'inherit'})
const embedded=join(code,'refine'),ui=join(runtime,'refine-ui')
mkdirSync(embedded);mkdirSync(ui)
for(const file of ['main.cjs','preload.cjs'])cpSync(join(here,'local',file),join(embedded,file))
cpSync(join(refine,'app/engine.mjs'),join(embedded,'engine.mjs'))
for(const file of ['workspace-preload.cjs','refinement.cjs','check-refinement.cjs'])cpSync(join(here,file),join(code,file))
cpSync(join(refine,'motion'),join(runtime,'refine-motion'),{recursive:true})
for(const file of ['studio.css','studio.js','motion.js','motion.css','free.css','mark.png','example.png'])cpSync(join(refine,'app',file),join(ui,file))
writeFileSync(join(ui,'index.html'),readFileSync(join(refine,'app/index.html'),'utf8').replace('<img src="mark.png" alt=""><b>星际思维 3D 工作台</b>',''))
// Pi eagerly imports shared classes via modules also used by lazy providers. Retain their initializers.
const bundle = await esbuild.build({
  entryPoints:[join(here,'host.mjs')], absWorkingDir:root, platform:'node', target:'node24', bundle:true, format:'esm',
  banner:{js:"import {createRequire as __starlightRequire} from 'node:module'; const require=__starlightRequire(import.meta.url);"},
  outfile:join(code,'host.mjs'), ignoreAnnotations:true, metafile:true, minify:true, legalComments:'eof',
})
process.env.VITE_DESKTOP = '1'
process.env.VITE_PLAYCANVAS_EDITOR_URL = 'http://127.0.0.1:3497/index.html'
await buildWeb({root,envDir:false,publicDir:false,logLevel:'warn',build:{outDir:web,emptyOutDir:false}})
for (const file of ['favicon.svg','starlight-mark-v3.png']) cpSync(join(root,'public',file),join(web,file))
for (const file of ['validate_plan.py','extract_text.py','plan.schema.json']) cpSync(join(root,'plan',file),join(runtime,'plan',file))
// Customer bundles do not redistribute the third-party character toolkit.
// OpenCode 会话框架：随应用附带本机 opencode 可执行文件（serve 子进程）。
const opencodeBin = process.env.OPENCODE_BIN || join(root,'node_modules/@opencode/cli-darwin-arm64/bin/opencode')
if (!existsSync(opencodeBin)) throw Error('缺少 OpenCode 可执行文件：' + opencodeBin)
mkdirSync(join(runtime,'opencode'),{recursive:true})
cpSync(opencodeBin,join(runtime,'opencode','opencode'))
chmodSync(join(runtime,'opencode','opencode'),0o755)
cpSync(join(root,'node_modules/@opencode/cli/package.json'),join(licenses,'OpenCode-cli-package.json'))
cpSync(join(editor,'dist'),join(runtime,'editor'),{recursive:true,filter:p=>!p.endsWith('.map') && !basename(p).startsWith('.')})
const entry = join(runtime,'editor/js/editor.js')
const source = readFileSync(entry,'utf8')
const patched = source.replace('["http://127.0.0.1:5173", "http://localhost:5173"]','["http://127.0.0.1:5197"]')
if (source === patched) throw Error('请检查 PlayCanvas 父页面授权列表')
writeFileSync(entry,patched)
cpSync(join(editor,'LICENSE'),join(licenses,'PlayCanvas-Editor.txt'))
cpSync(join(here,'Pi-LICENSE'),join(licenses,'Pi.txt'))
for (const file of ['LICENSE','LICENSES.chromium.html']) cpSync(join(dist,file),join(licenses,'Electron-' + file))
const deps = new Set(['react','react-dom','scheduler','lucide-react','three','@fontsource/noto-sans-sc'])
for (const key of Object.keys(bundle.metafile.inputs)) {
  if (key.includes('node_modules/')) deps.add(key.split('node_modules/').pop().match(/^(@[^/]+\/)?[^/]+/)[0])
}
function notice(path,name) {
  if (!existsSync(path)) return
  for (const file of readdirSync(path).filter(k=>/^(licen[cs]e|notice|copying|third_party_notices)(\.(txt|md|html))?$/i.test(k))) {
    cpSync(join(path,file),join(licenses,name.replaceAll('/','-') + '-' + file),{recursive:true})
  }
}
for (const dep of deps) notice(join(root,'node_modules',dep),dep)
const editorPkg = require(join(editor,'package.json'))
for (const dep of [...Object.keys(editorPkg.dependencies||{}),'playcanvas','monaco-editor']) notice(join(editor,'node_modules',dep),dep)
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
await build({
  targets:Platform.MAC.createTarget('dir',Arch.arm64), projectDir:code, publish:'never',
  config:{appId:'sale.stardust.starlight3d',productName,electronVersion,electronDist:copied,asar:true,npmRebuild:false,
    electronFuses:{runAsNode:false,enableNodeOptionsEnvironmentVariable:false,enableNodeCliInspectArguments:false,
      enableEmbeddedAsarIntegrityValidation:true,onlyLoadAppFromAsar:true,grantFileProtocolExtraPrivileges:false},
    executableName:'Starlight3D',directories:{output:join(out,'release')},
    mac:{icon,category:'public.app-category.graphics-design',identity:null},
    extraResources:[{from:runtime,to:'runtime'}],
  },
})
const app = join(out,'release/mac-arm64',productName+'.app')
renameSync(join(out,'release/mac-arm64/Starlight3D.app'),app)
execFileSync('/usr/bin/codesign',['--force','--deep','--sign','-','--timestamp=none',app],{stdio:'inherit'})
execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',app],{stdio:'inherit'})
console.log('Built',app)
