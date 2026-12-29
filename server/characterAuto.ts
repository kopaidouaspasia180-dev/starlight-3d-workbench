// 人物「待头身建模」自动接单：
// 角色工作室排队的 models 请求 → 用 Tripo Studio 旗舰版账号（Studio 积分）做头 / 身体四视图 Smart Mesh
// → 导出 FBX → 用角色工作室自己的接收脚本登记成候选 → 完成请求。
// Studio 通道不可用（无授权 / 套餐不含）时退回旧的 Tripo API 通道（按 API 余额计费）。
// 请求状态一律走角色工作室的 HTTP 接口（与其内部缓存的 store 保持同一份状态）。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { getTripoCredentials, tripoCall, tripoMultipart } from './device.ts'

type SelfConfig = { base?: string; headers?: Record<string, string> }
type Cred = { base: string; key: string; label?: string }

// API 通道用的模型（Studio 通道固定用 Smart Mesh Nexus v2）。
const MODEL = process.env.STARLIGHT_CHARACTER_MODEL || 'P1-20260311'
const STEPS = 4
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

// Node fetch 在部分网络环境会卡在 Tripo 的签名下载域名上；走本机 curl 更稳（设备生成也这么做）。
const curlFetch = (async (input: any) => {
  const url = String(input)
  if (!/^https?:\/\//.test(url)) throw Error('模型下载地址无效')
  const file = join(tmpdir(), 'starlight-tripo-' + randomUUID() + '.fbx')
  try {
    await new Promise<void>((ok, fail) => execFile('curl', ['-fLsS', '--max-time', '300', '-o', file, url], { maxBuffer: 1 << 20 }, (error) => error ? fail(error) : ok()))
    const bytes = readFileSync(file)
    return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } })
  } finally {
    try { rmSync(file, { force: true }) } catch { /* ignore */ }
  }
}) as typeof fetch

function kitDir(projectRoot: string, resources: string) {
  const inResources = join(resources, 'charakuru', 'scripts', 'tripo-receive.mjs')
  return existsSync(inResources) ? join(resources, 'charakuru') : join(projectRoot, 'opensource', 'charakuru')
}

/* ───────────────────────── Tripo Studio MCP（旗舰版账号 / Studio 积分） ───────────────────────── */

const STUDIO_MCP_URL = 'https://msapi.tripo3d.ai/mcp'
const CRED_SERVICE = 'Claude Code-credentials'

const execOut = (cmd: string, args: string[]) => new Promise<string>((ok, fail) => {
  execFile(cmd, args, { maxBuffer: 8 << 20 }, (error, stdout) => error ? fail(error) : ok(String(stdout)))
})

/** Tripo Studio 的 MCP 授权存在 Claude Code 的钥匙串条目里（mcpOAuth.tripo…）；过期就用 refresh token 续，并写回。 */
async function studioToken(): Promise<string> {
  const raw = await execOut('security', ['find-generic-password', '-s', CRED_SERVICE, '-w'])
  const data = JSON.parse(raw)
  const oauth = data?.mcpOAuth ?? {}
  const key = Object.keys(oauth).find((name) => name.includes('tripo'))
  if (!key) throw Error('没有 Tripo Studio 授权，请先在 Claude Code 里登录 tripo MCP')
  const entry = oauth[key]
  if (entry.expiresAt && entry.expiresAt - Date.now() > 60_000) return String(entry.accessToken)
  if (!entry.refreshToken) throw Error('Tripo Studio 授权已过期且没有 refresh token')
  const response = await fetch('https://oauth.tripo3d.ai/oauth2/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: String(entry.refreshToken), client_id: String(entry.clientId || '') }).toString(),
  })
  const tok: any = await response.json().catch(() => null)
  if (!response.ok || !tok?.access_token) throw Error('Tripo Studio 授权刷新失败：' + String(tok?.error || response.status))
  entry.accessToken = tok.access_token
  if (tok.refresh_token) entry.refreshToken = tok.refresh_token
  entry.expiresAt = Date.now() + (Number(tok.expires_in) || 3600) * 1000
  const info = await execOut('security', ['find-generic-password', '-s', CRED_SERVICE]).catch(() => '')
  const acct = /"acct"<blob>="([^"]*)"/.exec(info)?.[1]
  if (acct) await execOut('security', ['add-generic-password', '-U', '-s', CRED_SERVICE, '-a', acct, '-w', JSON.stringify(data)]).catch(() => undefined)
  return String(entry.accessToken)
}

async function studioRpc(token: string, method: string, params?: Record<string, unknown>): Promise<any> {
  const response = await fetch(STUDIO_MCP_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }),
    signal: AbortSignal.timeout(180_000),
  })
  const text = await response.text()
  if (response.status === 401) throw Error('Tripo Studio 授权过期（401）')
  if (!response.ok) throw Error(`Tripo Studio MCP 返回 ${response.status}`)
  let msg: any = null
  try { msg = JSON.parse(text) } catch {
    const line = text.split('\n').find((item) => item.startsWith('data:'))
    if (line) msg = JSON.parse(line.slice(5).trim())
  }
  if (!msg) throw Error('Tripo Studio MCP 响应无法解析')
  if (msg.error) throw Error('Tripo Studio MCP：' + String(msg.error.message || '调用失败').slice(0, 300))
  return msg.result ?? {}
}

let studioReady = false

/** 调用 Studio MCP 工具，返回解析后的 JSON（工具正文是 JSON 文本）。 */
async function studioTool(name: string, args: Record<string, unknown>): Promise<any> {
  const token = await studioToken()
  if (!studioReady) {
    await studioRpc(token, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'starlight-workbench', version: '1.0' } }).catch(() => undefined)
    studioReady = true
  }
  const result = await studioRpc(token, 'tools/call', { name, arguments: args })
  const text = (result.content ?? []).filter((item: any) => item?.type === 'text').map((item: any) => item.text).join('')
  let data: any = null
  try { data = JSON.parse(text) } catch { data = { text } }
  if (result.isError) throw Error('Tripo Studio：' + String(data?.message || text || '调用失败').slice(0, 300))
  if (data?.code === 'entitlement_rejected' || data?.entitlement?.reason === 'feature_not_entitled') {
    throw Error('套餐不含该功能（entitlement_rejected）：' + String(data?.message || '').slice(0, 200))
  }
  if (data?.code === 'invalid_arguments') throw Error('Tripo Studio 参数无效：' + String(data?.message || '').slice(0, 200))
  return data
}

const FAILED_STATUS = ['failed', 'failed_task', 'cancelled', 'canceled', 'banned', 'error']
const DONE_STATUS = ['success', 'succeeded', 'completed']
const unwrapTask = (value: any) => value?.task ?? value

function studioModelUrl(asset: any): string {
  const url = asset?.model?.model_url || asset?.model_url || asset?.model?.url
  if (typeof url === 'string' && /^https?:/.test(url)) return url
  throw Error('Tripo Studio 模型资产没有返回 model_url')
}

interface StudioDeps {
  kit: string
  info: any
  headFiles: string[]
  bodyFiles: string[]
  sig: string
  progress: (step: number, line: string) => Promise<unknown>
}

async function studioModels({ kit, info, headFiles, bodyFiles, sig, progress }: StudioDeps) {
  const shortId = String(info.id || '').replace(/^c_/, '')
  // 同一组图的幂等键：已经提交过的任务直接复用，不再重新生成扣积分。
  const stateFile = join(info.folder, 'work', 'tripo', 'studio-models.json')
  const saved = (() => { try { return JSON.parse(readFileSync(stateFile, 'utf8')) as { sig: string; headKey: string; bodyKey: string } } catch { return null } })()
  const baseKey = saved && saved.sig === sig ? null : sig
  const headKey = baseKey ? `starlight-${shortId}-generate-head-${baseKey}` : saved!.headKey
  const bodyKey = baseKey ? `starlight-${shortId}-generate-body-${baseKey}` : saved!.bodyKey

  const lookup = async (key: string) => {
    try {
      const found = await studioTool('tripo_get_model_task_by_idempotency_key', { creation_tool: 'tripo_multiview_to_model', idempotency_key: key })
      return found?.found ? unwrapTask(found.task) : null
    } catch { return null }
  }
  let head = await lookup(headKey)
  let body = await lookup(bodyKey)

  if (!head || !body) {
    await progress(1, '把 8 张图像发送到 Tripo Studio')
    const upload = async (file: string) => {
      const bytes = readFileSync(file)
      const granted = await studioTool('tripo_create_image_upload_grant', { content_type: 'image/png', size_bytes: bytes.length })
      const grant = granted?.upload_grant ?? granted
      const headers: Record<string, string> = {}
      for (const [key, value] of Object.entries(grant.required_headers ?? {})) if (key.toLowerCase() !== 'content-length') headers[key] = String(value)
      if (!Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) headers['Content-Type'] = 'image/png'
      const put = await fetch(grant.upload_url, { method: 'PUT', headers, body: bytes, signal: AbortSignal.timeout(300_000) })
      if (!put.ok) throw Error(`上传图片到 Tripo Studio 失败（HTTP ${put.status}）`)
      return String(grant.object_key)
    }
    const submit = async (part: 'head' | 'body', key: string, files: string[]) => {
      const keys: string[] = []
      for (const file of files) keys.push(await upload(file))
      await progress(part === 'head' ? 2 : 3, part === 'head' ? '生成头部网格' : '生成身体网格')
      const submitted = await studioTool('tripo_multiview_to_model', {
        idempotency_key: key, family: 'smart_mesh', model_version: 'Nexus-v2.0-20260801',
        texture: false, quad: true, face_limit: 20000,
        front: keys[0], left: keys[1], back: keys[2], right: keys[3],
      })
      return unwrapTask(submitted)
    }
    if (!head) head = await submit('head', headKey, headFiles)
    if (!body) body = await submit('body', bodyKey, bodyFiles)
    if (baseKey) {
      mkdirSync(join(info.folder, 'work', 'tripo'), { recursive: true })
      writeFileSync(stateFile, JSON.stringify({ sig, headKey, bodyKey }))
    }
  } else {
    await progress(3, '复用已生成的头/身体网格')
  }

  const started = Date.now()
  const ticker = setInterval(() => {
    void progress(3, `Tripo Studio 正在生成头/身体网格（已 ${Math.round((Date.now() - started) / 1000)} 秒）`)
  }, 20000)
  const waitTask = async (taskId: string, label: string) => {
    const deadline = Date.now() + 15 * 60 * 1000
    let last = ''
    while (Date.now() < deadline) {
      await sleep(5000)
      let current: any
      try { current = unwrapTask(await studioTool('tripo_get_model_task', { task_id: taskId })) } catch (error) { last = messageOf(error); continue }
      const status = String(current?.status ?? '').toLowerCase()
      if (DONE_STATUS.includes(status)) return current
      if (FAILED_STATUS.includes(status)) throw Error(`${label}网格生成失败（${status}）`)
    }
    throw Error(`${label}网格生成超时（15 分钟）${last ? '：' + last.slice(0, 120) : ''}`)
  }
  let headTask: any
  let bodyTask: any
  try {
    ;[headTask, bodyTask] = await Promise.all([waitTask(String(unwrapTask(head).task_id), '头部'), waitTask(String(unwrapTask(body).task_id), '身体')])
  } finally {
    clearInterval(ticker)
  }

  const modelIdOf = (task: any) => (Array.isArray(task?.model_ids) && task.model_ids[0]) || ''
  const headModel = modelIdOf(headTask)
  const bodyModel = modelIdOf(bodyTask)
  if (!headModel || !bodyModel) throw Error('Tripo Studio 任务完成但没有返回模型编号')

  await progress(4, '导出并登记头/身体模型')
  // 优先问资产要四边形 FBX 的 model_url；拿不到就用 export 工具显式导出 FBX。
  const directUrl = async (modelId: string) => {
    try { return studioModelUrl(await studioTool('tripo_get_model_asset', { model_id: modelId })) } catch { return '' }
  }
  const exportFbx = async (modelId: string, label: string) => {
    const submitted = await studioTool('tripo_export_model', {
      idempotency_key: `starlight-${shortId}-export-${label}-${modelId.slice(0, 8)}`,
      source_model_id: modelId, format: 'fbx', fbx_preset: 'blender', texture_packaging: 'embedded',
    })
    const submittedTask = unwrapTask(submitted)
    const task = await waitTask(String(submittedTask.task_id), `${label} FBX 导出`)
    const exportId = task.export_id
    if (!exportId) throw Error(`${label} 导出没有返回 export_id`)
    const got = await studioTool('tripo_get_model_export', { export_id: exportId })
    const url = got?.export?.download_url || got?.download_url
    if (!url) throw Error(`${label} 导出没有下载地址`)
    return String(url)
  }
  const [headAssetUrl, bodyAssetUrl] = await Promise.all([directUrl(headModel), directUrl(bodyModel)])
  const [headUrl, bodyUrl] = await Promise.all([
    headAssetUrl || exportFbx(headModel, 'head'),
    bodyAssetUrl || exportFbx(bodyModel, 'body'),
  ])

  const receiver = await import(pathToFileURL(join(kit, 'scripts', 'tripo-receive.mjs')).href) as any
  // Studio MCP 的结果统一是朝 +X 的 FBX，接收脚本默认按 [0,0,-90] 转正（skill 约定）。
  const items = [
    { role: 'head', url: headUrl, taskId: String(unwrapTask(head).task_id), modelId: headModel },
    { role: 'body', url: bodyUrl, taskId: String(unwrapTask(body).task_id), modelId: bodyModel },
  ]
  const plan = receiver.receivePlan(items, kit)
  const received = await receiver.receiveAll(plan, { saveTo: join(info.folder, 'work', 'tripo'), fetchImpl: curlFetch })
  if (!received?.length) throw Error('没有收到可登记的网格')
  await receiver.registerReceived(info.folder, received)
}


/* ───────────────────────── 旧 Tripo API 通道（按 API 余额计费） ───────────────────────── */

/** 从 Tripo 任务输出里找模型下载地址：优先 .fbx，其次任何 http 链接。 */
function modelUrlOf(output: unknown): string | undefined {
  const urls: { field: string; url: string }[] = []
  const visit = (value: unknown, field: string) => {
    if (typeof value === 'string') {
      if (/^https?:\/\//.test(value)) urls.push({ field, url: value })
      return
    }
    if (Array.isArray(value)) { value.forEach((item, i) => visit(item, `${field}[${i}]`)); return }
    if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) visit(v, field ? `${field}.${k}` : k)
  }
  visit(output, '')
  const fbx = urls.find((item) => /fbx/i.test(item.field) || /\.fbx(\?|$)/i.test(item.url))
  return (fbx ?? urls[0])?.url
}

async function uploadImage(cred: Cred, name: string, file: string): Promise<string> {
  const bytes = readFileSync(file)
  const { body, contentType } = tripoMultipart(name, bytes, 'image/png')
  const uploaded = await tripoCall(cred, '/files', { raw: body, contentType }) as { file_token?: string; token?: string }
  const token = uploaded.file_token || uploaded.token
  if (!token) throw Error('Tripo 图片上传没有返回 token')
  return token
}

async function submitMultiview(cred: Cred, tokens: string[]): Promise<string> {
  const [front, left, back, right] = tokens
  const submitted = await tripoCall(cred, '/generation/multiview-to-model', {
    body: {
      model: MODEL,
      inputs: [{ front }, { left }, { back }, { right }],
      texture: false,
      pbr: false,
      face_limit: 20000,
      // P2 才支持 quad；P1 不支持，带上会被服务端拒绝。
      ...(MODEL === 'P2-20260801' ? { quad: true } : {}),
    },
  }) as { task_id?: string; id?: string; uuid?: string }
  const id = submitted.task_id || submitted.id || submitted.uuid
  if (!id) throw Error('Tripo 多视图建模没有返回任务号')
  return id
}

async function waitTask(cred: Cred, taskId: string, label: string, onTick: (progress: number) => void) {
  const deadline = Date.now() + 15 * 60 * 1000
  let lastError = ''
  while (Date.now() < deadline) {
    await sleep(6000)
    let info: any
    try {
      info = await tripoCall(cred, `/tasks/${encodeURIComponent(taskId)}`)
    } catch (error) {
      lastError = messageOf(error)
      continue // 网络抖动：同一个任务号继续查，不重新提交
    }
    const status = String(info.status ?? '').toLowerCase()
    const raw = Number(info.progress ?? 0) || 0
    onTick(raw > 1 ? Math.min(100, raw) : raw * 100)
    if (['success', 'succeeded', 'completed'].includes(status)) {
      const url = modelUrlOf(info.output)
      if (!url) throw Error(`${label}网格已完成，但 Tripo 没有返回模型下载地址`)
      return url
    }
    if (['failed', 'failed_task', 'cancelled', 'canceled', 'banned', 'error'].includes(status)) {
      throw Error(`${label}网格生成失败：${String(info.message || info.error || status).slice(0, 200)}`)
    }
  }
  throw Error(`${label}网格生成超时（15 分钟）${lastError ? '：' + lastError.slice(0, 120) : ''}`)
}

// P1 生成的可能是 GLB，角色工作室只收 FBX：用 Tripo 的模型转换接口转成 FBX 再接收。
async function convertToFbx(cred: Cred, sourceTaskId: string, label: string): Promise<string> {
  const submitted = await tripoCall(cred, '/models/convert', { body: { input: sourceTaskId, format: 'FBX' } }) as { task_id?: string; id?: string; uuid?: string }
  const id = submitted.task_id || submitted.id || submitted.uuid
  if (!id) throw Error(`${label} FBX 转换没有返回任务号`)
  return waitTask(cred, id, `${label} FBX 转换`, () => undefined)
}

export function createCharacterAuto(projectRoot: string, resources: string, self: SelfConfig = {}) {
  const base = (self.base ?? '').replace(/\/+$/, '')
  const headers = self.headers ?? {}
  const kit = kitDir(projectRoot, resources)
  let inflight = ''
  let timer: ReturnType<typeof setInterval> | null = null
  let stopped = false

  const get = async (path: string) => {
    const response = await fetch(base + path, { headers })
    if (!response.ok) throw Error(`人物工作室接口返回 ${response.status}`)
    return response.json()
  }
  const post = async (path: string, body: unknown = {}) => {
    const response = await fetch(base + path, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await response.json().catch(() => null) as any
    if (!response.ok) throw Error(data?.error?.message || data?.error || `人物工作室接口返回 ${response.status}`)
    return data
  }

  async function run(request: any) {
    const id = encodeURIComponent(String(request.id))
    const character = String(request.characterId)
    const progress = (step: number, line: string) =>
      post(`/api/requests/${id}/progress`, { step, steps: STEPS, line }).catch(() => undefined)
    try {
      await post(`/api/requests/${id}/begin`, { kind: 'models' })
      const early = await import(pathToFileURL(join(kit, 'scripts', 'early.mjs')).href) as { earlyInfo: (target: string) => Promise<any> }
      const info = await early.earlyInfo(character)
      const files = new Map<string, string>((info.images ?? []).filter((item: any) => item?.file).map((item: any) => [item.key, item.file]))
      const pick = (part: 'head' | 'body') => ['front', 'left', 'back', 'right'].map((angle) => files.get(`${part}-${angle}`) || '')
      const headFiles = pick('head')
      const bodyFiles = pick('body')
      if ([...headFiles, ...bodyFiles].some((file) => !file || !existsSync(file))) throw Error('8 张头身分视图不齐，无法生成网格')
      const sig = createHash('sha256').update(JSON.stringify((info.images ?? []).map((item: any) => item.sha256 || item.key))).digest('hex').slice(0, 16)

      // 1) 先走 Tripo Studio（旗舰版账号，花 Studio 积分，Smart Mesh 四视图 + 四边形 FBX）。
      try {
        await studioModels({ kit, info, headFiles, bodyFiles, sig, progress })
        await post(`/api/requests/${id}/complete`)
        return
      } catch (error) {
        const message = messageOf(error)
        // 只有「套餐不含 / 没有 Studio 授权」才退回 API 通道；其它错误（生成失败、上传失败）直接报出来。
        if (!/entitlement|not entitled|does not include|没有 Tripo Studio 授权|授权过期/i.test(message)) throw error
      }

      // 2) 旧 Tripo API 通道（按 API 余额计费）。
      const cred = await getTripoCredentials() as Cred | null
      if (!cred) throw Error('未配置 Tripo 生成账号')

      // 生成任务号落盘：同一请求重试（例如上次卡在接收/转换）时直接查这两个任务，不再重复花积分生成。
      const stateFile = join(info.folder, 'work', 'tripo', 'auto-models.json')
      type Saved = { sig: string; headTask: string; bodyTask: string }
      const saved = (() => { try { return JSON.parse(readFileSync(stateFile, 'utf8')) as Saved } catch { return null } })()
      // 用 8 张图的签名判断“还是同一组图”：换了图才重新生成，同一组图的重试只做后续转换/登记。
      const reuse = saved && saved.sig === sig ? saved : null
      let headTask = reuse ? reuse.headTask : ''
      let bodyTask = reuse ? reuse.bodyTask : ''
      const outputOf = async (taskId: string) => {
        try {
          const info2 = await tripoCall(cred, `/tasks/${encodeURIComponent(taskId)}`) as any
          return ['success', 'succeeded', 'completed'].includes(String(info2.status ?? '').toLowerCase()) ? modelUrlOf(info2.output) : ''
        } catch { return '' }
      }
      // 已保存的任务还可用就直接复用，不再上传/生成。
      if (!(headTask && bodyTask && await outputOf(headTask) && await outputOf(bodyTask))) {
        headTask = ''; bodyTask = ''
        await progress(1, '把 8 张图像发送到 Tripo')
        const tokens: Record<string, string> = {}
        for (const [part, list] of [['head', headFiles], ['body', bodyFiles]] as const) {
          for (let i = 0; i < 4; i++) tokens[`${part}-${['front', 'left', 'back', 'right'][i]}`] = await uploadImage(cred, `${part}-${i}.png`, list[i])
        }

        await progress(2, '生成头部网格')
        headTask = await submitMultiview(cred, ['front', 'left', 'back', 'right'].map((a) => tokens[`head-${a}`]))
        await progress(3, '生成身体网格')
        bodyTask = await submitMultiview(cred, ['front', 'left', 'back', 'right'].map((a) => tokens[`body-${a}`]))
        mkdirSync(join(info.folder, 'work', 'tripo'), { recursive: true })
        writeFileSync(stateFile, JSON.stringify({ sig, headTask, bodyTask }))
      } else {
        await progress(3, '复用已生成的头/身体网格')
      }

      let headPercent = 0
      let bodyPercent = 0
      const interval = setInterval(() => { void progress(3, `生成头/身体网格（头部 ${Math.round(headPercent)}% · 身体 ${Math.round(bodyPercent)}%）`) }, 15000)
      try {
        let [headUrl, bodyUrl] = await Promise.all([
          waitTask(cred, headTask, '头部', (value) => { headPercent = value }),
          waitTask(cred, bodyTask, '身体', (value) => { bodyPercent = value }),
        ])
        clearInterval(interval)

        await progress(4, '接收并登记模型')
        // 不是 FBX（P1 输出 GLB）就先转成 FBX。
        if (!/\.fbx(\?|$)/i.test(headUrl)) headUrl = await convertToFbx(cred, headTask, '头部')
        if (!/\.fbx(\?|$)/i.test(bodyUrl)) bodyUrl = await convertToFbx(cred, bodyTask, '身体')
        const receive = await import(pathToFileURL(join(kit, 'scripts', 'tripo-receive.mjs')).href) as any
        const items = [
          { role: 'head', url: headUrl, orientation: [0, 0, 0], taskId: headTask },
          { role: 'body', url: bodyUrl, orientation: [0, 0, 0], taskId: bodyTask },
        ]
        const plan = receive.receivePlan(items, kit)
        const received = await receive.receiveAll(plan, { saveTo: join(info.folder, 'work', 'tripo'), fetchImpl: curlFetch })
        if (!received?.length) throw Error('没有收到可登记的网格')
        await receive.registerReceived(info.folder, received)
        await post(`/api/requests/${id}/complete`)
      } finally {
        clearInterval(interval)
      }
    } catch (error) {
      const message = messageOf(error)
      await post(`/api/requests/${id}/fail`, { reason: message.slice(0, 600) }).catch(() => undefined)
    }
  }

  async function tick() {
    if (stopped || inflight || !base) return
    try {
      const current: any = await get('/api/requests/current')
      if (!current || current.kind !== 'models') return
      if (!['copied', 'lock', 'run'].includes(current.stage)) return
      // 别的智能体正在处理（lock/run 且刚开始）就先不抢；本进程崩溃后遗留的 lock/run 过 45 秒后接手。
      if ((current.stage === 'lock' || current.stage === 'run') && Date.now() - Date.parse(current.updatedAt || 0) < 45000) return
      inflight = String(current.id)
      void run(current).finally(() => { inflight = '' })
    } catch { /* 人物工作室还没起来，下一轮再试 */ }
  }

  return {
    name: 'starlight-character-auto',
    configureServer(server: any) {
      if (!base) return
      timer = setInterval(() => void tick(), 6000)
      const stop = () => { stopped = true; if (timer) clearInterval(timer); timer = null }
      server.httpServer?.once('close', stop)
      process.once('exit', stop)
      setTimeout(() => void tick(), 4000)
    },
  }
}
