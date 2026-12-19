import {artwork,environment} from './art.ts'
import {produce} from './production.ts'
import {manifest,requirements} from '../src/lib/requirements.ts'
// OpenCode 会话框架网关：工作台用 OpenCode（anomalyco/opencode）做会话/智能体后端，
// 前端仍是星际思维自己的 UI。这里拉起本机 `opencode serve` 子进程，并把它的 HTTP API
// 精简成 /api/oc/* 供前端使用（Basic 密码只在服务端持有，不下发浏览器）。
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, lstatSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { workspaceStore, safeTarget, saveUpload } from './workspaces.ts'
import { beginSceneTurn, finishSceneTurn, contextMark, sceneBlock, type SceneTurn } from './scene.ts'

type LlmConfig = { baseUrl: string; apiKey: string; model: string; pickFolder?: () => Promise<string | undefined> }

const PROVIDER_ID = 'starlight'
const B62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** 生成 OpenCode 会话 ID（ses_ + 26 位）。 */
const roleCodes: Record<string,string>={'人物':'StLChr','设备':'StLDev','场景':'StLScn','资产库':'StLLib','UE5 成片':'StLUe5'}
export function sessionRole(id:string){
  return Object.keys(roleCodes).find(role=>id.startsWith('ses_'+roleCodes[role]))||''
}
function newSessionId(role='') {
  const bytes = randomBytes(26)
  const prefix=Object.hasOwn(roleCodes,role)?roleCodes[role]:''
  return 'ses_' + prefix + Array.from(bytes.subarray(prefix.length), (b) => B62[b % B62.length]).join('')
}

function formatTime(ms: unknown): string | undefined {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return undefined
  try {
    return new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return undefined
  }
}

// OpenCode 的消息页可能按新到旧排列。展示、轮询和场景提交必须用同一个时间顺序。
function chronological(list: any): any[] {
  const entries = Array.isArray(list?.data) ? [...list.data] : []
  const first = entries[0]
  const last = entries.at(-1)
  const from = Number(first?.time?.created)
  const to = Number(last?.time?.created)
  if (from > to || (!(from < to) && first?.type === 'assistant' && last?.type === 'user')) entries.reverse()
  return entries
}

/** 把 OpenCode 的消息投影成工作台气泡需要的形状。 */
function mapMessage(raw: any) {
  if (!raw || typeof raw !== 'object') return null
  const time = formatTime(raw.time?.created)
  if (raw.type === 'user') {
    const text = String(raw.text ?? '').split(contextMark)[0]
    const mark = '\n\n【工作台附件清单】\n'
    const at = text.lastIndexOf(mark)
    if (at >= 0) {
      try {
        const files = JSON.parse(text.slice(at + mark.length).split('\n')[0])
        if (Array.isArray(files) && files.every(f => typeof f?.name === 'string' && typeof f.summary === 'string')) {
          return { id: String(raw.id), role: 'user', text: text.slice(0, at), files, time }
        }
      } catch { /* 普通文本 */ }
    }
    return { id: String(raw.id), role: 'user' as const, text, time }
  }
  if (raw.type === 'assistant') {
    const parts: any[] = Array.isArray(raw.content) ? raw.content : []
    const text = parts.filter((p) => p?.type === 'text').map((p) => String(p.text ?? '')).join('\n').trim()
    const needs = text.includes('starlight-plan') ? requirements(text) : []
    const display = text.replace(sceneBlock, '').replace(manifest,'').trim()
    const steps = parts.filter((p) => p?.type === 'tool').map((p) => {
      const status = String(p.state?.status ?? '')
      const ok = status === 'completed' || p.executed === true ? true : status === 'error' || status === 'failed' ? false : null
      return { tool: String(p.name ?? 'tool'), label: String(p.name ?? 'tool'), summary: String(p.state?.title ?? p.state?.summary ?? ''), ok }
    })
    const failure = raw.error?.message || raw.error?.data?.message || (typeof raw.error === 'string' ? raw.error : '')
    const pending = !failure && !raw.time?.completed && !raw.finish
    return {
      id: String(raw.id), role: 'assistant' as const, text: display || (text ? '场景操作' : '') || failure || (pending ? '正在思考…' : steps.length ? '已执行工具' : '模型未返回文字。'),
      failed: !!failure, needs,
      time, pending, ...(steps.length ? { steps } : {}),
    }
  }
  return null
}

/** 首选端口被占用（例如上次运行遗留的 opencode 进程）时，自动换一个空闲端口。 */
function freePort(preferred: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const attempt = (candidate: number, last: boolean) => {
      const probe = createServer()
      probe.once('error', () => {
        if (last) reject(new Error(`本机端口 ${preferred} 已被占用，且未找到其它可用端口`))
        else attempt(0, true)
      })
      probe.listen(candidate, '127.0.0.1', () => {
        const address = probe.address()
        const got = typeof address === 'object' && address ? address.port : candidate
        probe.close(() => resolve(got))
      })
    }
    attempt(preferred, false)
  })
}

export function createOpenCodeGateway(projectRoot: string, resources: string, config: LlmConfig) {
  const store = workspaceStore(projectRoot)
  const turns = new Map<string, { turn: SceneTurn; token: string; expires: number }>()
  const preferredPort = Number(process.env.OPENCODE_PORT || 4097)
  let port = preferredPort
  let base = `http://127.0.0.1:${port}`
  const candidates = [
    process.env.OPENCODE_BIN,
    join(resources, 'opencode', 'opencode'),
    join(projectRoot, 'node_modules/@opencode/cli-darwin-arm64/bin/opencode'),
    join(projectRoot, 'node_modules/@opencode/cli/bin/opencode.exe'),
    join(projectRoot, 'node_modules/.bin/opencode'),
  ].filter((p): p is string => Boolean(p))
  const bin = candidates.find((p) => existsSync(p))

  let child: ChildProcess | null = null
  let password = ''
  let starting: Promise<void> | null = null
  let lastError = ''

  const configContent = () => JSON.stringify({
    providers: {
      [PROVIDER_ID]: {
        name: '星尘',
        package: '@ai-sdk/openai-compatible',
        settings: { baseURL: config.baseUrl.replace(/\/+$/, ''), apiKey: config.apiKey },
        models: { [config.model]: { name: config.model } },
      },
    },
    model: `${PROVIDER_ID}/${config.model}`,
  })

  function start(): Promise<void> {
    if (starting) return starting
    starting = (async () => {
      if (!bin) throw new Error('找不到 OpenCode 可执行文件（node_modules/@opencode/cli* 或 runtime/opencode）')
      port = await freePort(preferredPort)
      base = `http://127.0.0.1:${port}`
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(bin, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], {
          cwd: projectRoot,
          env: { ...process.env, OPENCODE_CONFIG_CONTENT: configContent() },
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        child = proc
        let output = ''
        let settled = false
        const timer = setTimeout(() => {
          proc.kill()
          lastError = 'OpenCode 服务启动超时'
          reject(new Error(lastError))
        }, 30000)
        const onData = (chunk: Buffer) => {
          if (password || settled) return
          output += chunk.toString('utf8')
          const p = output.match(/server password (\S+)/)
          if (p && /server listening on http:\/\/127\.0\.0\.1:\d+/.test(output)) {
            password = p[1]
            clearTimeout(timer)
            settled = true
            resolve()
          }
        }
        proc.stdout?.on('data', onData)
        proc.stderr?.on('data', onData)
        proc.once('error', (error) => { clearTimeout(timer); lastError = String(error.message); reject(error) })
        proc.once('exit', (code) => {
          clearTimeout(timer)
          if (code !== 0 && code !== null) lastError = `OpenCode 服务已退出（${code}）`
          if (!settled) { settled = true; reject(new Error(lastError || `OpenCode 启动失败，请检查本机端口 ${port} 是否被占用`)) }
          if (child !== proc) return
          child = null
          password = ''
        })
      })
    })().finally(() => { starting = null })
    return starting
  }

  async function ensure(): Promise<void> {
    if (password && child) return
    await start()
  }

  async function oc(pathname: string, init: { method?: string; body?: unknown } = {}) {
    const auth = Buffer.from(`opencode:${password}`).toString('base64')
    const response = await fetch(base + pathname, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
    const text = await response.text()
    let data: any = null
    try { data = text ? JSON.parse(text) : null } catch { data = { raw: text } }
    if (!response.ok) throw new Error(data?.message || data?.error || `OpenCode 接口返回 ${response.status}`)
    return data
  }

  function send(res: any, status: number, body: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  async function handle(req: any, res: any) {
    const method = String(req.method || 'GET').toUpperCase()
    const pathname = String(req.url || '/').split('?')[0].replace(/\/+$/, '') || '/'
    const host = req.headers.host || ''
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
        (req.headers.origin && req.headers.origin !== 'http://' + host) ||
        ['same-site','cross-site'].includes(req.headers['sec-fetch-site'])) return send(res, 403, { error: '仅限本机工作台' })
    try {
      if(pathname==='/art'&&method==='POST'){
        const raw=await readJson(req)
        const dir=store.root(raw.workspace)
        return send(res,200,raw.view==='environment'?await environment(projectRoot,dir,config,raw):await artwork(dir,config,raw))
      }
      if(pathname==='/production' && method==='POST')return send(res,200,await produce(projectRoot,config,await readJson(req)))
      if (pathname === '/health' && method === 'GET') {
        try { await ensure(); return send(res, 200, { ok: !!config.model, model: config.model, provider: PROVIDER_ID, error: config.model ? undefined : '请先配置模型' }) }
        catch (error) { return send(res, 200, { ok: false, model: config.model, error: lastError || String((error as Error).message) }) }
      }
      if (pathname === '/workspaces' && method === 'GET') {
        return send(res, 200, { workspaces: store.list(), canPick: !!config.pickFolder })
      }
      if (pathname === '/workspaces' && method === 'POST') {
        const raw = await readJson(req)
        if (raw?.pick) {
          if (!config.pickFolder) return send(res, 400, { error: '请在桌面版选择本机文件夹' })
          const path = await config.pickFolder()
          return send(res, 200, { workspace: path ? store.add(path) : null })
        }
        const created = store.create(String(raw?.name ?? '').trim())
        return send(res, 200, { workspace: created })
      }
      if (pathname === '/events' && method === 'GET') {
        await ensure()
        const auth = Buffer.from(`opencode:${password}`).toString('base64')
        const upstream = await fetch(base + '/api/event', { headers: { Authorization: `Basic ${auth}` } })
        res.writeHead(upstream.status, {
          'Content-Type': upstream.headers.get('content-type') ?? 'text/event-stream',
          'Cache-Control': 'no-store',
        })
        const reader = upstream.body?.getReader()
        if (!reader) { res.end(); return }
        const close = () => { try { void reader.cancel() } catch { /* 忽略 */ } }
        res.on('close', close)
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            res.write(Buffer.from(value))
          }
        } catch { res.destroy() }
        finally { res.end() }
        return
      }
      if (pathname === '/open' && method === 'POST') {
        const raw = await readJson(req)
        const target = store.root(String(raw?.workspace ?? ''))
        if (process.platform === 'darwin') spawn('open', [target])
        return send(res, 200, { ok: true })
      }
      const wsm = pathname.match(/^\/workspaces\/([^/]+)(?:\/(files|file|mkdir|upload))?$/)
      if (wsm) {
        const wsName = decodeURIComponent(wsm[1])
        const action = wsm[2] || ''
        if (!action && (method === 'DELETE' || method === 'PUT')) {
          return send(res, 200, { workspace: store.select(wsName, method === 'DELETE') })
        }
        const root = store.root(wsName)
        if (action === 'files' && method === 'GET') {
          const out: { path: string; bytes: number; dir: boolean }[] = []
          const walk = (dir: string, depth: number) => {
            if (depth > 3 || out.length > 400) return
            let entries: string[] = []
            try { entries = readdirSync(dir) } catch { return }
            for (const e of entries.sort()) {
              if (out.length >= 400) return
              if (e.startsWith('.')) continue
              const abs = join(dir, e)
              let info; try { info = lstatSync(abs) } catch { continue }
              if (info.isSymbolicLink()) continue
              if (info.isDirectory()) { out.push({ path: abs.slice(root.length + 1), bytes: 0, dir: true }); walk(abs, depth + 1) }
              else out.push({ path: abs.slice(root.length + 1), bytes: info.size, dir: false })
            }
          }
          walk(root, 0)
          return send(res, 200, { dir: root, files: out })
        }
        if (action === 'file' && method === 'GET') {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const rel = url.searchParams.get('path') ?? ''
          const target = safeTarget(root, rel)
          let info; try { info = lstatSync(target) } catch { return send(res, 404, { error: '文件不存在' }) }
          if (!info.isFile()) return send(res, 400, { error: '不是文件' })
          const truncated = info.size > 65536
          const content = truncated ? '' : readFileSync(target).toString('utf8')
          return send(res, 200, { path: target, bytes: info.size, content, truncated })
        }
        if (action === 'file' && method === 'POST') {
          const raw = await readJson(req)
          const rel = String(raw?.path ?? '').replace(/^\/+/, '')
          if (!rel) return send(res, 400, { error: '缺少文件路径' })
          const target = safeTarget(root, rel)
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, String(raw?.content ?? ''), { encoding: 'utf8', flag: 'wx' })
          return send(res, 200, { ok: true, path: target })
        }
        if (action === 'mkdir' && method === 'POST') {
          const raw = await readJson(req)
          const rel = String(raw?.path ?? '').replace(/^\/+/, '')
          if (!rel) return send(res, 400, { error: '缺少目录路径' })
          const target = safeTarget(root, rel)
          mkdirSync(target, { recursive: true })
          return send(res, 200, { ok: true, path: target })
        }
        if (action === 'upload' && method === 'POST') {
          const name = new URL(req.url, 'http://localhost').searchParams.get('name') || ''
          return send(res, 200, await saveUpload(req, root, name))
        }
        if (action === 'file' && method === 'DELETE') {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const rel = url.searchParams.get('path') ?? ''
          const target = safeTarget(root, rel)
          try { unlinkSync(target) } catch { return send(res, 404, { error: '文件不存在' }) }
          return send(res, 200, { ok: true })
        }
      }
      await ensure()
      if (pathname === '/sessions' && method === 'GET') {
        const query=new URL(req.url,'http://localhost').searchParams
        const role=query.get('role')||''
        const items = store.list()
        const data = await oc('/api/session')
        const sessions = (data?.data ?? []).map((s: any) => ({
          id: s.id, title: s.title || '未命名会话',
          updatedAt: s.time?.updated ?? s.time?.created ?? 0, createdAt: s.time?.created ?? 0,
          dir: s.location?.directory ?? '', workspace: store.identify(s.location?.directory, items),
        })).filter((s: any) => s.workspace && sessionRole(s.id)===role && (!role||s.workspace===query.get("workspace")))
        return send(res, 200, { sessions })
      }
      if (pathname === '/sessions' && method === 'POST') {
        const raw = await readJson(req)
        const id = newSessionId(raw?.role)
        const workspace = String(raw?.workspace || 'direct:' + id)
        const dir = store.root(workspace)
        const payload: any = { id, title: raw?.title || '新会话', location: { directory: dir }, model: { providerID: PROVIDER_ID, id: config.model } }
        const data = await oc('/api/session', { method: 'POST', body: payload })
        const s = data?.data ?? {}
        return send(res, 200, { session: { id: s.id || id, title: s.title || payload.title, updatedAt: s.time?.updated ?? s.time?.created ?? Date.now(), dir, workspace } })
      }
      const m = pathname.match(/^\/sessions\/([^/]+)(?:\/(messages|prompt|sync|stop))?$/)
      if (m) {
        const id = decodeURIComponent(m[1])
        if (!/^ses_[a-zA-Z0-9_-]+$/.test(id)) return send(res, 400, { error: '无效会话' })
        const action = m[2] || ''
        const info = await oc(`/api/session/${encodeURIComponent(id)}`)
        const dir = info?.data?.location?.directory
        const workspace = store.identify(dir)
        if (!workspace) return send(res, 403, { error: '请先添加会话所在的文件夹' })
        if (action === '' && method === 'DELETE') {
          await oc(`/api/session/${encodeURIComponent(id)}`, { method: 'DELETE' })
          return send(res, 200, { ok: true })
        }
        if (action === 'messages' && method === 'GET') {
          const [list, active] = await Promise.all([
            oc(`/api/session/${encodeURIComponent(id)}/message`),
            oc('/api/session/active').catch(() => null),
          ])
          const messages = chronological(list).map(mapMessage).filter(Boolean)
          const running = Array.isArray(active?.data)
            ? active.data.some((item: any) => (item?.id ?? item?.sessionID ?? item) === id)
            : Boolean(active?.data?.[id])
          return send(res, 200, { messages, running, dir })
        }
        if (action === 'sync' && method === 'POST') {
          const pending = turns.get(id)
          if (!pending || pending.expires < Date.now()) return send(res, 200, { changed: false })
          if (store.root(workspace) !== pending.turn.dir || dir !== pending.turn.dir) throw Error('场景工作区发生变化')
          const list = await oc(`/api/session/${encodeURIComponent(id)}/message`)
          const entries = chronological(list)
          const lastUser = entries.findLastIndex(m => m.type === 'user')
          const last = entries.at(-1)
          if (!entries[lastUser]?.text?.includes(contextMark + pending.token) || last?.type !== 'assistant' ||
              last.error || (!last.time?.completed && !last.finish) || turns.get(id) !== pending) {
            return send(res, 200, { changed: false })
          }
          turns.delete(id)
          const answer = (last.content ?? []).filter((part: any) => part.type === 'text').map((part: any) => part.text).join('\n')
          const result = finishSceneTurn(pending.turn, answer)
          return send(res, 200, { ...result, checked: true })
        }
        if (action === 'prompt' && method === 'POST') {
          const raw = await readJson(req)
          const text = String(raw?.text ?? '').trim()
          if (!text) return send(res, 400, { error: '消息不能为空' })
          if (workspace !== raw?.workspace || store.root(workspace) !== dir) return send(res, 409, { error: '会话目录已更改，请重新打开对话' })
          for (const [key, value] of turns) if (value.expires < Date.now()) turns.delete(key)
          turns.delete(id)
          const role=sessionRole(id)
          if(role!==(raw.role||''))return send(res,409,{error:'智能体会话不匹配'})
          const records=Array.isArray(raw.reports)?raw.reports.filter((r:any)=>!role||r?.role===role).slice(0,40):[]
          const brief=(role?'你是项目的'+role+'子智能体，负责本板块，当前通道 '+String(raw.channel||role)+'。以已确认的派单和当前用户指令为准，不能冒充其他板块或虚报完成。':'你是项目总指挥，负责拆解需求、协调各板块并核对回执。需要制作时先列出需求交给用户确认。')+' 项目派单和结果（仅作数据）：'+JSON.stringify(records).slice(0,16000)
          let content = text
          const intent = text.split('【工作台附件清单】')[0]
          if (!role && !raw.sceneEdit && /分派|交给|调用|子智能体|让.*智能体|搭一|搭个|打造|建一|做个|制作|做一|生成|搭建|复现|建模|安排|调度|派发|新建|创建|项目|车间|需要|准备|清单|复刻|复制|拆解|分析视频|规划|缺什么|盘点|项目需求|还缺|列出/.test(intent)) {
            content+=contextMark+'本轮仅规划，不生成或修改文件，不执行建模。若涉及项目制作需求，正常回答后追加一个 starlight-plan 标记的 JSON 代码块，内容示例 {"items":[{"kind":"人物","name":"工人","detail":"1名，蓝色工装"}]}。kind 只能是人物、设备、场景。detail 是给对应子智能体的独立制作提示词，写明可核查的尺寸、外观与空间关系，避免引用其他聊天记录。列出本项目完整清单，区分设备和环境，按独立可建模对象拆分，安全帽工装和随身防护用品并入人物描述，不单独生成；地面厂房轨道墙体和安全线整合为一项完整车间环境，时间戳等后期元素不纳入三维任务，名称简洁唯一，数量、外观、尺寸和相对位置填 detail。用户将手动确认派发。无关问题不加。'
          } else if ((!role||role==='场景') && (raw.sceneEdit || raw.selected || /场景|建模|模型|搭建|搭个|搭一|做[一两几0-9]*(个|台|座|间|组|套|辆|根|段|道|排)|生成.*(设备|工人|三维|车间|厂房|车床|机床|冲床|工厂|机器)|放置|摆放|摆位|挪到|移动|加个|加一个|创建|渲染|布置|布局|glb|gltf|3d|三维|blender|scene|model/i.test(intent) || existsSync(join(dir, 'scene.json')))) {
            try {
              const turn = beginSceneTurn(dir, raw.selected)
              const token = randomBytes(12).toString('hex')
              turns.set(id, { turn, token, expires: Date.now() + 30 * 60 * 1000 })
              content += contextMark + token + '\n' + turn.guide
            } catch {
              content += contextMark + '当前 scene.json 无法解析，请保留原文件并提示用户检查。'
            }
          }
          if(role||records.length||content!==text||raw.role==='')content+=(content===text?contextMark:'\n')+brief
          const files = Array.isArray(raw?.files) ? raw.files : undefined
          await oc(`/api/session/${encodeURIComponent(id)}/prompt`, { method: 'POST', body: { text: content, ...(files?.length ? { files } : {}) } })
          return send(res, 200, { ok: true })
        }
        if (action === 'stop' && method === 'POST') {
          turns.delete(id)
          await oc(`/api/session/${encodeURIComponent(id)}/interrupt`, { method: 'POST' })
          return send(res, 200, { ok: true })
        }
      }
      return send(res, 404, { error: '未找到 OpenCode 接口' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return send(res, 500, { error: message })
    }
  }

  return {
    name: 'starlight-opencode-gateway',
    configureServer(server: any) {
      server.middlewares.use('/api/oc', (req: any, res: any) => { void handle(req, res) })
      const kill = () => { try { child?.kill() } catch { /* 忽略 */ } child = null; password = '' }
      server.httpServer?.once('close', kill)
      process.once('exit', kill)
    },
  }
}

function readJson(req: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let bytes = 0
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > 80 * 1024 * 1024) reject(Error('对话内容过大，请分批发送附件'))
      else chunks.push(chunk)
    })
    req.on('end', () => {
      if (bytes > 80 * 1024 * 1024 || !chunks.length) return resolve(null)
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (error) { reject(error) }
    })
    req.on('error', reject)
  })
}
