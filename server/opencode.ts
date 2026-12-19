// OpenCode 会话框架网关：工作台用 OpenCode（anomalyco/opencode）做会话/智能体后端，
// 前端仍是星际思维自己的 UI。这里拉起本机 `opencode serve` 子进程，并把它的 HTTP API
// 精简成 /api/oc/* 供前端使用（Basic 密码只在服务端持有，不下发浏览器）。
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

type LlmConfig = { baseUrl: string; apiKey: string; model: string }

const PROVIDER_ID = 'starlight'
const B62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** 生成 OpenCode 会话 ID（ses_ + 26 位）。 */
function newSessionId() {
  const bytes = randomBytes(26)
  return 'ses_' + Array.from(bytes, (b) => B62[b % B62.length]).join('')
}

/** 文件夹工作区根目录：<工程>/工作区/<工作区名称>。会话归属于工作区，不再只建会话。 */
function workspaceRootOf(projectRoot: string) {
  return join(projectRoot, '工作区')
}

function safeWorkspaceName(name: string) {
  const cleaned = String(name || '').trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 60)
  return cleaned || '默认工作区'
}

function listWorkspaces(projectRoot: string) {
  const root = workspaceRootOf(projectRoot)
  mkdirSync(root, { recursive: true })
  let names = readdirSync(root).filter((name) => {
    if (name.startsWith('.')) return false
    try { return statSync(join(root, name)).isDirectory() } catch { return false }
  })
  if (!names.includes('默认工作区')) { mkdirSync(join(root, '默认工作区'), { recursive: true }); names = [...names, '默认工作区'] }
  return names.map((name) => {
    const path = join(root, name)
    let updatedAt = 0
    try { updatedAt = statSync(path).mtimeMs } catch { /* 忽略 */ }
    return { name, path, updatedAt }
  }).sort((a, b) => b.updatedAt - a.updatedAt)
}

/** 会话所在目录（老会话可能还在「会话工作区/<会话ID>」，优先读会话真实 location）。 */
function workspaceDir(projectRoot: string) {
  return join(workspaceRootOf(projectRoot), '默认工作区')
}

function safeFileName(name: string) {
  const base = basename(String(name || 'upload.bin')).replace(/[\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120)
  return base || 'upload.bin'
}

function formatTime(ms: unknown): string | undefined {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return undefined
  try {
    return new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return undefined
  }
}

/** 把 OpenCode 的消息投影成工作台气泡需要的形状。 */
function mapMessage(raw: any) {
  if (!raw || typeof raw !== 'object') return null
  const time = formatTime(raw.time?.created)
  if (raw.type === 'user') {
    return { id: String(raw.id), role: 'user' as const, text: String(raw.text ?? ''), time }
  }
  if (raw.type === 'assistant') {
    const parts: any[] = Array.isArray(raw.content) ? raw.content : []
    const text = parts.filter((p) => p?.type === 'text').map((p) => String(p.text ?? '')).join('\n').trim()
    const steps = parts.filter((p) => p?.type === 'tool').map((p) => {
      const status = String(p.state?.status ?? '')
      const ok = status === 'completed' || p.executed === true ? true : status === 'error' || status === 'failed' ? false : null
      return { tool: String(p.name ?? 'tool'), label: String(p.name ?? 'tool'), summary: String(p.state?.title ?? p.state?.summary ?? ''), ok }
    })
    const pending = !raw.time?.completed && !raw.finish
    return {
      id: String(raw.id), role: 'assistant' as const, text: text || (pending ? '正在思考…' : ''),
      time, pending, ...(steps.length ? { steps } : {}),
    }
  }
  return null
}

export function createOpenCodeGateway(projectRoot: string, resources: string, config: LlmConfig) {
  const port = Number(process.env.OPENCODE_PORT || 4097)
  const base = `http://127.0.0.1:${port}`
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
    starting = new Promise<void>((resolve, reject) => {
      if (!bin) {
        reject(new Error('找不到 OpenCode 可执行文件（node_modules/@opencode/cli* 或 runtime/opencode）'))
        return
      }
      const proc = spawn(bin, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], {
        cwd: projectRoot,
        env: { ...process.env, OPENCODE_CONFIG_CONTENT: configContent() },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      child = proc
      let output = ''
      const timer = setTimeout(() => {
        lastError = 'OpenCode 服务启动超时'
        reject(new Error(lastError))
      }, 30000)
      const onData = (chunk: Buffer) => {
        output += chunk.toString('utf8')
        const p = output.match(/server password (\S+)/)
        if (p) password = p[1]
        if (password && /server listening on http:\/\/127\.0\.0\.1:\d+/.test(output)) {
          clearTimeout(timer)
          resolve()
        }
      }
      proc.stdout?.on('data', onData)
      proc.stderr?.on('data', onData)
      proc.once('error', (error) => { clearTimeout(timer); lastError = String(error.message); reject(error) })
      proc.once('exit', (code) => {
        child = null
        starting = null
        password = ''
        if (code !== 0 && code !== null) lastError = `OpenCode 服务已退出（${code}）`
      })
    }).finally(() => { if (password) starting = null })
    return starting
  }

  async function ensure(): Promise<void> {
    if (password && child) return
    starting = null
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
    try {
      if (pathname === '/health' && method === 'GET') {
        try { await ensure(); return send(res, 200, { ok: true, model: config.model, provider: PROVIDER_ID }) }
        catch (error) { return send(res, 200, { ok: false, model: config.model, error: lastError || String((error as Error).message) }) }
      }
      await ensure()

      if (pathname === '/workspaces' && method === 'GET') {
        return send(res, 200, { workspaces: listWorkspaces(projectRoot) })
      }
      if (pathname === '/workspaces' && method === 'POST') {
        const raw = await readJson(req)
        const name = safeWorkspaceName(String(raw?.name ?? ''))
        const path = join(workspaceRootOf(projectRoot), name)
        mkdirSync(path, { recursive: true })
        return send(res, 200, { workspace: { name, path } })
      }
      if (pathname === '/events' && method === 'GET') {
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
        const target = String(raw?.path ?? '')
        const root = workspaceRootOf(projectRoot)
        if (target !== root && !target.startsWith(root + sep)) return send(res, 403, { error: '路径不允许' })
        if (process.platform === 'darwin') spawn('open', [target])
        return send(res, 200, { ok: true })
      }
      const wsm = pathname.match(/^\/workspaces\/([^/]+)(?:\/(files|file|mkdir|upload))?$/)
      if (wsm) {
        const wsName = safeWorkspaceName(decodeURIComponent(wsm[1]))
        const action = wsm[2] || ''
        const root = join(workspaceRootOf(projectRoot), wsName)
        if (!existsSync(root)) return send(res, 404, { error: '工作区不存在' })
        const inside = (target: string) => target === root || target.startsWith(root + sep)
        if (action === 'files' && method === 'GET') {
          const out: { path: string; bytes: number; dir: boolean }[] = []
          const walk = (dir: string, depth: number) => {
            if (depth > 3 || out.length > 400) return
            let entries: string[] = []
            try { entries = readdirSync(dir) } catch { return }
            for (const e of entries.sort()) {
              if (e.startsWith('.')) continue
              const abs = join(dir, e)
              let info; try { info = statSync(abs) } catch { continue }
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
          const target = resolve(root, rel)
          if (!inside(target)) return send(res, 403, { error: '路径不允许' })
          let info; try { info = statSync(target) } catch { return send(res, 404, { error: '文件不存在' }) }
          if (!info.isFile()) return send(res, 400, { error: '不是文件' })
          const truncated = info.size > 65536
          const content = truncated ? '' : readFileSync(target).toString('utf8')
          return send(res, 200, { path: target, bytes: info.size, content, truncated })
        }
        if (action === 'file' && method === 'POST') {
          const raw = await readJson(req)
          const rel = String(raw?.path ?? '').replace(/^\/+/, '')
          if (!rel) return send(res, 400, { error: '缺少文件路径' })
          const target = resolve(root, rel)
          if (!inside(target)) return send(res, 403, { error: '路径不允许' })
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, String(raw?.content ?? ''), 'utf8')
          return send(res, 200, { ok: true, path: target })
        }
        if (action === 'mkdir' && method === 'POST') {
          const raw = await readJson(req)
          const rel = String(raw?.path ?? '').replace(/^\/+/, '')
          if (!rel) return send(res, 400, { error: '缺少目录路径' })
          const target = resolve(root, rel)
          if (!inside(target)) return send(res, 403, { error: '路径不允许' })
          mkdirSync(target, { recursive: true })
          return send(res, 200, { ok: true, path: target })
        }
        if (action === 'upload' && method === 'POST') {
          const raw = await readJson(req)
          const fileName = safeFileName(String(raw?.name ?? ''))
          const data = Buffer.from(String(raw?.data ?? ''), 'base64')
          if (!data.length) return send(res, 400, { error: '文件内容为空' })
          const rel = String(raw?.path ?? '').replace(/^\/+/, '')
          const into = rel ? resolve(root, rel) : join(root, 'uploads')
          if (!inside(into)) return send(res, 403, { error: '路径不允许' })
          mkdirSync(into, { recursive: true })
          const target = join(into, fileName)
          writeFileSync(target, data)
          return send(res, 200, { ok: true, name: fileName, path: target, dir: root, bytes: data.length })
        }
        if (action === 'file' && method === 'DELETE') {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const rel = url.searchParams.get('path') ?? ''
          const target = resolve(root, rel)
          if (!inside(target)) return send(res, 403, { error: '路径不允许' })
          try { unlinkSync(target) } catch { return send(res, 404, { error: '文件不存在' }) }
          return send(res, 200, { ok: true })
        }
      }
      if (pathname === '/sessions' && method === 'GET') {
        const data = await oc('/api/session')
        const sessions = (data?.data ?? []).map((s: any) => ({
          id: s.id, title: s.title || '未命名会话',
          updatedAt: s.time?.updated ?? s.time?.created ?? 0, createdAt: s.time?.created ?? 0,
          dir: s.location?.directory ?? '',
        }))
        return send(res, 200, { sessions })
      }
      if (pathname === '/sessions' && method === 'POST') {
        const raw = await readJson(req)
        const id = newSessionId()
        const workspace = safeWorkspaceName(String(raw?.workspace ?? '默认工作区'))
        const dir = join(workspaceRootOf(projectRoot), workspace)
        mkdirSync(dir, { recursive: true })
        const payload: any = { id, title: raw?.title || '新会话', location: { directory: dir }, model: { providerID: PROVIDER_ID, id: config.model } }
        const data = await oc('/api/session', { method: 'POST', body: payload })
        const s = data?.data ?? {}
        return send(res, 200, { session: { id: s.id || id, title: s.title || payload.title, updatedAt: s.time?.updated ?? s.time?.created ?? Date.now(), dir, workspace } })
      }
      const m = pathname.match(/^\/sessions\/([^/]+)(?:\/(messages|prompt|stop|upload))?$/)
      if (m) {
        const id = decodeURIComponent(m[1])
        const action = m[2] || ''
        if (action === '' && method === 'DELETE') {
          await oc(`/api/session/${encodeURIComponent(id)}`, { method: 'DELETE' })
          return send(res, 200, { ok: true })
        }
        if (action === 'messages' && method === 'GET') {
          const [list, active, info] = await Promise.all([
            oc(`/api/session/${encodeURIComponent(id)}/message`),
            oc('/api/session/active').catch(() => null),
            oc(`/api/session/${encodeURIComponent(id)}`).catch(() => null),
          ])
          const messages = (list?.data ?? []).map(mapMessage).filter(Boolean)
          const running = Boolean(active?.data?.[id])
          const dir = info?.data?.location?.directory || workspaceDir(projectRoot)
          return send(res, 200, { messages, running, dir })
        }
        if (action === 'prompt' && method === 'POST') {
          const raw = await readJson(req)
          const text = String(raw?.text ?? '').trim()
          if (!text) return send(res, 400, { error: '消息不能为空' })
          const files = Array.isArray(raw?.files) ? raw.files : undefined
          await oc(`/api/session/${encodeURIComponent(id)}/prompt`, { method: 'POST', body: { text, ...(files?.length ? { files } : {}) } })
          return send(res, 200, { ok: true })
        }
        if (action === 'upload' && method === 'POST') {
          const raw = await readJson(req)
          const name = safeFileName(String(raw?.name ?? ''))
          const data = Buffer.from(String(raw?.data ?? ''), 'base64')
          if (!data.length) return send(res, 400, { error: '文件内容为空' })
          const info = await oc(`/api/session/${encodeURIComponent(id)}`).catch(() => null)
          const dir = info?.data?.location?.directory || workspaceDir(projectRoot)
          const uploads = join(dir, 'uploads')
          mkdirSync(uploads, { recursive: true })
          const target = join(uploads, name)
          writeFileSync(target, data)
          return send(res, 200, { ok: true, name, path: target, dir, bytes: data.length })
        }
        if (action === 'stop' && method === 'POST') {
          await oc(`/api/session/${encodeURIComponent(id)}/interrupt`, { method: 'POST' })
          return send(res, 200, { ok: true })
        }
      }
      return send(res, 404, { error: '未找到 OpenCode 接口' })
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      return send(res, 500, { error: lastError })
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
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      if (!chunks.length) return resolve(null)
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (error) { reject(error) }
    })
    req.on('error', reject)
  })
}
