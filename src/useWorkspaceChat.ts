import { validatePlanText } from './lib/planClient'
import { startAgent, inspectRun, claimScene, decide, stopRun } from './lib/agentClient'
import type { AgentMode, AgentStep, Artifact, RunView, SceneReceipt, WorkContext } from './lib/agentTypes'
import type { ScenePatch } from './lib/sceneTypes'
import { buildLocalDirectorReply } from './lib/localDirector'
import { useEffect, useEffectEvent, useState } from 'react'
import { ATTACH_MAX_BYTES, checkPlannerHealth, extractAttachment, formatSeconds } from './lib/planChat'
import type { AttachmentResult, PlannerHealth, PlannerTurn, ContentPart } from './lib/planChat'
import type { Plan } from './lib/planTypes'

export type PlanMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  /** 消息生成时就固定下来，刷新或别的状态变化都不会把整屏时间改成当前时间。 */
  time?: string
  /** 真正发给模型的内容：附件正文只进这里，不进气泡，避免把大段原文糊在对话里。 */
  modelText?: string
  /** 这条消息带来的附件签名，用于后续轮次不再重发附件正文。 */
  attachmentKeys?: string[]
  /** 气泡里显示的附件清单 */
  files?: { name: string; summary: string; ok: boolean }[]
  /** 视频附件抽出的关键帧（data URL），随消息发给模型看画面。 */
  images?: string[]
  /** 每张关键帧的时间点（秒），和 images 一一对应。 */
  frameTimes?: number[]
  /** 这条回复是否带来了一份新方案 */
  producedPlan?: boolean
  snapshot?: Plan
  /** 模型自检后仍然没通过校验时，把错误原样带出来 */
  errors?: string[]
  pending?: boolean
  base?: string
  runId?: string
  mode?: AgentMode
  failed?: boolean
  steps?: AgentStep[]
  artifacts?: Artifact[]
  localPatch?: ScenePatch
}

export type PlanChatProps = {
  plan: Plan | null
  planSource: string
  onPlanProposed: (plan: Plan, warnings: string[]) => void
  context: WorkContext
  mode: AgentMode
  applyScene: (patch: ScenePatch) => Promise<SceneReceipt>
  onApprove: () => void
  errors: string[]
  approved: boolean
  approvedRevision: number | null
}

function planKey(plan: Plan | null) {
  return plan ? plan.planId + '/' + plan.revision : ''
}

// 对话历史存本机，刷新后接着聊；新对话时清空。
const chatStorageKey = 'starlight:workshop_cctv:chat'
// 历史会话（Agent 式多对话）：每轮对话自动存成一个会话，可回看、续聊、删除。
const sessionsKey = 'starlight:workshop_cctv:sessions'
// 当前正在聊的会话 id；空字符串表示「刚点了新对话、还没说第一句」。
const currentSessionKey = 'starlight:workshop_cctv:chat:current'

export type ChatSession = {
  id: string
  title: string
  updatedAt: number
  messages: PlanMessage[]
}

function loadStoredMessages(): PlanMessage[] {
  try {
    const raw = window.localStorage.getItem(chatStorageKey)
    if (!raw) return []
    const parsed = JSON.parse(raw) as PlanMessage[]
    if (!Array.isArray(parsed)) return []
    return parsed.filter((message) => message && typeof message.id === 'string' && (message.role === 'user' || message.role === 'assistant'))
  } catch {
    return []
  }
}

function sessionTitle(messages: PlanMessage[]): string {
  const first = messages.find((message) => message.role === 'user')?.text ?? '未命名对话'
  const line = first.split('\n')[0].trim()
  return line.length > 26 ? `${line.slice(0, 26)}…` : line || '未命名对话'
}

function persistSessions(sessions: ChatSession[]) {
  try {
    window.localStorage.setItem(sessionsKey, JSON.stringify(sessions))
  } catch {
    // 存不下就只在当前页面保留。
  }
}

function loadSessions(): ChatSession[] {
  try {
    const raw = window.localStorage.getItem(sessionsKey)
    if (!raw) return []
    const parsed = JSON.parse(raw) as ChatSession[]
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((session) => session && typeof session.id === 'string' && Array.isArray(session.messages))
      .map((session) => ({ ...session, updatedAt: typeof session.updatedAt === 'number' ? session.updatedAt : 0 }))
  } catch {
    return []
  }
}

export function formatStamp(timestamp: number): string {
  if (!timestamp) return ''
  return new Date(timestamp).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** 启动时决定会话列表和当前会话：兼容旧的单对话记录，自动收编成第一个历史会话。 */
function bootstrapHistory(): { sessions: ChatSession[]; currentId: string | null } {
  let sessions = loadSessions()
  if (sessions.length === 0) {
    const legacy = loadStoredMessages()
    if (legacy.length > 0) {
      const first: ChatSession = { id: `s-${Date.now()}`, title: sessionTitle(legacy), updatedAt: Date.now(), messages: legacy }
      sessions = [first]
      persistSessions(sessions)
    }
  }
  sessions = sessions.map(s => ({ ...s, messages: s.messages.map(m => m.pending && !m.runId
    ? { ...m, pending: false, failed: true, text: '上次任务连接已中断，请核查产物。' } : m) }))
  sessions.sort((a, b) => b.updatedAt - a.updatedAt)

  const stored = window.localStorage.getItem(currentSessionKey)
  let currentId: string | null = null
  if (stored === null) currentId = sessions[0]?.id ?? null
  else if (stored !== '' && sessions.some((session) => session.id === stored)) currentId = stored
  else if (stored !== '') currentId = sessions[0]?.id ?? null

  if (currentId) {
    try { window.localStorage.setItem(currentSessionKey, currentId) } catch { /* 忽略 */ }
  }
  return { sessions, currentId }
}

const kindLabels: Record<string, string> = {
  text: '文本',
  pdf: 'PDF',
  word: 'Word',
  excel: '表格',
  ppt: '演示文稿',
  media: '视频 / 音频',
  unknown: '未知格式',
}

type Attachment = {
  id: string
  file: File
  status: 'reading' | 'ready' | 'failed'
  result?: AttachmentResult
  error?: string
}

function nowLabel() {
  return new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

/** 附件芯片上那行小字：读到了什么、读了多少、为什么没读到。 */
export function attachmentSummary(item: Attachment): string {
  if (item.status === 'reading') return '读取中…'
  if (item.status === 'failed') return item.error ?? '没读到内容'
  const result = item.result
  if (!result || !result.ok) return `没读到内容：${result?.note || '格式不支持'}`
  const label = kindLabels[result.kind] ?? result.kind
  if (result.kind === 'media') {
    if (!result.images?.length) return `${label} · 只读参数${result.audioTranscript ? ' · 语音已转写' : result.audioNote ? ' · ' + result.audioNote : ''}`
    const parts = [`已读 ${result.images.length} 帧画面`]
    if (result.timeline) parts.push('画面已转写')
    if (result.audioTranscript) parts.push('语音已转写')
    else if (result.audioNote) parts.push(result.audioNote)
    if (result.timelineNote) parts.push('画面时间线失败')
    return `${label} · ${parts.join(' · ')}`
  }
  return `${label} · ${result.chars} 字${result.truncated ? '（超长已截断）' : ''}`
}

/** 塞给模型的附件块。读不到就明说读不到，不让模型以为它看过素材。 */
function attachmentBlock(item: Attachment, index: number): string {
  const head = `【素材 ${index + 1}】${item.file.name}`
  if (item.status === 'failed') return `${head}（没读到内容：${item.error ?? '解析失败'}）`
  const result = item.result
  if (!result || !result.ok) return `${head}（没读到内容：${result?.note || '格式不支持'}）`
  if (result.kind === 'media') {
    if (result.images?.length) {
      const audio = result.audioTranscript ? '已附本地语音转写' : result.audioNote ? `声音没读到（${result.audioNote}）` : '没有语音轨'
      const timeline = result.timeline ? '已附逐帧画面时间线（每行带时间点，覆盖全片）' : '画面时间线没转成，只有帧图'
      return `${head}（视频：${result.images.length} 张关键帧随本条消息的图片附上，每张前面标了它在视频里的时间点；${timeline}；${audio}。请把帧图、时间线、语音转写合起来读）\n${result.text}`
    }
    return `${head}（视频 / 音频，只有技术参数，画面和声音的内容没读到）\n${result.text}`
  }
  const label = kindLabels[result.kind] ?? result.kind
  return `${head}（${label}，以下是附件内容${result.truncated ? '，超长部分已截断' : ''}）\n${result.text}`
}

export function useWorkspaceChat({ plan, onPlanProposed, context, mode, applyScene }:
  Pick<PlanChatProps, 'plan' | 'onPlanProposed' | 'context' | 'mode' | 'applyScene'>) {
  const [boot] = useState(bootstrapHistory)
  const [sessions, setSessions] = useState<ChatSession[]>(boot.sessions)
  const [activeId, setActiveId] = useState<string | null>(boot.currentId)
  const messages = sessions.find(s => s.id === activeId)?.messages ?? []
  const updateSession = (id: string, update: (items: PlanMessage[]) => PlanMessage[]) => {
    const updatedAt = Date.now()
    setSessions(prev => {
      const next = update(prev.find(s => s.id === id)?.messages ?? [])
      const session = { id, messages: next, title: sessionTitle(next), updatedAt }
      return [session, ...prev.filter(s => s.id !== id)]
    })
  }
  const setMessages = (update: (items: PlanMessage[]) => PlanMessage[]) => {
    if (activeId) updateSession(activeId, update)
  }
  const [draft, setDraft] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const pending = messages.find(m => m.pending)
  const sending = Boolean(pending)
  const [live, setLive] = useState<RunView | null>(null)
  const [deciding, setDeciding] = useState(false)
  const [health, setHealth] = useState<PlannerHealth | null>(null)
  const [requestError, setRequestError] = useState<string | null>(null)
  useEffect(() => {
    void checkPlannerHealth().then(setHealth)
  }, [])

  useEffect(() => {
    try {
      const storage = window.localStorage
      storage.setItem(currentSessionKey, activeId ?? '')
      // 旧键只作兼容镜像，优先保留带帧图的完整会话库。
      const current = sessions.find(s => s.id === activeId)?.messages ?? []
      storage.setItem(chatStorageKey, JSON.stringify(current.map(m => ({ ...m, images: undefined, snapshot: undefined }))))
      // 帧图体积大（最多 36 张），只留在当前内存里；画面内容已转写成时间线文字随 modelText 存下，刷新后模型依然读得到。
      const slim = sessions.map(session => ({
        ...session,
        messages: session.messages.map(m => (m.images?.length ? { ...m, images: undefined } : m)),
      }))
      storage.setItem(sessionsKey, JSON.stringify(slim))
    } catch {
      queueMicrotask(() => setRequestError('浏览器存储空间不足，最新对话可能无法在刷新后恢复。'))
    }
  }, [sessions, activeId])

  /** 打开某个历史会话继续聊。 */
  const openSession = (id: string) => {
    if (sending || id === activeId) return
    setAttachments([])
    setDraft('')
    setRequestError(null)
    const target = sessions.find((session) => session.id === id)
    if (!target) return
    setActiveId(id)
  }

  /** Agent 式新对话：当前会话已自动保存，这里只是开一块空白画布。 */
  const startNewSession = () => {
    if (sending) return
    setDraft('')
    setActiveId(null)
    setAttachments([])
    setRequestError(null)
  }

  /** 删除一个历史会话；删到当前会话则回到空白画布。 */
  const deleteSession = (id: string) => {
    if (sending || !window.confirm('删除这段对话及其执行记录？工程和已生成的资产会保留。')) return
    setSessions(prev => prev.filter(session => session.id !== id))
    if (activeId === id) startNewSession()
  }

  const turnsForModel = (history: PlanMessage[]): PlannerTurn[] => {
    // 每次任务都是独立上下文，模型不会跨轮记住上次的图片：因此最近一条带帧的消息每轮都重带帧图，
    // 追问画面细节时模型仍能看到。更早的带帧消息只留文字，避免重复塞进几百 KB。
    // 附件正文只发一次（之后简短回指），避免每轮重复几千字。
    const sentKeys = new Set<string>()
    const visible = history.filter((message) => !message.pending).slice(-12)
    const lastFramed = visible.reduce((last, message, index) => ((message.images?.length ?? 0) > 0 ? index : last), -1)
    return visible
      .map((message, position) => {
        const keys = message.attachmentKeys ?? []
        const showImages = position === lastFramed && (message.images?.length ?? 0) > 0
        const alreadySent = keys.length > 0 && keys.every((key) => sentKeys.has(key))
        keys.forEach((key) => sentKeys.add(key))
        const content =
          message.modelText && alreadySent && !showImages
            ? `${message.text}\n（本轮附件：${keys.join('、')}；正文已在上文发过，不再重复）`
            : message.modelText ?? message.text
        // 帧图带时间点标注，模型可以精确引用「第几秒」。
        const images = showImages ? message.images ?? [] : []
        if (images.length === 0) return { role: message.role, content }
        const times = message.frameTimes ?? []
        const parts: ContentPart[] = [{ type: 'text', text: content }]
        for (let imageIndex = 0; imageIndex < images.length; imageIndex += 1) {
          const time = times[imageIndex]
          const label = time != null ? `【帧 ${imageIndex + 1} · ${formatSeconds(time)}】` : `【帧 ${imageIndex + 1}】`
          parts.push({ type: 'text', text: label })
          parts.push({ type: 'image_url', image_url: { url: images[imageIndex] } })
        }
        return { role: message.role, content: parts }
      })
  }

  /** 选中文件后立刻解析，发送前就能看到读到了什么。 */
  const addAttachment = (file: File) => {
    const id = `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    if (file.size > ATTACH_MAX_BYTES) {
      setAttachments((items) => [...items, { id, file, status: 'failed', error: `超过 ${Math.round(ATTACH_MAX_BYTES / 1024 / 1024)} MB` }])
      return
    }
    setAttachments((items) => [...items, { id, file, status: 'reading' }])
    void extractAttachment(file)
      .then((result) => setAttachments((items) => items.map((item) => (item.id === id ? { ...item, status: 'ready', result } : item))))
      .catch((problem) => {
        const message = problem instanceof Error ? problem.message : String(problem)
        setAttachments((items) => items.map((item) => (item.id === id ? { ...item, status: 'failed', error: message } : item)))
      })
  }

  const reading = attachments.some((item) => item.status === 'reading')

  const send = async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || sending || reading) return
    const userText = trimmed
    const time = nowLabel()
    const modelText = attachments.length ? `${trimmed}\n\n${attachments.map(attachmentBlock).join('\n\n')}` : undefined
    const attachmentKeys = attachments.map((item) => `${item.file.name}:${item.file.size}`)
    const userMessage: PlanMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: userText,
      time,
      modelText,
      attachmentKeys,
      files: attachments.map((item) => ({ name: item.file.name, summary: attachmentSummary(item), ok: item.status === 'ready' && item.result?.ok === true })),
      images: attachments.flatMap((item) => item.result?.images ?? []),
      frameTimes: attachments.flatMap((item) => item.result?.frameTimes ?? []),
    }
    const pendingId = `a-${Date.now()}`
    const next = [...messages, userMessage]

    const sid = activeId ?? 's-' + crypto.randomUUID()
    if (!activeId) setActiveId(sid)
    const queue = { id: pendingId, role: 'assistant' as const, time, text: '正在准备任务…', pending: true,
      base: planKey(plan), mode }
    updateSession(sid, () => [...next, queue])
    setDraft('')
    setAttachments([])
    setRequestError(null)
    setLive(null)
    try {
      const { id } = await startAgent(sid, mode, context, turnsForModel(next), plan)
      updateSession(sid, items => items.map(m => m.id === pendingId ? { ...m, runId: id } : m))
    } catch (problem) {
      failMessage(sid, pendingId, problem)
    }
  }

  function failMessage(sid: string, id: string, problem: unknown) {
    const text = problem instanceof Error ? problem.message : String(problem)
    updateSession(sid, items => items.map(m => m.id === id ? { ...m, pending: false, text, failed: true } : m))
  }

  const pendingId = pending?.id
  const taskId = pending?.runId
  const finish = useEffectEvent((result: RunView) => {
    if (!pending || taskId !== result.id) return
    let note = ''
    const planChanged = pending.base !== planKey(plan)
    const proposed = result.plan && result.validation?.ok && (result.status === 'completed' || result.status === 'partial')
    if (proposed && result.plan) {
      if (planChanged) note = '\n当前草稿已更新，未写入旧任务的方案。'
      else onPlanProposed(result.plan, result.validation?.warnings ?? [])
    }
    let localPatch: ScenePatch | undefined
    if (result.status === 'failed' && !result.steps.length && pending.mode === 'scene') {
      const local = buildLocalDirectorReply(messages.at(-2)?.text ?? '', { objectId: context.selected, objectLabel: context.selected,
        frame: context.scene.frame, projectId: 'workshop_cctv', sceneVersion: context.scene.version })
      localPatch = local.patch
      note = '\n本地规则 · ' + local.text
    }
    const failed = result.status !== 'completed'
    const text = (result.status === 'partial' ? '部分完成，仍有步骤待核对。\n' : '') + result.reply + note
    const trace = result.steps.map(s => s.label + (s.ok ? '：' : '未完成：') + s.summary).join('\n')
    setMessages(items => items.map(m => m.id === pending.id ? {
      ...m, pending: false, failed, text, localPatch, steps: result.steps, artifacts: result.artifacts, snapshot: result.validation?.ok ? result.plan : undefined,
      modelText: trace ? text + '\n【执行记录】\n' + trace : text, producedPlan: Boolean(proposed && !planChanged),
    } : m))
    setLive(null)
  })

  useEffect(() => {
    if (!pendingId || !taskId) return
    const ctrl = new AbortController()
    let timer = 0
    let retries = 0
    let previous = ''
    const poll = async () => {
      try {
        const result = await inspectRun(taskId, ctrl.signal)
        if (ctrl.signal.aborted) return
        retries = 0
        if (result.status !== 'running' && result.status !== 'waiting') {
          finish(result)
          return
        }
        const key = JSON.stringify([result.approval?.id, result.steps, result.artifacts])
        if (key !== previous) {
          setLive(result)
          previous = key
        }
        timer = window.setTimeout(poll, 450)
      } catch (error) {
        if (ctrl.signal.aborted) return
        if (++retries < 5) timer = window.setTimeout(poll, 1500)
        else {
          if (activeId) failMessage(activeId, pendingId, error)
          setLive(null)
        }
      }
    }
    void poll()
    return () => { ctrl.abort(); window.clearTimeout(timer) }
  }, [taskId, pendingId, activeId])

  const restore = async (snapshot: Plan) => {
    if (sending || !window.confirm('将这版方案载入为新的待审草稿？已审核的时间线会保留。')) return
    const next = { ...snapshot, revision: Math.max(snapshot.revision, plan?.revision ?? 0) + 1 }
    try {
      const check = await validatePlanText(JSON.stringify(next))
      if (!check.ok) throw new Error(check.errors.join('，'))
      onPlanProposed(next, check.warnings)
    } catch (error) { setRequestError(String(error)) }
  }

  const answer = async (approved: boolean) => {
    const action = live?.approval
    if (!live || !action || deciding) return
    setDeciding(true)
    setRequestError(null)
    try {
      if (approved && action.kind === 'scene') await claimScene(live.id, action.id)
      const receipt = approved && action.kind === 'scene' ? await applyScene(action.patch) : undefined
      await decide(live.id, action.id, approved, receipt)
      setLive(prev => prev?.approval?.id === action.id ? { ...prev, approval: undefined } : prev)
    } catch (error) {
      setRequestError(String(error))
    } finally { setDeciding(false) }
  }

  const cancel = async () => {
    if (!taskId || deciding) return
    try { await stopRun(taskId) } catch (error) { setRequestError(String(error)) }
  }

  const applyLocal = async (message: PlanMessage) => {
    if (!message.localPatch) return
    const receipt = await applyScene(message.localPatch)
    setMessages(items => items.map(m => m === message ? { ...m, localPatch: undefined, text: m.text + '\n' + receipt.message } : m))
  }

  return { messages, sessions, activeId, draft, setDraft, attachments, setAttachments, sending, health,
    requestError, setRequestError, openSession, startNewSession, deleteSession, addAttachment, reading, send,
    live, deciding, answer, cancel, taskId, applyLocal, restore }
}

