// 会话框架换成 OpenCode（anomalyco/opencode）：会话、消息、智能体执行都由本机 opencode serve 负责，
// 这里只做前端状态桥接，返回的形状与 useWorkspaceChat 对齐，PlanChat 等界面组件不用改。
import { useEffect, useRef, useState } from 'react'
import { ATTACH_MAX_BYTES, extractAttachment } from './lib/planChat'
import type { AttachmentResult, PlannerHealth } from './lib/planChat'
import type { Plan } from './lib/planTypes'
import type { RunView } from './lib/agentTypes'
import type { ChatSession, PlanMessage } from './useWorkspaceChat'

type Attachment = {
  id: string
  file: File
  status: 'reading' | 'ready' | 'failed'
  result?: AttachmentResult
  error?: string
  /** 选中后立即存进当前工作区的绝对路径。 */
  uploadedPath?: string
}

type SessionInfo = { id: string; title: string; updatedAt: number; dir?: string }

const activeKey = 'starlight:opencode:active'
const workspaceKey = 'starlight:opencode:workspace'

export type FolderWorkspace = { name: string; path: string; updatedAt?: number }

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('文件读取失败'))
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : ''
      const comma = raw.indexOf(',')
      resolve(comma === -1 ? raw : raw.slice(comma + 1))
    }
    reader.readAsDataURL(file)
  })
}

function nowLabel() {
  return new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function sessionTitle(text: string) {
  const line = text.split('\n')[0].trim()
  return line.length > 26 ? `${line.slice(0, 26)}…` : line || '新会话'
}

async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await fetch('/api/oc' + path, {
    method: init?.method ?? 'GET',
    headers: { 'Content-Type': 'application/json' },
    ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error((data as { error?: string }).error || `接口返回 ${response.status}`)
  return data as T
}

export function useOpenCodeChat() {
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [activeId, setActiveId] = useState<string | null>(() => window.localStorage.getItem(activeKey) || null)
  const [draft, setDraft] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [sending, setSending] = useState(false)
  const [taskId, setTaskId] = useState<string | undefined>(undefined)
  const [health, setHealth] = useState<PlannerHealth | null>(null)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [live] = useState<RunView | null>(null)
  const [deciding] = useState(false)
  const [info, setInfo] = useState<SessionInfo[]>([])
  const [dirs, setDirs] = useState<Record<string, string>>({})
  const [workspaces, setWorkspaces] = useState<FolderWorkspace[]>([])
  const [currentWorkspace, setCurrentWorkspace] = useState<string>(() => window.localStorage.getItem(workspaceKey) || '')
  const sendingRef = useRef(false)
  const activeRef = useRef(activeId)
  activeRef.current = activeId

  const messages = sessions.find((session) => session.id === activeId)?.messages ?? []
  const reading = attachments.some((item) => item.status === 'reading')

  const setSessionMessages = (id: string, next: PlanMessage[], title?: string) => {
    setSessions((prev) => {
      const existing = prev.find((item) => item.id === id)
      const session: ChatSession = {
        id,
        title: title || existing?.title || sessionTitle(next.find((m) => m.role === 'user')?.text ?? ''),
        updatedAt: Date.now(),
        messages: next,
      }
      return [session, ...prev.filter((item) => item.id !== id)]
    })
  }

  const refreshList = async () => {
    const data = await api<{ sessions: SessionInfo[] }>('/sessions')
    setInfo(data.sessions)
    setDirs((prev) => {
      const next = { ...prev }
      for (const s of data.sessions) if (s.dir) next[s.id] = s.dir
      return next
    })
    setSessions((prev) => data.sessions.map((s) => {
      const cached = prev.find((item) => item.id === s.id)
      return { id: s.id, title: s.title, updatedAt: s.updatedAt, messages: cached?.messages ?? [] }
    }))
    return data.sessions
  }

  const loadMessages = async (id: string) => {
    const data = await api<{ messages: PlanMessage[]; dir?: string }>(`/sessions/${encodeURIComponent(id)}/messages`)
    setSessionMessages(id, data.messages)
    if (data.dir) setDirs((prev) => ({ ...prev, [id]: data.dir as string }))
    return data.messages
  }

  useEffect(() => {
    let cancelled = false
    const boot = async () => {
      try {
        await refreshWorkspaces().catch(() => {})
        const list = await refreshList()
        if (cancelled) return
        const stored = activeRef.current
        if (stored && list.some((s) => s.id === stored)) await loadMessages(stored)
        else if (list[0]) { setActiveId(list[0].id); await loadMessages(list[0].id) }
      } catch { /* 服务未启动时保持空列表 */ }
      try {
        const h = await api<PlannerHealth>('/health')
        if (!cancelled) setHealth(h)
      } catch {
        if (!cancelled) setHealth({ ok: false, model: '', error: 'OpenCode 服务未启动' })
      }
    }
    void boot()
    return () => { cancelled = true }
  }, [])

  // OpenCode SSE 事件流：token 逐个流回来，运行结束立即接回消息，不再只靠轮询。
  useEffect(() => {
    let es: EventSource | null = null
    try { es = new EventSource('/api/oc/events') } catch { return }
    es.onmessage = (event) => {
      let raw: { sessionID?: unknown; properties?: { sessionID?: unknown; delta?: unknown }; type?: unknown; delta?: unknown }
      try { raw = JSON.parse((event as MessageEvent).data) } catch { return }
      const sid = String(raw.sessionID ?? raw.properties?.sessionID ?? '')
      if (!sid || sid !== activeRef.current) return
      const type = String(raw.type ?? '')
      if (type === 'session.text.delta') {
        const delta = String(raw.delta ?? raw.properties?.delta ?? '')
        if (!delta) return
        setSessions((prev) => prev.map((item) => item.id === sid ? {
          ...item,
          messages: item.messages.map((m) => m.pending && m.role === 'assistant'
            ? { ...m, text: (m.text === '正在思考…' ? '' : m.text) + delta }
            : m),
        } : item))
        return
      }
      if (type === 'session.text.ended' || type.startsWith('session.execution.')) {
        void loadMessages(sid).catch(() => {})
        if (type !== 'session.text.ended') void refreshList().catch(() => {})
      }
    }
    return () => { es?.close() }
  }, [])

  useEffect(() => {
    try {
      if (activeId) window.localStorage.setItem(activeKey, activeId)
      else window.localStorage.removeItem(activeKey)
    } catch { /* 忽略 */ }
  }, [activeId])

  const refreshWorkspaces = async () => {
    const data = await api<{ workspaces: FolderWorkspace[] }>('/workspaces')
    setWorkspaces(data.workspaces)
    setCurrentWorkspace((prev) => {
      if (prev && data.workspaces.some((w) => w.name === prev)) return prev
      const next = data.workspaces[0]?.name || '默认工作区'
      try { window.localStorage.setItem(workspaceKey, next) } catch { /* 忽略 */ }
      return next
    })
    return data.workspaces
  }

  const selectWorkspace = (name: string) => {
    setCurrentWorkspace(name)
    try { window.localStorage.setItem(workspaceKey, name) } catch { /* 忽略 */ }
  }

  const createWorkspace = async (name: string) => {
    const raw = name.trim()
    if (!raw) throw new Error('工作区名称不能为空')
    const data = await api<{ workspace: FolderWorkspace }>('/workspaces', { method: 'POST', body: { name: raw } })
    await refreshWorkspaces()
    selectWorkspace(data.workspace.name)
    return data.workspace
  }

  const openSession = (id: string) => {
    if (sendingRef.current || id === activeRef.current) return
    setDraft('')
    setAttachments([])
    setRequestError(null)
    setActiveId(id)
    void loadMessages(id).catch((error) => setRequestError(String((error as Error).message || error)))
  }

  const startNewSession = () => {
    if (sendingRef.current) return
    setDraft('')
    setAttachments([])
    setActiveId(null)
    setRequestError(null)
  }

  const deleteSession = async (id: string) => {
    if (sendingRef.current || !window.confirm('删除这段对话？')) return
    try {
      await api(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' })
      setSessions((prev) => prev.filter((s) => s.id !== id))
      if (activeId === id) startNewSession()
      await refreshList()
    } catch (error) {
      setRequestError(String((error as Error).message || error))
    }
  }

  const addAttachment = (file: File) => {
    const id = `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    if (file.size > ATTACH_MAX_BYTES) {
      setAttachments((items) => [...items, { id, file, status: 'failed', error: `超过 ${Math.round(ATTACH_MAX_BYTES / 1024 / 1024)} MB` }])
      return
    }
    setAttachments((items) => [...items, { id, file, status: 'reading' }])
    void extractAttachment(file)
      .then(async (result) => {
        setAttachments((items) => items.map((item) => (item.id === id ? { ...item, status: 'ready', result } : item)))
        // 附件立刻存进当前工作区：电脑上马上能看到，不等发送。
        try {
          const data = await fileToBase64(file)
          const up = await api<{ path: string }>(`/workspaces/${encodeURIComponent(currentWorkspace || '默认工作区')}/upload`, { method: 'POST', body: { name: file.name, data } })
          setAttachments((items) => items.map((item) => (item.id === id ? { ...item, uploadedPath: up.path } : item)))
        } catch { /* 发送时再存进会话工作区 */ }
      })
      .catch((problem) => {
        const message = problem instanceof Error ? problem.message : String(problem)
        setAttachments((items) => items.map((item) => (item.id === id ? { ...item, status: 'failed', error: message } : item)))
      })
  }

  const pollUntilDone = async (id: string, sentText: string) => {
    const deadline = Date.now() + 10 * 60 * 1000
    let sawAssistant = false
    while (Date.now() < deadline && sendingRef.current) {
      await new Promise((resolve) => setTimeout(resolve, 1200))
      try {
        const data = await api<{ messages: PlanMessage[]; running: boolean }>(`/sessions/${encodeURIComponent(id)}/messages`)
        setSessionMessages(id, data.messages)
        const last = [...data.messages].reverse().find((m) => m.role === 'assistant')
        if (last && !last.pending && last.text) sawAssistant = true
        if (!data.running && (sawAssistant || !data.messages.some((m) => m.pending && m.role === 'assistant'))) {
          if (sawAssistant || data.messages.length > 0) break
        }
      } catch { /* 下一轮再试 */ }
    }
    void sentText
  }

  const send = async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || sendingRef.current || reading) return
    sendingRef.current = true
    setSending(true)
    setDraft('')
    setRequestError(null)
    const currentAttachments = attachments
    const files = currentAttachments.map((item) => ({ name: item.file.name, summary: item.status === 'reading' ? '读取中…' : item.status === 'failed' ? (item.error ?? '读取失败') : `已读取 ${item.result?.chars ?? 0} 字`, ok: item.status === 'ready' && item.result?.ok === true }))
    setAttachments([])
    let id = activeRef.current
    try {
      if (!id) {
        const created = await api<{ session: SessionInfo }>('/sessions', { method: 'POST', body: { title: sessionTitle(trimmed), workspace: currentWorkspace || undefined } })
        id = created.session.id
        setActiveId(id)
        activeRef.current = id
        if (created.session.dir) setDirs((prev) => ({ ...prev, [id as string]: created.session.dir as string }))
        setSessionMessages(id, [], created.session.title)
      }
      const sid = id
      // 视频等附件：原文件存进会话工作区，抽出的关键帧作为图片文件交给 OpenCode，时间线/语音转写进正文。
      const extraText: string[] = []
      const ocFiles: { uri: string; name?: string }[] = []
      for (const item of currentAttachments) {
        const result = item.result
        const isMedia = result?.kind === 'media' || /^video\//.test(item.file.type)
        if (isMedia) {
          if (item.uploadedPath) {
            extraText.push(`【视频附件】${item.file.name} 已存入工作区：${item.uploadedPath}`)
          } else try {
            const data = await fileToBase64(item.file)
            const up = await api<{ path: string; dir?: string }>(`/sessions/${encodeURIComponent(sid)}/upload`, { method: 'POST', body: { name: item.file.name, data } })
            extraText.push(`【视频附件】${item.file.name} 已上传到会话工作区：${up.path}`)
            if (up.dir) setDirs((prev) => ({ ...prev, [sid]: up.dir as string }))
          } catch (error) {
            extraText.push(`【视频附件】${item.file.name} 保存到会话工作区失败：${String((error as Error).message || error)}`)
          }
          const images = result?.images ?? []
          const times = result?.frameTimes ?? []
          images.slice(0, 12).forEach((image, index) => {
            ocFiles.push({ uri: image, name: `关键帧 ${index + 1}${times[index] != null ? ` · ${times[index]}s` : ''}` })
          })
        } else if (item.file.type.startsWith('image/')) {
          const data = await fileToBase64(item.file)
          ocFiles.push({ uri: `data:${item.file.type};base64,${data}`, name: item.file.name })
        }
      }
      const modelText = [
        trimmed,
        ...currentAttachments.map((item) => `【附件】${item.file.name}\n${item.result?.text ?? item.error ?? ''}`),
        ...extraText,
      ].join('\n\n')
      const localUser: PlanMessage = { id: `u-${Date.now()}`, role: 'user', text: trimmed, time: nowLabel(), ...(files.length ? { files } : {}) }
      setSessionMessages(sid, [...(sessions.find((s) => s.id === sid)?.messages ?? []), localUser, { id: `a-${Date.now()}`, role: 'assistant', text: '正在思考…', pending: true, time: nowLabel() }])
      setTaskId(id)
      await api(`/sessions/${encodeURIComponent(sid)}/prompt`, { method: 'POST', body: { text: modelText, ...(ocFiles.length ? { files: ocFiles } : {}) } })
      await pollUntilDone(id, trimmed)
      await refreshList()
    } catch (error) {
      const message = String((error as Error).message || error)
      setRequestError(message)
      if (id) setSessionMessages(id, [...(sessions.find((s) => s.id === id)?.messages ?? []), { id: `a-${Date.now()}`, role: 'assistant', text: message, failed: true, time: nowLabel() }])
    } finally {
      sendingRef.current = false
      setSending(false)
      setTaskId(undefined)
    }
  }

  const cancel = async () => {
    if (activeRef.current) {
      try { await api(`/sessions/${encodeURIComponent(activeRef.current)}/stop`, { method: 'POST' }) } catch { /* 忽略 */ }
    }
  }

  // 工作区文件操作（真实落盘）：浏览、预览、新建、上传、删除、访达打开。
  const listWorkspaceFiles = (name: string) =>
    api<{ dir: string; files: { path: string; bytes: number; dir: boolean }[] }>(`/workspaces/${encodeURIComponent(name)}/files`)
  const readWorkspaceFile = (name: string, path: string) =>
    api<{ content: string; bytes: number; truncated: boolean }>(`/workspaces/${encodeURIComponent(name)}/file?path=${encodeURIComponent(path)}`)
  const writeWorkspaceFile = (name: string, path: string, content: string) =>
    api(`/workspaces/${encodeURIComponent(name)}/file`, { method: 'POST', body: { path, content } })
  const makeWorkspaceDir = (name: string, path: string) =>
    api(`/workspaces/${encodeURIComponent(name)}/mkdir`, { method: 'POST', body: { path } })
  const uploadWorkspaceFile = async (name: string, file: File) => {
    const data = await fileToBase64(file)
    return api<{ path: string }>(`/workspaces/${encodeURIComponent(name)}/upload`, { method: 'POST', body: { name: file.name, data } })
  }
  const deleteWorkspaceFile = (name: string, path: string) =>
    api(`/workspaces/${encodeURIComponent(name)}/file?path=${encodeURIComponent(path)}`, { method: 'DELETE' })
  const openInFinder = (path: string) => api('/open', { method: 'POST', body: { path } })

  return {
    workspaces, currentWorkspace, selectWorkspace, createWorkspace, refreshWorkspaces,
    listWorkspaceFiles, readWorkspaceFile, writeWorkspaceFile, makeWorkspaceDir, uploadWorkspaceFile, deleteWorkspaceFile, openInFinder,
    workspaceDir: activeId ? dirs[activeId] ?? null : null,
    messages, sessions: sessions.length ? sessions : info.map((s) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt, messages: [] as PlanMessage[] })),
    activeId, draft, setDraft, attachments, setAttachments, sending, health, requestError, setRequestError,
    openSession, startNewSession, deleteSession, addAttachment, reading, send, live, deciding,
    answer: async (_approved: boolean) => { void _approved }, cancel, taskId, applyLocal: async (_message: PlanMessage) => { void _message },
    restore: async (_snapshot: Plan) => { void _snapshot },
  }
}
