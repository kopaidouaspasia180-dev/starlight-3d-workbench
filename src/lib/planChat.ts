/**
 * 对话式规划的客户端。
 *
 * 规则校验仍然只有 plan/validate_plan.py 一份实现：
 * 后端拿到模型产出的方案后直接调它，前端不重复写规则。
 */

import { validatePlanText } from './planClient'
import type { Plan, PlanValidation } from './planTypes'

export type PlannerHealth = { ok: boolean; model: string; error?: string }

export type PlannerReply = {
  reply: string
  plan: unknown | null
  validation: PlanValidation | null
  attempts: number
}

export type PlannerTurn = {
  role: 'user' | 'assistant'
  content: string | ContentPart[]
}

/** OpenAI 图文混合消息的一块内容。 */
export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

/** 附件解析结果。ok 为 false 时 text 为空，note 说明为什么没读到。 */
export type AttachmentResult = {
  name: string
  ok: boolean
  kind: string
  text: string
  truncated: boolean
  note: string
  chars: number
  /** 视频附件抽出的关键帧（data URL）。 */
  images?: string[]
  /** 每张关键帧在视频里的时间点（秒），和 images 一一对应。 */
  frameTimes?: number[]
  /** 整段视频逐帧转写成的画面时间线文字（每行带时间点）。 */
  timeline?: string
  /** 画面时间线没转成时的一句原因。 */
  timelineNote?: string
  /** 本地语音转写全文。 */
  audioTranscript?: string
  /** 有音轨但没转成时的一句原因。 */
  audioNote?: string
}

/** 单个附件的大小上限，和服务端保持一致。 */
export const ATTACH_MAX_BYTES = 40 * 1024 * 1024

async function readError(response: Response) {
  const payload = (await response.json().catch(() => null)) as { error?: string } | null
  return payload?.error ?? `接口返回 ${response.status}`
}

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('文件读取失败'))
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      resolve(comma === -1 ? result : result.slice(comma + 1))
    }
    reader.readAsDataURL(file)
  })
}

/** 把附件交给服务端解析成文字。读不出内容时服务端会如实返回 ok:false，不猜。 */
export async function extractAttachment(file: File): Promise<AttachmentResult> {
  const data = await fileToBase64(file)
  const response = await fetch('/api/plan/attach', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(120000),
    body: JSON.stringify({ name: file.name, data }),
  })
  if (!response.ok) throw new Error(await readError(response))
  const result = (await response.json()) as AttachmentResult
  // 视频 / 音频：服务端读参数并在本地听写语音；画面由浏览器抽帧 + 逐帧转写成时间线补上。
  if (result.ok && result.kind === 'media') {
    const frames = await extractVideoFrames(file).catch(() => ({ images: [], times: [] }))
    if (frames.images.length > 0) {
      result.images = frames.images
      result.frameTimes = frames.times
      try {
        const digest = await digestVideoFrames(frames)
        if (digest.ok && digest.timeline) {
          result.timeline = digest.timeline
          result.text = `${result.text}\n【画面时间线（逐帧转写：分:秒 | 画面 | 动作 | 文字 | 风险）】\n${digest.timeline}`
        } else {
          result.timelineNote = digest.error ?? '画面时间线没有转成'
        }
      } catch {
        result.timelineNote = '画面时间线没有转成'
      }
    }
  }
  return result
}

/** 把抽出的关键帧交给服务端逐帧转写成带时间点的画面时间线。 */
export async function digestVideoFrames(frames: VideoFrameResult): Promise<{ ok: boolean; timeline?: string; error?: string }> {
  const response = await fetch('/api/plan/video-digest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(105000),
    body: JSON.stringify({ frames: frames.times.map((time, index) => ({ time, image: frames.images[index] })) }),
  })
  const payload = (await response.json().catch(() => null)) as { ok?: boolean; timeline?: string; error?: string } | null
  if (!response.ok || !payload?.ok) return { ok: false, error: payload?.error ?? `接口返回 ${response.status}` }
  return { ok: true, timeline: payload.timeline ?? '' }
}

/** 抽帧结果：images 和 times 一一对应，times 是每帧在视频里的秒数。 */
export type VideoFrameResult = { images: string[]; times: number[] }

function seekTo(video: HTMLVideoElement, time: number, timeoutMs = 1500): Promise<void> {
  return new Promise<void>((resolve) => {
    const done = () => {
      video.removeEventListener('seeked', done)
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(done, timeoutMs)
    video.addEventListener('seeked', done)
    video.currentTime = time
  })
}

/** 拿一个 8×8 灰度网格，用来比较两帧画面差多大（与分辨率无关的粗略指纹）。 */
function gridFingerprint(video: HTMLVideoElement, canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
  context.drawImage(video, 0, 0, canvas.width, canvas.height)
  const cells = 8
  const cellW = Math.floor(canvas.width / cells)
  const cellH = Math.floor(canvas.height / cells)
  const grid: number[] = []
  for (let gy = 0; gy < cells; gy += 1) {
    for (let gx = 0; gx < cells; gx += 1) {
      const data = context.getImageData(gx * cellW, gy * cellH, cellW, cellH).data
      let sum = 0
      for (let i = 0; i < data.length; i += 4) sum += (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000
      grid.push(sum / (cellW * cellH))
    }
  }
  return grid
}

function gridDiff(a: number[], b: number[]) {
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff += Math.abs(a[i] - b[i])
  return diff
}

/** 秒数转 0:08 这种标签，给帧图时间戳用。 */
export function formatSeconds(seconds: number) {
  const total = Math.max(0, Math.round(seconds))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/**
 * 浏览器里给视频抽关键帧，两遍扫：
 * 第一遍低分辨率扫一遍全片，算相邻画面的差异，找出画面变化最大的时刻（镜头切换、动作、突发瞬间）；
 * 第二遍把这些时刻 + 首中尾锚点按高分辨率取帧。
 * 帧数随时长自适应：约每 1.5 秒一帧，12–36 帧，所有时间点后面还会逐帧转写成文字时间线。
 */
export async function extractVideoFrames(file: File, count?: number): Promise<VideoFrameResult> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.preload = 'auto'
  video.src = url
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('视频解码超时')), 8000)
      video.onloadedmetadata = () => { clearTimeout(timer); resolve() }
      video.onerror = () => { clearTimeout(timer); reject(new Error('浏览器解码不了这个视频')) }
    })
    const duration = video.duration
    if (!video.videoWidth || !video.videoHeight || !Number.isFinite(duration) || duration <= 0) return { images: [], times: [] }

    // —— 第一遍：低分辨率扫候选帧，找画面变化最大的时刻 ——
    const smallCanvas = document.createElement('canvas')
    smallCanvas.width = 64
    smallCanvas.height = Math.max(1, Math.round((64 * (video.videoHeight || 64)) / (video.videoWidth || 64)))
    const smallContext = smallCanvas.getContext('2d', { willReadFrequently: true })
    if (!smallContext) return { images: [], times: [] }

    const targetCount = count ?? Math.min(36, Math.max(12, Math.ceil(duration / 1.5)))
    // 候选点至少是目标帧数的两倍，才能既照顾画面变化又铺满时间线。
    const candidateCount = Math.min(72, Math.max(targetCount * 2, 24))
    const step = duration / candidateCount
    const candidates: { time: number; diff: number }[] = []
    let previous: number[] | null = null
    for (let index = 0; index < candidateCount; index += 1) {
      const time = Math.min(step * (index + 0.5), Math.max(duration - 0.05, 0))
      await seekTo(video, time, 900)
      const grid = gridFingerprint(video, smallCanvas, smallContext)
      const diff = previous ? gridDiff(grid, previous) : 0
      candidates.push({ time, diff })
      previous = grid
    }

    // 选中：变化最大的帧（画面切了、有人动了、出事了）+ 首中尾锚点，保证静帧视频也有覆盖。
    const anchors = [0.08, 0.5, 0.92].map((ratio) => Math.min(candidateCount - 1, Math.round(candidateCount * ratio)))
    const sortedByDiff = candidates.map((item, index) => ({ ...item, index })).sort((a, b) => b.diff - a.diff)
    const selected = new Set<number>(anchors)
    for (const item of sortedByDiff) {
      if (selected.size >= targetCount) break
      // 跳过和锚点/已选帧挨得太近的候选，别把帧数浪费在同一瞬间。
      const near = [...selected].some((index) => Math.abs(index - item.index) <= 1)
      if (!near) selected.add(item.index)
    }
    // 变化不够（画面基本不动）时，用均匀点补齐到 targetCount。
    if (selected.size < targetCount) {
      for (let index = 0; index < candidateCount && selected.size < targetCount; index += 1) {
        const near = [...selected].some((picked) => Math.abs(picked - index) <= 1)
        if (!near) selected.add(index)
      }
    }
    const pickedTimes = [...selected].sort((a, b) => a - b).map((index) => candidates[index].time)

    // —— 第二遍：取帧（够看清画面与字幕，又不至于把请求撑爆） ——
    const width = 360
    const scale = Math.min(1, width / (video.videoWidth || width))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round((video.videoWidth || width) * scale))
    canvas.height = Math.max(1, Math.round((video.videoHeight || width) * scale))
    const context = canvas.getContext('2d')
    if (!context) return { images: [], times: [] }

    const images: string[] = []
    const times: number[] = []
    for (const time of pickedTimes) {
      await seekTo(video, Math.min(time, Math.max(duration - 0.1, 0)))
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      images.push(canvas.toDataURL('image/jpeg', 0.55))
      times.push(Math.round(time * 10) / 10)
    }
    return { images, times }
  } finally {
    video.onloadedmetadata = null
    video.onerror = null
    video.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

export async function checkPlannerHealth(): Promise<PlannerHealth> {
  try {
    const response = await fetch('/api/agent/health')
    if (!response.ok) return { ok: false, model: '', error: `接口返回 ${response.status}` }
    return (await response.json()) as PlannerHealth
  } catch {
    return { ok: false, model: '', error: '服务没有响应' }
  }
}

/** 一次对话请求。带上当前方案，模型才能在原方案上改而不是从头编。 */
export async function sendPlannerTurn(turns: PlannerTurn[], currentPlan: Plan | null): Promise<PlannerReply> {
  const response = await fetch('/api/plan/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: turns, plan: currentPlan }),
  })
  if (!response.ok) throw new Error(await readError(response))
  return (await response.json()) as PlannerReply
}

/**
 * 人工直接改 JSON 时用：先让校验器过一遍，通过才返回方案对象。
 * 不通过的方案一律拿不到 plan，界面也就没机会把它铺到时间线上。
 */
export async function validateAndRead(text: string): Promise<{ plan: Plan; warnings: string[] } | { errors: string[]; warnings: string[] }> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { errors: ['方案不是合法的 JSON'], warnings: [] }
  }
  const validation = await validatePlanText(text)
  if (!validation.ok) return { errors: validation.errors, warnings: validation.warnings }
  return { plan: parsed as Plan, warnings: validation.warnings }
}
