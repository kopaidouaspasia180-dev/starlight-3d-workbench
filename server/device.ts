/**
 * 设备页的三维生成网关。
 *
 * 界面上只出现「三维生成」：这里连本机的生成服务凭证，但对外不暴露服务名。
 *
 *   GET  /api/device/health   凭证状态
 *   POST /api/device/generate 上传图片，提交生成任务
 *   GET  /api/device/task     查任务进度，完成后把模型落到资产库目录
 *
 * 凭证取自本机设置文件，不写进源码；产物写进工程数据根目录的白名单子目录。
 */

import { execFile } from 'node:child_process'
import { placeAsset } from './scene.ts'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'

const SETTINGS = join(homedir(), 'Library', 'Application Support', 'Xingsi3D', 'settings.json')
const ENDPOINTS = {
  global: 'https://openapi.tripo3d.ai/v3',
  china: 'https://openapi.tripo3d.com/v3',
}
const MODEL = 'v3.5-20261108'
const MAX_IMAGE = 20 * 1024 * 1024

type Credentials = { base: string; key: string; label?: string }

/** 设置文件里可以存多个生成账号（tripoAccounts），旧字段 tripoKey 继续兼容。 */
type StoredAccount = { label?: string; email?: string; password?: string; key: string; region?: string; note?: string }
type DeviceSettings = { tripoKey?: string; tripoRegion?: string; tripoAccounts?: StoredAccount[] }

const credentialCache: { at: number; cred: Credentials | null } = { at: 0, cred: null }
const CREDENTIAL_CACHE_MS = 30_000

function endpointOf(region: string | undefined) {
  return ENDPOINTS[(region ?? 'global') as keyof typeof ENDPOINTS] ?? ENDPOINTS.global
}

/** 列出所有已存账号：tripoAccounts 在前（按顺序），旧的 tripoKey 兜底。 */
async function credentialList(): Promise<Credentials[]> {
  try {
    const config = JSON.parse(await readFile(SETTINGS, 'utf8')) as DeviceSettings
    const list: Credentials[] = []
    const seen = new Set<string>()
    for (const account of config.tripoAccounts ?? []) {
      if (!account?.key || seen.has(account.key)) continue
      seen.add(account.key)
      list.push({ base: endpointOf(account.region), key: account.key, label: account.label ?? account.email ?? '账号' })
    }
    if (config.tripoKey && !seen.has(config.tripoKey)) {
      list.push({ base: endpointOf(config.tripoRegion), key: config.tripoKey, label: '默认账号' })
    }
    return list
  } catch {
    return []
  }
}

async function balanceOf(c: Credentials): Promise<number | null> {
  try {
    const balance = await callApi(c, '/account/balance')
    const value = Number(balance.balance_amount ?? balance.balance ?? NaN)
    return Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

/** 多账号选号：优先用余额 > 0 的第一个账号；全都没余额就退回第一个可用账号。 */
async function credentials(): Promise<Credentials | null> {
  if (credentialCache.at && Date.now() - credentialCache.at < CREDENTIAL_CACHE_MS) return credentialCache.cred
  const list = await credentialList()
  let chosen: Credentials | null = null
  for (const candidate of list) {
    const balance = await balanceOf(candidate)
    if (balance !== null && balance > 0) {
      chosen = candidate
      break
    }
    if (!chosen && balance !== null) chosen = candidate
  }
  chosen = chosen ?? list[0] ?? null
  credentialCache.at = Date.now()
  credentialCache.cred = chosen
  return chosen
}

async function callApi(c: Credentials, path: string, options: { body?: unknown; raw?: Buffer; contentType?: string } = {}) {
  if (process.env.STARLIGHT_DISABLE_TRIPO === '1') throw new Error('本地版禁止 Tripo 上传和计费，请导入本地模型')
  const headers: Record<string, string> = { Authorization: `Bearer ${c.key}`, Accept: 'application/json' }
  let data: Buffer | undefined
  if (options.body !== undefined) {
    data = Buffer.from(JSON.stringify(options.body))
    headers['Content-Type'] = 'application/json'
  } else if (options.raw) {
    data = options.raw
    headers['Content-Type'] = options.contentType ?? 'application/octet-stream'
  }
  const response = await fetch(c.base + path, { method: data ? 'POST' : 'GET', headers, body: data })
  const text = await response.text()
  let json: any
  try { json = text ? JSON.parse(text) : {} } catch { json = { raw: text } }
  if (!response.ok || (json.code !== undefined && json.code !== 0)) {
    throw new Error(json.message || json.error || `HTTP ${response.status}`)
  }
  return json.data ?? json
}

function multipart(name: string, bytes: Buffer, type: string) {
  const boundary = `----starlight-${randomUUID().replace(/-/g, '')}`
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  return { body: Buffer.concat([head, bytes, tail]), contentType: `multipart/form-data; boundary=${boundary}` }
}

function safeTarget(root: string, kind: string, name: string) {
  const dir = kind === 'character' ? '09_人物模型' : '08_设备模型'
  const base = basename(name).replace(/\.(glb|gltf|fbx|obj)$/i, '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 60) || 'model'
  const full = resolve(root, dir, `${base}.glb`)
  if (!full.startsWith(resolve(root, dir) + sep)) return null
  return full
}

function sendJson(response: any, status: number, payload: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(payload))
}

async function readBody(request: any, limit: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).length
    if (size > limit) throw new Error('图片太大，上限 20MB')
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

export function createDeviceGateway(projectRoot: string) {
  const root = resolve(projectRoot, '..')
  // 任务状态落盘：dev server 热更新或重启后，前端仍能用同一个 id 继续查进度。
  const jobsFile = resolve(projectRoot, 'plan', '.device-jobs.json')
  type Job = { production?:boolean; workspace?: string; sceneError?: string; placed?: boolean; id: string; kind: string; name: string; remoteId: string; status: string; progress: number; file?: string; error?: string }
  const jobs = new Map<string, Job>()
  let loaded = false
  const loadJobs = async () => {
    if (loaded) return
    loaded = true
    try {
      const saved = JSON.parse(await readFile(jobsFile, 'utf8')) as Job[]
      for (const job of saved) jobs.set(job.id, job)
    } catch { /* 首次运行文件不存在 */ }
  }
  const saveJobs = async () => {
    await mkdir(resolve(projectRoot, 'plan'), { recursive: true })
    await writeFile(jobsFile, JSON.stringify([...jobs.values()], null, 2))
  }

  return {
    name: 'starlight-device-gateway',
    configureServer(server: { middlewares: { use: (path: string, handler: (request: any, response: any) => void) => void } }) {
      server.middlewares.use('/api/device/health', (_request: any, response: any) => {
        void (async () => {
          const c = await credentials()
          if (!c) return sendJson(response, 200, { ready: false, model: '星尘flash', reason: '未配置生成服务凭证' })
          try {
            const balance = await callApi(c, '/account/balance')
            sendJson(response, 200, { ready: true, model: '星尘flash', balance: balance.balance_amount ?? balance.balance ?? null, account: c.label ?? null })
          } catch (problem) {
            sendJson(response, 200, { ready: false, reason: problem instanceof Error ? problem.message : String(problem) })
          }
        })()
      })

      server.middlewares.use('/api/device/generate', (request: any, response: any) => {
        void (async () => {
          try {
            const c = await credentials()
            if (!c) return sendJson(response, 503, { error: '未配置生成服务凭证' })
            const raw = await readBody(request, MAX_IMAGE)
            if (!raw.length) return sendJson(response, 400, { error: '没有收到图片' })
            const type = raw.subarray(0, 8).toString('hex').startsWith('89504e47') ? 'image/png' : 'image/jpeg'
            const rawName = String(request.headers['x-model-name'] ?? '')
            let name = '未命名设备'
            try { name = Buffer.from(rawName, 'base64').toString('utf8') } catch { name = rawName }
            name = name.slice(0, 60) || '未命名设备'
            const kind = String(request.headers['x-model-kind'] ?? 'device') === 'character' ? 'character' : 'device'
            const { body, contentType } = multipart(`${name}.${type === 'image/png' ? 'png' : 'jpg'}`, raw, type)
            const uploaded = await callApi(c, '/files', { raw: body, contentType })
            const token = uploaded.file_token || uploaded.token
            if (!token) throw new Error('图片上传没有返回 token')
            const submitted = await callApi(c, '/generation/image-to-model', {
              body: { model: MODEL, input: token, texture: true },
            })
            const id = submitted.id || submitted.task_id || submitted.uuid
            if (!id) throw new Error('生成服务没有返回任务号')
            await loadJobs()
            jobs.set(id, { production:request.headers['x-production']==='1',workspace: String(request.headers['x-workspace'] ?? ''), id, kind, name, remoteId: id, status: 'queued', progress: 0.02 })
            await saveJobs()
            sendJson(response, 200, { id, status: 'queued', kind, name })
          } catch (problem) {
            sendJson(response, 500, { error: problem instanceof Error ? problem.message : String(problem) })
          }
        })()
      })

      server.middlewares.use('/api/device/task', (request: any, response: any) => {
        void (async () => {
          try {
            const url = new URL(request.url ?? '', 'http://127.0.0.1')
            const id = url.searchParams.get('id') ?? ''
            await loadJobs()
            const job = jobs.get(id)
            if (!job) return sendJson(response, 404, { error: '任务不存在' })
            const c = await credentials()
            if (!c) return sendJson(response, 503, { error: '未配置生成服务凭证' })
            const info = await callApi(c, `/tasks/${encodeURIComponent(job.remoteId)}`)
            job.status = String(info.status ?? job.status)
            job.progress = Number(info.progress ?? job.progress) || 0

            if ((job.status === 'success' || job.status === 'succeeded' || job.status === 'completed') && !job.file) {
              const output = info.output ?? {}
              const glbUrl = (typeof output === 'string' ? output : output.model_url ?? output.glb ?? output.model ?? output.file) as string | undefined
              if (!glbUrl) throw new Error('生成完成但没有模型下载地址')
              // Node 的 fetch 走沙箱代理会卡在签名下载域名上；curl 继承本机代理配置，实测可用。
              const target = safeTarget(root, job.kind, job.production?job.name.slice(0,42)+"_"+job.id.slice(-12):job.name)
              if (!target) throw new Error('模型落盘路径不合法')
              await mkdir(resolve(root, job.kind === 'character' ? '09_人物模型' : '08_设备模型'), { recursive: true })
              await new Promise<void>((done, fail) => {
                execFile('curl', ['-fLsS', '--max-time', '300', '-o', target, glbUrl], { maxBuffer: 1024 * 1024 }, (problem) => problem ? fail(problem) : done())
              })
              job.file = basename(target)
            }
            if (job.workspace && job.file && !job.placed) {
              try {
                placeAsset(projectRoot, job.workspace, job.kind + ':' + job.file,job.production?{name:job.name}:undefined)
                job.placed = true
                job.sceneError = undefined
              } catch (e) { job.sceneError = (e as Error).message }
            }
            if (job.status === 'failed') job.error = String(info.message || info.error || '生成失败')
            await saveJobs()
            sendJson(response, 200, {
              id: job.id,
              status: job.status,
              progress: job.progress,
              kind: job.kind,
              name: job.name,
              file: job.file ?? null, workspace: job.workspace, placed: job.placed, sceneError: job.sceneError,
              error: job.error ?? null,
            })
          } catch (problem) {
            sendJson(response, 500, { error: problem instanceof Error ? problem.message : String(problem) })
          }
        })()
      })
    },
  }
}

// 人物自动建模复用同一套 Tripo 账号与调用格式。
export { credentials as getTripoCredentials, callApi as tripoCall, multipart as tripoMultipart }
export { MODEL as deviceModel }
