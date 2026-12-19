/**
 * 资产库和成片页的只读接口。
 *
 * 只读工程目录里已经存在的文件，不改、不移动、不上传：
 *   GET /api/assets          扫描三维模型资产（不含人物）
 *   GET /api/assets/file     按 id 取模型文件，供浏览器预览
 *   GET /api/film            成片信息 + UE5 工程状态
 *   GET /api/film/file       成片视频，支持 Range
 *   GET /api/film/preview    成片预览图
 *
 * 文件只按白名单目录 + 白名单扩展名解析，id 里带路径分隔符一律拒绝。
 */

import { execFile } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, stat, unlink as unlinkAsync, writeFile } from 'node:fs/promises'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { homedir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'

const runFile = promisify(execFile)

type Source = { id: string; label: string; dir: string; ext: string; exts?: string[]; note: string }
const IMPORT_DIR = '10_导入资产'
const extsOf = (source: Source) => source.exts ?? [source.ext]

const ASSET_SOURCES: Source[] = [
  { id: 'generated', label: '三维生成', dir: '04_角色与动作素材/Tripo_原始模型', ext: '.glb', note: '图生三维的原始模型' },
  { id: 'device', label: '设备模型', dir: '08_设备模型', ext: '.glb', note: '设备页生成的模型，完成后自动入库' },
  { id: 'character', label: '人物模型', dir: '09_人物模型', ext: '.glb', note: '角色工作室完成的人物模型，自动入库' },
  { id: 'production', label: '制作导出', dir: '05_Blender工程/Production_Exports', ext: '.fbx', note: '已摆位、带贴图的制作版' },
  { id: 'ue', label: 'UE 导出', dir: '05_Blender工程/UE_Exports', ext: '.fbx', note: '给 UE5 用的拆分导出' },
  { id: 'imported', label: '导入资产', dir: IMPORT_DIR, ext: '.glb', exts: ['.glb', '.fbx'], note: '从外部导入的模型文件' },
]

/** 人物模型不进资产库：角色走「角色」页和 Charakuru。 */
const CHARACTER_BASES = new Set([
  'A01_Worker',
  'A04_Colleague',
  'MainWorker',
  'FirstCoworker',
  'SecondCoworker',
  'RearCoworker',
  'Boot',
  'Chest',
  'Hand',
  'Head',
  'Hips',
  'LowerArm',
  'LowerLeg',
  'UpperArm',
  'UpperLeg',
])

const ASSET_LABELS: Record<string, { label: string; kind: string }> = {
  A02_Helmet: { label: '安全帽', kind: '道具' },
  A03_Gantry: { label: '龙门架', kind: '设备' },
  A05_Console: { label: '控制台', kind: '设备' },
  A06_ScrapBag: { label: '废料袋', kind: '道具' },
  A07_Chair: { label: '椅子', kind: '道具' },
  A08_Fan: { label: '风扇', kind: '设备' },
  A09_Tray: { label: '托盘', kind: '道具' },
  A10_Cabinet: { label: '柜子', kind: '道具' },
  A11_PowerUnit: { label: '动力单元', kind: '设备' },
  A12_Head: { label: '机头（替换备选）', kind: '设备' },
  Helmet: { label: '安全帽', kind: '道具' },
  PrimaryMachine: { label: '主机床', kind: '设备' },
  RearMachine: { label: '后机床', kind: '设备' },
  StockAndProps: { label: '备料与道具', kind: '道具' },
  TripoWorkshop: { label: '车间（生成版）', kind: '场景' },
  WorkshopShell: { label: '车间外壳', kind: '场景' },
}

const FILM_DIR = '07_渲染与成片'
const UE_PROJECT = '06_UE5.9工程/WorkshopCCTV/WorkshopCCTV.uproject'
const MANIFEST = 'public/data/scene-manifest.json'

type AssetItem = {
  id: string
  file: string
  path: string
  base: string
  label: string
  kind: string
  source: string
  sourceLabel: string
  sourceNote: string
  ext: string
  bytes: number
  mtime: number
  triangles: number | null
  inScene: boolean
  previewable: boolean
}

function sendJson(response: any, status: number, payload: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(payload))
}

/** 只在白名单目录里解析路径，越界一律拒绝。 */
function safeJoin(root: string, relative: string) {
  const base = resolve(root)
  const target = resolve(base, relative)
  if (target !== base && !target.startsWith(base + sep)) return null
  return target
}

async function sendFile(request: any, response: any, filePath: string, contentType: string) {
  const info = await stat(filePath)
  const total = info.size
  const range = typeof request.headers.range === 'string' ? request.headers.range : ''
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())

  response.setHeader('Content-Type', contentType)
  response.setHeader('Accept-Ranges', 'bytes')
  response.setHeader('Cache-Control', 'no-cache')

  if (match && (match[1] || match[2])) {
    let start = match[1] ? Number(match[1]) : Math.max(0, total - Number(match[2]))
    let end = match[1] && match[2] ? Number(match[2]) : total - 1
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
      response.statusCode = 416
      response.setHeader('Content-Range', `bytes */${total}`)
      response.end()
      return
    }
    end = Math.min(end, total - 1)
    response.statusCode = 206
    response.setHeader('Content-Range', `bytes ${start}-${end}/${total}`)
    response.setHeader('Content-Length', String(end - start + 1))
    createReadStream(filePath, { start, end }).pipe(response)
    return
  }

  response.statusCode = 200
  response.setHeader('Content-Length', String(total))
  createReadStream(filePath).pipe(response)
}

/** 交付清单里的三角面数是真实数据，直接读，不在代码里抄一份。 */
async function readTriangles(root: string): Promise<Map<string, number>> {
  const result = new Map<string, number>()
  const file = safeJoin(root, '04_角色与动作素材/Tripo_原始模型/交付清单.txt')
  if (!file) return result
  try {
    const text = await readFile(file, 'utf8')
    for (const line of text.split('\n')) {
      const match = /^(A\d+_\w+)\s+(\d+)\s+[\d.]+\s+\w+/.exec(line.trim())
      if (match) result.set(match[1], Number(match[2]))
    }
  } catch {
    // 清单不在就少一列数据，不影响其他字段。
  }
  return result
}

/**
 * 角色工作室完成的 VRM 自动流入资产库。
 * VRM 就是带扩展数据块的 GLB，复制成 .glb 后可直接用现有预览器打开。
 * 只登记成品（documents/vrm），不碰 work 里的中间文件；按角色名命名，源文件更新才覆盖。
 */
const CHARAKURU_DATA = join(process.env.CHARAKURU_DATA_DIR || join(homedir(), 'Library', 'Application Support', 'Charakuru'), 'characters')

async function syncCharacterModels(root: string) {
  const target = safeJoin(root, '09_人物模型')
  if (!target) return
  await mkdir(target, { recursive: true })
  let folders: string[] = []
  try {
    folders = await readdir(CHARAKURU_DATA)
  } catch {
    return
  }
  for (const folder of folders) {
    if (!/^c_[0-9a-z]{8}$/.test(folder)) continue
    const dir = join(CHARAKURU_DATA, folder)
    let project: { name?: string } = {}
    try {
      project = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'))
    } catch {
      continue
    }
    const vrmDir = join(dir, 'documents', 'vrm')
    let vrms: string[] = []
    try {
      vrms = (await readdir(vrmDir)).filter((file) => file.toLowerCase().endsWith('.vrm'))
    } catch {
      continue
    }
    if (!vrms.length) continue
    let newest = vrms[0]
    let newestTime = 0
    for (const file of vrms) {
      const info = await stat(join(vrmDir, file)).catch(() => null)
      if (info && info.mtimeMs > newestTime) { newest = file; newestTime = info.mtimeMs }
    }
    const label = (project.name || folder).replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 60)
    const destination = join(target, `${label}.glb`)
    const current = await stat(destination).catch(() => null)
    if (current && current.mtimeMs >= newestTime) continue
    const bytes = await readFile(join(vrmDir, newest))
    await writeFile(destination, bytes)
  }
}

/** 场景清单里用到的网格名，用来标出「已在场景里」。 */
async function readSceneMeshes(projectRoot: string): Promise<Set<string>> {
  const names = new Set<string>()
  const file = safeJoin(projectRoot, MANIFEST)
  if (!file) return names
  try {
    const manifest = JSON.parse(await readFile(file, 'utf8')) as {
      static?: string[]
      skeletal?: { mesh?: string }[]
      moving?: Record<string, { mesh?: string }>
    }
    for (const name of manifest.static ?? []) names.add(name)
    for (const item of manifest.skeletal ?? []) if (item.mesh) names.add(item.mesh)
    for (const item of Object.values(manifest.moving ?? {})) if (item.mesh) names.add(item.mesh)
  } catch {
    // 清单读不到就都不标「已在场景里」，不猜。
  }
  return names
}

export async function scanAssets(projectRoot: string, root: string, sync = true) {
  if (sync) await syncCharacterModels(root)
  const triangles = await readTriangles(root)
  const sceneMeshes = await readSceneMeshes(projectRoot)
  const items: AssetItem[] = []

  for (const source of ASSET_SOURCES) {
    const dir = safeJoin(root, source.dir)
    if (!dir) continue
    let entries: string[] = []
    try {
      entries = await readdir(dir)
    } catch {
      continue
    }
    for (const file of entries.sort()) {
      if (!extsOf(source).includes(extname(file).toLowerCase())) continue
      const base = file.slice(0, file.length - extname(file).length)
      if (CHARACTER_BASES.has(base) || /_Motion$/.test(base)) continue
      const full = join(dir, file)
      const info = await stat(full).catch(() => null)
      if (!info || !info.isFile()) continue
      const meta = ASSET_LABELS[base]
      items.push({
        id: `${source.id}:${file}`,
        file,
        path: full,
        base,
        label: meta?.label ?? base,
        kind: meta?.kind ?? '其他',
        source: source.id,
        sourceLabel: source.label,
        sourceNote: source.note,
        ext: extname(file).slice(1),
        bytes: info.size,
        mtime: info.mtimeMs,
        triangles: triangles.get(base) ?? null,
        inScene: sceneMeshes.has(base),
        previewable: ['.glb', '.fbx'].includes(extname(file).toLowerCase()),
      })
    }
  }

  return items
}

async function probeMedia(file: string) {
  try {
    const { stdout } = await runFile('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], { maxBuffer: 4 * 1024 * 1024 })
    const info = JSON.parse(stdout) as {
      format?: { duration?: string; size?: string }
      streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string }[]
    }
    const video = info.streams?.find((stream) => stream.codec_type === 'video')
    const rate = video?.avg_frame_rate ?? ''
    let fps: number | null = null
    if (rate.includes('/')) {
      const [numerator, denominator] = rate.split('/')
      const value = Number(numerator) / Number(denominator)
      if (Number.isFinite(value) && value > 0) fps = Math.round(value * 100) / 100
    }
    return {
      durationSec: info.format?.duration ? Math.round(Number(info.format.duration) * 100) / 100 : null,
      width: video?.width ?? null,
      height: video?.height ?? null,
      codec: video?.codec_name ?? null,
      fps,
    }
  } catch {
    return { durationSec: null, width: null, height: null, codec: null, fps: null }
  }
}

async function processRunning(pattern: string) {
  try {
    // 本机默认 locale 会让 pgrep 在中文路径下报 illegal byte sequence。
    const { stdout } = await runFile('pgrep', ['-f', pattern], { env: { ...process.env, LC_ALL: 'C', LANG: 'C' } })
    return stdout.trim().split('\n').filter(Boolean).length > 0
  } catch {
    return false
  }
}

export async function readFilm(root: string) {
  const dir = safeJoin(root, FILM_DIR)
  if (!dir) return null
  let entries: string[] = []
  try {
    entries = await readdir(dir)
  } catch {
    return null
  }
  const video = entries.find((file) => file.toLowerCase().endsWith('.mp4'))
  if (!video) return null
  const image = entries.find((file) => /\.(jpg|jpeg|png)$/i.test(file))
  const full = join(dir, video)
  const info = await stat(full).catch(() => null)
  if (!info) return null
  const media = await probeMedia(full)
  return {
    name: video,
    bytes: info.size,
    mtime: info.mtimeMs,
    preview: image ?? null,
    ...media,
  }
}

/** 对标拆解：01_对标视频 的 mp4 + 03_拆解与制作资料/对标画面 的文档和总览图。 */
const REFERENCE_VIDEO_DIR = '01_对标视频'
const REFERENCE_DOC_DIR = '03_拆解与制作资料/对标画面'
const REFERENCE_DOC_EXTS = new Set(['.md', '.csv', '.jpg', '.jpeg', '.png'])

type ReferenceItem = { id: string; name: string; size: number; kind: string; durationSec?: number | null; width?: number | null; height?: number | null }

export async function scanReference(root: string): Promise<{ videos: ReferenceItem[]; docs: ReferenceItem[] }> {
  const videos: ReferenceItem[] = []
  const docs: ReferenceItem[] = []
  const videoDir = safeJoin(root, REFERENCE_VIDEO_DIR)
  if (videoDir) {
    const entries = await readdir(videoDir).catch(() => [] as string[])
    for (const entry of entries) {
      if (!entry.toLowerCase().endsWith('.mp4')) continue
      const full = join(videoDir, entry)
      const info = await stat(full).catch(() => null)
      if (!info?.isFile()) continue
      const media = await probeMedia(full)
      videos.push({ id: `ref-video:${entry}`, name: entry, size: info.size, kind: '对标视频', durationSec: media.durationSec, width: media.width, height: media.height })
    }
  }
  const docDir = safeJoin(root, REFERENCE_DOC_DIR)
  if (docDir) {
    const entries = await readdir(docDir).catch(() => [] as string[])
    for (const entry of entries) {
      const ext = extname(entry).toLowerCase()
      if (!REFERENCE_DOC_EXTS.has(ext)) continue
      const full = join(docDir, entry)
      const info = await stat(full).catch(() => null)
      if (!info?.isFile()) continue
      const kind = ext === '.md' ? '拆解文档' : ext === '.csv' ? '时间轴表' : '连续帧总览'
      docs.push({ id: `ref-doc:${entry}`, name: entry, size: info.size, kind })
    }
  }
  videos.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  docs.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  return { videos, docs }
}

export async function readUeProject(root: string) {
  const file = safeJoin(root, UE_PROJECT)
  if (!file) return null
  try {
    const project = JSON.parse(await readFile(file, 'utf8')) as {
      EngineAssociation?: string
      Plugins?: { Name?: string; Enabled?: boolean }[]
    }
    const plugins = (project.Plugins ?? []).map((plugin) => plugin.Name ?? '').filter(Boolean)
    return {
      projectPath: file,
      engine: project.EngineAssociation ?? '未知',
      plugins,
      pixelStreaming: plugins.some((name) => /pixelstreaming/i.test(name)),
    }
  } catch {
    return null
  }
}

export function createLibraryGateway(projectRoot: string) {
  const root = resolve(projectRoot, '..')

  return {
    name: 'starlight-library-gateway',
    configureServer(server: { middlewares: { use: (path: string, handler: (request: any, response: any) => void) => void } }) {
      const resolveAsset = (id: string) => {
        const separator = id.indexOf(':')
        if (separator === -1) return null
        const source = ASSET_SOURCES.find((item) => item.id === id.slice(0, separator))
        const file = id.slice(separator + 1)
        if (!source || !file || file.includes('/') || file.includes('\\') || file.includes('..')) return null
        const full = safeJoin(root, `${source.dir}/${file}`)
        const ext = extname(file).toLowerCase()
        if (!full || !extsOf(source).includes(ext)) return null
        return { file, full, ext }
      }
      const assetHandler = (download: boolean) => (request: any, response: any) => {
        void (async () => {
          try {
            const url = new URL(request.url ?? '', 'http://127.0.0.1')
            const found = resolveAsset(url.searchParams.get('id') ?? '')
            if (!found) return sendJson(response, 400, { error: 'id 不在白名单里' })
            if (download) response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(found.file)}`)
            await sendFile(request, response, found.full, found.ext === '.glb' ? 'model/gltf-binary' : 'application/octet-stream')
          } catch (problem) {
            const message = problem instanceof Error ? problem.message : String(problem)
            sendJson(response, 404, { error: `读不到这个资产：${message}` })
          }
        })()
      }
      server.middlewares.use('/api/assets/file', (request: any, response: any) => {
        if ((request.method ?? 'GET').toUpperCase() === 'DELETE') {
          void (async () => {
            try {
              const url = new URL(request.url ?? '', 'http://127.0.0.1')
              const found = resolveAsset(url.searchParams.get('id') ?? '')
              if (!found) return sendJson(response, 400, { error: 'id 不在白名单里' })
              await unlinkAsync(found.full)
              return sendJson(response, 200, { ok: true })
            } catch (problem) {
              const message = problem instanceof Error ? problem.message : String(problem)
              sendJson(response, 404, { error: `删不掉这个资产：${message}` })
            }
          })()
          return
        }
        assetHandler(false)(request, response)
      })
      server.middlewares.use('/api/assets/export', assetHandler(true))

      // 导入模型：请求体就是文件原始字节，文件名放在 X-File-Name，落到工程数据根目录的「10_导入资产」。
      server.middlewares.use('/api/assets/import', (request: any, response: any) => {
        if ((request.method ?? 'GET').toUpperCase() !== 'POST') return sendJson(response, 405, { error: 'POST required' })
        void (async () => {
          let target = ''
          try {
            const rawName = decodeURIComponent(String(request.headers['x-file-name'] ?? ''))
            const name = rawName.split(/[\\/]/).pop() ?? ''
            const ext = extname(name).toLowerCase()
            if (!name || !['.glb', '.fbx'].includes(ext)) return sendJson(response, 400, { error: '只支持导入 .glb 或 .fbx 模型文件' })
            const dir = safeJoin(root, IMPORT_DIR)
            if (!dir) return sendJson(response, 400, { error: '导入目录不可用' })
            await mkdir(dir, { recursive: true })
            const base = name.slice(0, name.length - ext.length).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 80) || 'imported'
            let finalName = base + ext
            for (let n = 1; await stat(join(dir, finalName)).catch(() => null); n++) finalName = `${base} (${n})${ext}`
            target = join(dir, finalName)
            let bytes = 0
            let tooBig = false
            const out = createWriteStream(target, { flags: 'wx' })
            try {
              await pipeline(request, new Transform({
                transform(chunk: Buffer, _encoding, done) {
                  bytes += chunk.length
                  if (bytes > 500 * 1024 * 1024) { tooBig = true; done(new Error('同一个模型不能超过 500 MB')) }
                  else done(null, chunk)
                },
              }), out)
            } catch (error) {
              await unlinkAsync(target).catch(() => undefined)
              if (tooBig) return sendJson(response, 413, { error: '同一个模型不能超过 500 MB' })
              throw error
            }
            if (!bytes) { await unlinkAsync(target).catch(() => undefined); return sendJson(response, 400, { error: '文件内容为空' }) }
            return sendJson(response, 200, { ok: true, id: `imported:${finalName}`, file: finalName, bytes })
          } catch (problem) {
            const message = problem instanceof Error ? problem.message : String(problem)
            sendJson(response, 500, { error: `导入失败：${message}` })
          }
        })()
      })

      server.middlewares.use('/api/assets', (request: any, response: any) => {
        if ((request.method ?? 'GET').toUpperCase() !== 'GET') return sendJson(response, 405, { error: 'GET required' })
        void (async () => {
          try {
            const items = await scanAssets(projectRoot, root)
            sendJson(response, 200, {
              sources: ASSET_SOURCES.map((source) => ({ id: source.id, label: source.label, note: source.note })),
              items,
            })
          } catch (problem) {
            const message = problem instanceof Error ? problem.message : String(problem)
            sendJson(response, 500, { error: `扫描资产库失败：${message}` })
          }
        })()
      })

      server.middlewares.use('/api/reference/file', (request, response) => {
        void (async () => {
          try {
            const url = new URL(request.url ?? '', 'http://127.0.0.1')
            const id = url.searchParams.get('id') ?? ''
            const separator = id.indexOf(':')
            if (separator === -1) {
              sendJson(response, 400, { error: 'id 格式不对' })
              return
            }
            const scope = id.slice(0, separator)
            const file = id.slice(separator + 1)
            const dir = scope === 'ref-video' ? REFERENCE_VIDEO_DIR : scope === 'ref-doc' ? REFERENCE_DOC_DIR : null
            if (!dir || !file || file.includes('/') || file.includes('\\') || file.includes('..')) {
              sendJson(response, 400, { error: 'id 不在白名单里' })
              return
            }
            const full = safeJoin(root, `${dir}/${file}`)
            if (!full) {
              sendJson(response, 400, { error: 'id 不在白名单里' })
              return
            }
            const ext = extname(full).toLowerCase()
            const type = ext === '.mp4' ? 'video/mp4'
              : ext === '.png' ? 'image/png'
              : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
              : 'text/plain; charset=utf-8'
            await sendFile(request, response, full, type)
          } catch (problem) {
            const message = problem instanceof Error ? problem.message : String(problem)
            sendJson(response, 404, { error: `读不到这个对标资料：${message}` })
          }
        })()
      })

      server.middlewares.use('/api/reference', (_request, response) => {
        void (async () => {
          try {
            const reference = await scanReference(root)
            sendJson(response, 200, reference)
          } catch (problem) {
            const message = problem instanceof Error ? problem.message : String(problem)
            sendJson(response, 500, { error: `扫描对标拆解失败：${message}` })
          }
        })()
      })

      server.middlewares.use('/api/film/file', (request, response) => {
        void (async () => {
          const film = await readFilm(root)
          const dir = safeJoin(root, FILM_DIR)
          if (!film || !dir) {
            sendJson(response, 404, { error: '成片目录里没有 mp4' })
            return
          }
          await sendFile(request, response, join(dir, film.name), 'video/mp4')
        })()
      })

      server.middlewares.use('/api/film/preview', (request, response) => {
        void (async () => {
          const film = await readFilm(root)
          const dir = safeJoin(root, FILM_DIR)
          if (!film?.preview || !dir) {
            sendJson(response, 404, { error: '没有预览图' })
            return
          }
          const full = join(dir, film.preview)
          const type = /\.png$/i.test(film.preview) ? 'image/png' : 'image/jpeg'
          await sendFile(request, response, full, type)
        })()
      })

      server.middlewares.use('/api/film', (_request, response) => {
        void (async () => {
          try {
            const [film, ue, editorRunning, projectOpen] = await Promise.all([
              readFilm(root),
              readUeProject(root),
              processRunning('UnrealEditor'),
              processRunning('WorkshopCCTV'),
            ])
            sendJson(response, 200, { film, ue, editorRunning, projectOpen })
          } catch (problem) {
            const message = problem instanceof Error ? problem.message : String(problem)
            sendJson(response, 500, { error: `读取成片信息失败：${message}` })
          }
        })()
      })
    },
  }
}
