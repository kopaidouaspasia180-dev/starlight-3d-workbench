import { Download, FolderInput } from 'lucide-react'
import { useRef } from 'react'
import type { ChatSession, PlanMessage } from './useWorkspaceChat'
import { loadPlanText } from './lib/planClient'

const prefix = 'starlight:workshop_cctv:'
const read = (name: string) => JSON.parse(localStorage.getItem(prefix + name) || 'null')
const format = 'starlight-archive-v1'

// 迁移可见文字和当前草稿。附件原文、关键帧、工具指令、审批与任务句柄都留在原端。
function cleanSession(s: ChatSession) {
  if (!s || typeof s.id !== 'string' || typeof s.title !== 'string' || !Array.isArray(s.messages)) throw Error()
  const messages = s.messages.filter(m => !m.pending).map((m: PlanMessage) => {
    if (typeof m.text !== 'string' || typeof m.id !== 'string' || !['user','assistant'].includes(m.role)) throw Error()
    return { id: m.id, role: m.role, text: m.text, time: typeof m.time === 'string' ? m.time : undefined }
  })
  return { id:s.id, title:s.title, updatedAt:Number.isFinite(s.updatedAt) ? s.updatedAt : Date.now(), messages }
}
function download() {
  try {
    const sessions = (read('sessions') ?? []).map(cleanSession)
    const plan = read('plan')?.planResult?.plan ?? null
    if (!sessions.length && !plan) return alert('还没有可导出的会话或草稿。')
    const file = new Blob([JSON.stringify({format,sessions,plan})], {type:'application/json'})
    const link = document.createElement('a')
    link.href = URL.createObjectURL(file)
    link.download = '星际思维-会话与草稿.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  } catch { alert('导出失败，请检查本机存储。') }
}
async function restore(file: File) {
  try {
    if (file.size > 10 * 1024 * 1024) throw Error()
    const data = JSON.parse(await file.text())
    if (data.format !== format || !Array.isArray(data.sessions)) throw Error()
    const current: ChatSession[] = read('sessions') ?? []
    const seen = new Set(current.map(s => s.id))
    const imported = data.sessions.map(cleanSession).filter((s:ChatSession) => {
      if (seen.has(s.id) || !s.messages.length) return false
      seen.add(s.id)
      return true
    })
    const saved = read('plan')
    const result = data.plan && !saved?.planResult?.plan && !saved?.approvedPlan
      ? await loadPlanText(JSON.stringify(data.plan), '网页版导入') : null
    const hint = result?.status === 'ready' ? '草稿将导入为待审核版本。'
      : data.plan ? '已有草稿或校验未通过，跳过草稿。' : ''
    if (!imported.length && result?.status !== 'ready') return alert('没有可新增的会话。' + hint)
    if (!confirm('导入 ' + imported.length + ' 个会话的文字记录？' + hint + '已有记录保留。请只导入自己导出的文件。')) return
    const old = localStorage.getItem(prefix + 'sessions')
    try {
      if (imported.length) localStorage.setItem(prefix + 'sessions',JSON.stringify([...current,...imported]))
      if (result?.status === 'ready') localStorage.setItem(prefix + 'plan',JSON.stringify({planResult:result,approvedPlan:null,approvedRevision:null}))
    } catch {
      if (old === null) localStorage.removeItem(prefix + 'sessions')
      else localStorage.setItem(prefix + 'sessions',old)
      throw Error()
    }
    location.reload()
  } catch { alert('导入失败，请检查文件格式和本机存储空间。') }
}
export default function Transfer({desktop,busy}:{desktop:boolean;busy:boolean}) {
  const picker = useRef<HTMLInputElement>(null)
  return <>
    <button className="transfer-link" disabled={busy} onClick={() => desktop ? picker.current?.click() : download()}>
      {desktop ? <FolderInput size={14} /> : <Download size={14} />}
      {desktop ? '导入网页版记录' : '导出会话与草稿'}
    </button>
    <input hidden type="file" accept=".json" ref={picker} onChange={e => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (file && !busy) void restore(file)
    }} />
  </>
}
