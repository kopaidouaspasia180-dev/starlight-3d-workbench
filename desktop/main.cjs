const { app, BrowserWindow, dialog, Menu, shell, session } = require('electron')
const { randomBytes, createHash } = require('node:crypto')
const { execFile } = require('node:child_process')
const { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } = require('node:fs')
const { dirname, join, isAbsolute } = require('node:path')
const { parseEnv } = require('node:util')

const name = '星际思维 3D 工作台'
const diagnostic=process.argv.includes('--check-refinement')
if(diagnostic){
 const root=require('node:fs').mkdtempSync(join(app.getPath('temp'),'starlight-check-'))
 for(const key of ['home','documents','appData','userData','sessionData'])app.setPath(key,root)
}
const home = app.getPath('home')
const dataDir = join(app.getPath('appData'), 'Starlight3D')
const prefs = join(dataDir, 'project-next.json')
const origin = diagnostic?'http://127.0.0.1:25197':'http://127.0.0.1:5197'
const characterPage = 'http://127.0.0.1:5173/app/'
app.setName(name)
app.setPath('userData', dataDir)
process.env.PATH = [join(home,'.local/bin'),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin','/usr/sbin','/sbin',process.env.PATH].join(':')
let win, projectRoot, stop, profile, modelFile, config
const fail = message => dialog.showErrorBox(name, message)
const openRefinement = () => {
  show()
  if(!win)return
  const w=win
  const activate=()=>w.webContents.send('refinement-open')
  if(w.webContents.isLoadingMainFrame())w.webContents.once('did-finish-load',activate)
  else activate()
}
async function choose() {
  const {filePaths} = await dialog.showOpenDialog({
    title:'选择工作台工程目录', message:'选择 starlight-3d-workbench 文件夹。将使用该目录的本机模型配置和上一级的工程素材。请只打开可信工程。',
    properties:['openDirectory'],
  })
  const dir = filePaths[0]
  if (!dir) return
  if (!existsSync(join(dir,'.env.local')) && !existsSync(join(dir,'plan/plan.schema.json'))) {
    return fail('所选目录没有工作台配置或方案结构文件。')
  }
  const {response} = await dialog.showMessageBox({message:'切换工程并重新启动？',detail:'请先结束正在运行的任务。\n' + dir, buttons:['取消','重新启动'], defaultId:0, cancelId:0})
  if (response === 1) {
    writeFileSync(prefs, JSON.stringify({projectRoot:dir}), {mode:0o600})
    app.relaunch()
    app.quit()
  }
}
function readModel(file) {
  const env = existsSync(file) ? parseEnv(readFileSync(file,'utf8')) : {}
  // 本机工具路径（语音转写等）不属于敏感信息，透传给宿主进程。
  for (const key of ['STARLIGHT_UE_EDITOR','STARLIGHT_UE_PROJECT','STARLIGHT_IMAGE_BASE_URL','STARLIGHT_IMAGE_API_KEY','STARLIGHT_IMAGE_MODEL','STARLIGHT_BLENDER_BIN','STARLIGHT_WHISPER_MODEL','STARLIGHT_WHISPER_BIN','STARLIGHT_FFMPEG','STARLIGHT_FUNASR_PY','STARLIGHT_FUNASR_MODEL','STARLIGHT_FUNASR_HOME']) {
    if (env[key]) process.env[key] = env[key]
  }
  const baseUrl = (env.STARLIGHT_LLM_BASE_URL || '').trim().replace(/\/+$/, '')
  const model = env.STARLIGHT_LLM_MODEL || 'swe-2-flash-medium'
  return {baseUrl:baseUrl || 'http://127.0.0.1:8091/v1',apiKey:env.STARLIGHT_LLM_API_KEY || '',model:baseUrl ? model : ''}
}
function endpoint(value) {
  const u = new URL(value.baseUrl)
  const local = ['localhost','127.0.0.1'].includes(u.hostname)
  if (!value.model || u.username || u.password || u.search || u.hash ||
    !(u.protocol === 'https:' || (u.protocol === 'http:' && local)) ||
    (!local && !value.apiKey)) throw Error('invalid')
  return u.origin
}
async function modelSettings() {
  const {response} = await dialog.showMessageBox({
    message:'星尘智能体 · 模型配置',
    detail:(config.model ? '已配置模型（'+config.model+'）' : '尚未配置模型') +
      '\n\n选择可信的 .env.local 文件。工作台只记录路径，不复制密钥。发送任务时，网关会收到对话和任务所需的工程信息。',
    buttons:['完成','选择配置文件…','使用工程默认配置'],defaultId:0,cancelId:0,
  })
  if (!response) return
  const file = response === 2 ? join(projectRoot,'.env.local') :
    (await dialog.showOpenDialog({title:'选择星尘模型配置',properties:['openFile','showHiddenFiles']})).filePaths[0]
  if (!file) return
  endpoint(readModel(file))
  const ok = await dialog.showMessageBox({message:'确认使用所选模型配置并重启？',detail:'请先完成运行中的任务。',buttons:['取消','确认并重启'],cancelId:0,defaultId:0})
  if (ok.response === 1) {
    writeFileSync(modelFile,JSON.stringify({file}),{mode:0o600})
    app.relaunch()
    app.quit()
  }
}
function show() {
  if (!profile) return
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return }
  const w = win = new BrowserWindow({
    width: 1480, height: 950, minWidth: 1080, minHeight: 700,
    title: name, backgroundColor:'#f7f8fa', show:false,
    webPreferences:{preload:join(__dirname,"workspace-preload.cjs"),session:profile, nodeIntegration:false, contextIsolation:true, sandbox:true, webviewTag:false},
  })
  require('./refinement.cjs')(w,origin)
  w.webContents.on('render-process-gone', (_event, info) => {
    if (info.reason === 'clean-exit' || w.isDestroyed()) return
    dialog.showMessageBox({message:'工作台窗口意外关闭',detail:'重新载入将恢复本机记录。请核查未完成任务的结果。',buttons:['关闭','重新载入'],defaultId:1})
      .then(({response})=>{ if (!w.isDestroyed()) response ? w.reload() : w.close() })
  })
  w.webContents.on('did-create-window', child => {
    child.webContents.setWindowOpenHandler(() => ({action:'deny'}))
    child.webContents.on('will-navigate',(event,url) => {
      if (new URL(url).origin !== 'http://127.0.0.1:3497') event.preventDefault()
    })
  })
  w.webContents.setWindowOpenHandler(({url}) => {
    if (new URL(url).origin === 'http://127.0.0.1:3497') {
      return {action:'allow',overrideBrowserWindowOptions:{webPreferences:{session:profile,sandbox:true,contextIsolation:true,nodeIntegration:false}}}
    }
    if (url === characterPage) execFile('/usr/bin/open',['-a','Google Chrome',url], err => {
      if (err) fail('请检查 Google Chrome 是否已安装。')
    })
    return {action:'deny'}
  })
  w.webContents.on('will-navigate', (ev,url) => { if (new URL(url).origin !== origin) ev.preventDefault() })
  w.once('ready-to-show', () => w.show())
  w.on('closed', () => { if (win === w) win = null })
  let loaded=false
  w.webContents.once('did-finish-load',()=>{loaded=true})
  const retry=setTimeout(()=>{if(!w.isDestroyed()&&!loaded&&w.webContents.isLoadingMainFrame())w.reload()},18000)
  w.once('closed',()=>clearTimeout(retry))
  w.loadURL(origin + '/').catch(e => { if(!w.isDestroyed() && e.code!=='ERR_ABORTED')fail('工作台未能打开，请退出应用后重新启动。') })
}
async function boot() {
  mkdirSync(dataDir,{recursive:true,mode:0o700})
  if (existsSync(prefs)) {
    projectRoot = JSON.parse(readFileSync(prefs,'utf8')).projectRoot
    if (!isAbsolute(projectRoot) || !existsSync(projectRoot) || !statSync(projectRoot).isDirectory()) {
      await choose()
      app.quit()
      return
    }
  } else {
    projectRoot = join(app.getPath('documents'),name,'starlight-3d-workbench')
    mkdirSync(projectRoot,{recursive:true})
    writeFileSync(prefs, JSON.stringify({projectRoot}), {flag:'wx', mode:0o600})
  }
  const projectId = createHash('sha256').update(projectRoot).digest('hex').slice(0,20)
  modelFile = join(dataDir,'model-' + projectId + '.json')
  try {
    const settings = existsSync(modelFile) ? JSON.parse(readFileSync(modelFile,'utf8')).file : join(projectRoot,'.env.local')
    config = readModel(settings)
    endpoint(config)
  } catch { config = {baseUrl:'http://127.0.0.1:8091/v1',apiKey:'',model:''} }
  config.pickFolder = async () => {
    const { filePaths } = await dialog.showOpenDialog({
      title: '添加工作区', message: '请选择可信文件夹。智能体将在这里工作，移除工作区会保留原文件。',
      properties: ['openDirectory', 'createDirectory'],
    })
    return filePaths[0]
  }
  const token = randomBytes(32).toString('hex')
  const resources = join(process.resourcesPath, 'runtime')
  const { start } = await import('./host.mjs')
  stop = await start({projectRoot, resources, config, token, diagnostic})
  profile = session.fromPartition('persist:workbench-' + projectId)
  profile.setPermissionRequestHandler((_web,_perm,callback) => callback(false))
  profile.setPermissionCheckHandler(() => false)
  profile.webRequest.onBeforeSendHeaders({urls:[origin + '/*']}, (d,cb) => {
    if (new URL(d.url).origin === origin) d.requestHeaders['X-Starlight-Desktop'] = token
    cb({requestHeaders:d.requestHeaders})
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:name, submenu:[{role:'about',label:'关于' + name},{type:'separator'},
      {label:'模型设置…',accelerator:'Cmd+,',click:()=>modelSettings().catch(()=>fail('配置无效。请检查模型地址、模型名称和密钥，远程网关须使用 HTTPS。'))},
      {type:'separator'},{role:'hide',label:'隐藏工作台'},{role:'hideOthers',label:'隐藏其他应用'},{role:'unhide',label:'全部显示'},{type:'separator'},{role:'quit',label:'退出工作台'}]},
    {label:'工程',submenu:[
      {label:'核对版本、工程和模型',click:()=>dialog.showMessageBox({message:name+' '+app.getVersion(),detail:['工程 '+projectRoot,'程序 '+process.resourcesPath,'模型 '+(config.model||'未配置')].join('\n')})},
      {label:'在访达中查看素材目录',accelerator:'Cmd+Shift+O', click:()=>shell.openPath(dirname(projectRoot))},
      {label:'切换工作台工程…',click:()=>choose().catch(()=>fail('工程目录无法访问。'))},
      {type:'separator'},{role:'close',label:'关闭窗口'}]},
    {label:'精修',submenu:[{label:'打开人物与场景精修工作台',accelerator:'Cmd+Shift+R',click:openRefinement}]},
    {label:'编辑',submenu:[{role:'undo',label:'撤销'},{role:'redo',label:'重做'},{type:'separator'},{role:'cut',label:'剪切'},{role:'copy',label:'复制'},{role:'paste',label:'粘贴'},{role:'selectAll',label:'全选'}]},
    {label:'显示',submenu:[{role:'reload',label:'重新载入'},{role:'resetZoom',label:'实际大小'},{role:'zoomIn',label:'放大'},{role:'zoomOut',label:'缩小'},{role:'togglefullscreen',label:'切换全屏'}]},
    {label:'窗口',submenu:[{role:'minimize',label:'最小化'},{role:'zoom',label:'缩放'},{label:'显示工作台',click:show}]},
    {label:'帮助',submenu:[{label:'第三方许可',click:()=>shell.openPath(join(resources,'licenses'))}]},
  ]))
  show()
  if(diagnostic){
    await require('./check-refinement.cjs')(win)
    stop()
    app.exit(0)
  }
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', show)
  app.on('activate', show)
  app.on('window-all-closed', () => {})
  app.on('before-quit', () => stop?.())
  app.whenReady().then(boot).catch(e => {
    if(diagnostic){ console.error(e); app.exit(1); return }
    console.error('Startup:', e.code || e.name, e.message.split('\n')[0].slice(0,140))
    fail(e.code === 'EADDRINUSE' ? '本机端口 5197 或 3497 正在使用，请关闭占用程序后重新打开。' : '启动失败，请检查工程配置和应用资源。')
    app.quit()
  })
}
