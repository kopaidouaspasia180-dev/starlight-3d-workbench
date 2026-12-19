// 工作区文件面板：工程工作区里的真实文件（Finder 里能看到同一个文件夹）。
// 支持：刷新、在访达打开、新建文件、新建文件夹、上传文件、预览、删除。
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ExternalLink, FileText, FolderOpen, Loader2, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import type { useOpenCodeChat } from './useOpenCodeChat'

type FileEntry = { path: string; bytes: number; dir: boolean }

function sizeLabel(bytes: number) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export default function WorkspaceFiles({ chat }: { chat: ReturnType<typeof useOpenCodeChat> }) {
  const name = chat.currentWorkspace
  const [files, setFiles] = useState<FileEntry[]>([])
  const [root, setRoot] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{ path: string; content: string; truncated: boolean } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const [creating, setCreating] = useState<'file' | 'dir' | null>(null)
  const [dragging, setDragging] = useState(false)
  const serial = useRef(0)
  const load = () => {
    const ticket = ++serial.current
    return chat.listWorkspaceFiles(name).then(data => {
      if (ticket !== serial.current) return
      setError('')
      setFiles(data.files)
      setRoot(data.dir)
    }).catch(problem => {
      if (ticket === serial.current) setError(String((problem as Error).message || problem))
    }).finally(() => {
      if (ticket === serial.current) setBusy(false)
    })
  }

  const refresh = () => {
    setBusy(true)
    return load()
  }
  const reload = useEffectEvent(load)
  useEffect(() => { void reload() }, [name, chat.fileRevision])

  const create = async (data: FormData) => {
    const path = String(data.get('path') || '').trim()
    if (!path) return
    try {
      if (creating === 'dir') await chat.makeWorkspaceDir(name, path)
      else await chat.writeWorkspaceFile(name, path, String(data.get('content') || ''))
      setCreating(null)
      await refresh()
    } catch (e) { setError((e as Error).message) }
  }

  const onUpload = (list: FileList | null) => {
    const picked = Array.from(list ?? [])
    if (!picked.length) return
    setBusy(true)
    void Promise.allSettled(picked.map((file) => chat.uploadWorkspaceFile(name, file))).then(async results => {
      await refresh()
      const errors = results.flatMap((r, i) => r.status === 'rejected' ? [picked[i].name + ' · ' + r.reason.message] : [])
      setError(errors.join('，'))
    })
  }

  const remove = (entry: FileEntry) => {
    if (!window.confirm(`删除 ${entry.path}？`)) return
    void chat.deleteWorkspaceFile(name, entry.path).then(refresh).catch((problem) => setError(String((problem as Error).message || problem)))
  }

  const open = (path: string) => {
    void chat.readWorkspaceFile(name, path).then((data) => setPreview({ path, content: data.content, truncated: data.truncated })).catch((problem) => setError(String((problem as Error).message || problem)))
  }

  return (
    <aside className={'workspace-panel' + (dragging ? ' receiving' : '')} aria-label="工作区文件"
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }}
      onDrop={e => { e.preventDefault(); setDragging(false); onUpload(e.dataTransfer.files) }}>
      <header className="workspace-panel-head">
        <span className="workspace-panel-title"><FolderOpen size={13} />工作区文件</span>
        <span className="spacer" />
        <button className="icon-button" onClick={() => void refresh()} disabled={busy} title="刷新">
          {busy ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
        </button>
        <button className="icon-button" onClick={() => root && void chat.openInFinder().catch(e => setError(e.message))} disabled={!root} title="在访达中打开">
          <ExternalLink size={13} />
        </button>
      </header>
      <div className="workspace-panel-path" title={root}>{root || '…'}</div>
      <div className="workspace-panel-actions">
        <button className="text-button" onClick={() => setCreating('file')} title="新建文件"><Plus size={12} />新建文件</button>
        <button className="text-button" onClick={() => setCreating('dir')} title="新建文件夹"><FolderOpen size={12} />新建文件夹</button>
        <button className="text-button" onClick={() => fileRef.current?.click()} title="上传文件到工作区"><Plus size={12} />上传文件</button>
        <input ref={fileRef} type="file" multiple hidden onChange={(event) => { onUpload(event.target.files); event.target.value = '' }} />
      </div>
      {creating && <form key={creating} className="new-entry" onSubmit={e => { e.preventDefault(); void create(new FormData(e.currentTarget)) }}>
        <input required autoFocus name="path" aria-label="相对路径" placeholder={creating === 'file' ? '例如，notes/计划.md' : '文件夹名称'} />
        {creating === 'file' && <textarea name="content" placeholder="文件内容（可选）" />}
        <div><button type="button" className="text-button" onClick={() => setCreating(null)}>取消</button><button className="solid-button">创建</button></div>
      </form>}
      {dragging && <small>松开后保存到此目录，不附加到对话</small>}
      {error && <p className="workspace-panel-error">{error}</p>}
      <div className="workspace-panel-list">
        {files.length === 0 ? (
          <p className="history-empty">拖入文件即可保存在这里。要让智能体分析素材，请拖到左边的对话区。</p>
        ) : files.map((entry) => (
          <div key={entry.path} className={'workspace-file' + (entry.dir ? ' is-dir' : '')}>
            <button className="workspace-file-name" onClick={() => entry.dir ? undefined : open(entry.path)} title={entry.dir ? '文件夹' : '点击预览'}>
              {entry.dir ? <FolderOpen size={13} /> : <FileText size={13} />}
              <span>{entry.path}</span>
            </button>
            <span className="workspace-file-size">{entry.dir ? '' : sizeLabel(entry.bytes)}</span>
            {!entry.dir && <button className="workspace-file-del" onClick={() => remove(entry)} title="删除">
              <Trash2 size={11} />
            </button>}
          </div>
        ))}
      </div>
      {preview && (
        <section className="workspace-preview" aria-label={`预览 ${preview.path}`}>
          <header>
            <b>{preview.path}</b>
            <span className="spacer" />
            <button className="icon-button" onClick={() => setPreview(null)} aria-label="关闭预览"><X size={12} /></button>
          </header>
          <pre>{preview.truncated ? '（文件过大，请在访达中打开查看）' : preview.content || '（空文件）'}</pre>
        </section>
      )}
    </aside>
  )
}
