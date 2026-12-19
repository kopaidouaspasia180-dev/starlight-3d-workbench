// 视频画面时间线转写：浏览器抽好关键帧后，分批交给视觉模型逐帧写「看到什么」。
// 结果是一份带时间点的文字记录，随附件正文保留在对话上下文里——整段视频的画面内容从「12 张静帧」变成「可检索的时间线」。
import type { IncomingMessage } from 'node:http'
import { callWorkbenchChat, type ChatPart } from './llm.js'

const MAX_FRAMES = 36
const BATCH_SIZE = 6
const UPSTREAM_TIMEOUT_MS = 100000
const BODY_LIMIT = 32 * 1024 * 1024

type FrameInput = { time: number; image: string }

const DIGEST_RULES = `你是视频画面转写器，只描述每张图里真实可见的内容，用中文。
对每一张图输出且只输出一行，格式严格为：
分:秒 | 画面：<场景、人物、设备、位置关系> | 动作：<这一帧正在发生什么> | 文字：<画面里的字幕、标牌、屏幕字；没有写「无」> | 风险：<能直接看到的安全隐患；没有写「无」>
时间必须用图前面标注的时间点（如 0:14）。只写看得见的，绝不推测图与图之间发生了什么，不写「可能」「似乎」。一行不超过 90 字。`

function clock(seconds: number) {
  const total = Math.max(0, Math.round(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function readBody(request: IncomingMessage, limit: number) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('画面转写请求过大'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function parseFrames(value: unknown): FrameInput[] {
  if (!Array.isArray(value)) throw new Error('缺少关键帧')
  const frames = value.slice(0, MAX_FRAMES).map((item) => {
    const frame = item as { time?: unknown; image?: unknown }
    const time = Number(frame.time)
    const image = typeof frame.image === 'string' ? frame.image : ''
    if (!Number.isFinite(time) || time < 0) throw new Error('关键帧时间点有误')
    if (!/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) throw new Error('关键帧只接受本地图片')
    return { time, image }
  })
  if (frames.length === 0) throw new Error('缺少关键帧')
  return frames
}

async function digestBatch(frames: FrameInput[], index: number, total: number): Promise<string> {
  const parts: ChatPart[] = []
  const range = `${clock(frames[0].time)}–${clock(frames.at(-1)!.time)}`
  parts.push({ type: 'text', text: `下面 ${frames.length} 张关键帧来自同一段视频（第 ${index + 1}/${total} 批，时间段 ${range}），按时间顺序排列：` })
  for (const frame of frames) {
    parts.push({ type: 'text', text: `【${clock(frame.time)}】` })
    parts.push({ type: 'image_url', image_url: { url: frame.image } })
  }
  parts.push({ type: 'text', text: `请为以上 ${frames.length} 帧各输出一行，格式：分:秒 | 画面：… | 动作：… | 文字：… | 风险：…` })
  const reply = await callWorkbenchChat(
    [{ role: 'system', content: DIGEST_RULES }, { role: 'user', content: parts }],
    { temperature: 0.1, maxTokens: 2400, timeoutMs: UPSTREAM_TIMEOUT_MS },
  )
  return reply
}

/** 把多批输出合并成按时间排序的逐帧记录；无法解析时间点的行按原顺序保留。 */
export function mergeTimeline(blocks: string[]): string {
  const lines: { order: number; seconds: number | null; text: string }[] = []
  let order = 0
  for (const block of blocks) {
    const cleaned = block.replace(/```[a-z]*\n?/gi, '').trim()
    if (!cleaned) continue
    for (const rawLine of cleaned.split(/\r?\n/)) {
      const text = rawLine.trim().replace(/^[-*•\s]+/, '')
      if (!text || /^(好的|以下|根据|注：|说明)/.test(text)) continue
      const match = /^(\d{1,2}):(\d{2})/.exec(text)
      const seconds = match ? Number(match[1]) * 60 + Number(match[2]) : null
      lines.push({ order: order++, seconds, text })
    }
  }
  const allTimed = lines.length > 0 && lines.every((line) => line.seconds !== null)
  if (allTimed) lines.sort((a, b) => a.seconds! - b.seconds! || a.order - b.order)
  const seen = new Set<string>()
  const output: string[] = []
  for (const line of lines) {
    if (seen.has(line.text)) continue
    seen.add(line.text)
    output.push(line.text)
  }
  return output.join('\n')
}

export function createVideoDigestGateway() {
  return {
    name: 'starlight-video-digest-gateway',
    configureServer(server: { middlewares: { use: (path: string, handler: (request: any, response: any) => void) => void } }) {
      server.middlewares.use('/api/plan/video-digest', (request, response) => {
        const send = (status: number, payload: unknown) => {
          response.statusCode = status
          response.setHeader('Content-Type', 'application/json; charset=utf-8')
          response.setHeader('Cache-Control', 'no-store')
          response.end(JSON.stringify(payload))
        }
        const host = request.headers.host ?? ''
        if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
            (request.headers.origin && request.headers.origin !== 'http://' + host) ||
            (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin')) {
          send(403, { ok: false, error: '仅允许本机工作台访问。' })
          return
        }
        if (request.method !== 'POST') {
          send(405, { ok: false, error: 'POST required' })
          return
        }
        void (async () => {
          try {
            const body = JSON.parse(await readBody(request, BODY_LIMIT)) as { frames?: unknown }
            const frames = parseFrames(body.frames)
            const batches: FrameInput[][] = []
            for (let i = 0; i < frames.length; i += BATCH_SIZE) batches.push(frames.slice(i, i + BATCH_SIZE))
            const results = await Promise.all(batches.map(async (batch, index) => {
              try {
                return { ok: true as const, text: await digestBatch(batch, index, batches.length) }
              } catch (problem) {
                return { ok: false as const, note: problem instanceof Error ? problem.message : String(problem) }
              }
            }))
            const good = results.filter((item) => item.ok) as { ok: true; text: string }[]
            if (good.length === 0) {
              send(502, { ok: false, error: '画面逐帧转写没有成功，请稍后重试或减少视频时长。' })
              return
            }
            const timeline = mergeTimeline(good.map((item) => item.text))
            send(200, {
              ok: true,
              timeline,
              frames: frames.length,
              batches: batches.length,
              failedBatches: results.length - good.length,
            })
          } catch (problem) {
            send(400, { ok: false, error: problem instanceof Error ? problem.message : '画面转写请求有误。' })
          }
        })()
      })
    },
  }
}
