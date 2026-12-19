// 工作区文件面板：工程工作区里的真实文件（Finder 里能看到同一个文件夹）。
// 支持：刷新、在访达打开、新建文件、新建文件夹、上传文件、预览、删除。
import { useEffect, useRef, useState } from 'react'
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
  const name = chat.currentWorkspace || '默认工作区'
  const [files, setFiles] = useState<FileEntry[]>([])
  const [root, setRoot] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<{ path: string; content: string; truncated: boolean } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const refresh = async () => {
    setBusy(true)
    setError('')
    try {
      const data = await chat.listWorkspaceFiles(name)
      setFiles(data.files)
      setRoot(data.dir)
    } catch (problem) {
      setError(String((problem as Error).message || problem))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { void refresh() /* eslint-disable-line react-hooks/exhaustive-deps */ }, [name])

  const makeFile = () => {
    const path = window.prompt('新建文件（相对工作区的路径，如 notes/计划.md）', 'notes/计划.md')
    if (!path) return
    const content = window.prompt('文件内容（可留空）', '')
    if (content === null) return
    void chat.writeWorkspaceFile(name, path, content).then(refresh).catch((problem) => setError(String((problem as Error).message || problem)))
  }

  const makeDir = () => {
    const path = window.prompt('新建文件夹（相对工作区的路径）', '素材')
    if (!path) return
    void chat.makeWorkspaceDir(name, path).then(refresh).catch((problem) => setError(String((problem as Error).message || problem)))
  }

  const onUpload = (list: FileList | null) => {
    const picked = Array.from(list ?? [])
    if (!picked.length) return
    void Promise.all(picked.map((file) => chat.uploadWorkspaceFile(name, file)))
      .then(refresh)
      .catch((problem) => setError(String((problem as Error).message || problem)))
  }

  const remove = (entry: FileEntry) => {
    if (!window.confirm(`删除 ${entry.path}？`)) return
    void chat.deleteWorkspaceFile(name, entry.path).then(refresh).catch((problem) => setError(String((problem as Error).message || problem)))
  }

  const open = (path: string) => {
    void chat.readWorkspaceFile(name, path).then((data) => setPreview({ path, content: data.content, truncated: data.truncated })).catch((problem) => setError(String((problem as Error).message || problem)))
  }

  return (
    <aside className="workspace-panel" aria-label="工作区文件">
      <header className="workspace-panel-head">
        <span className="workspace-panel-title"><FolderOpen size={13} />工作区文件</span>
        <span className="spacer" />
        <button className="icon-button" onClick={() => void refresh()} disabled={busy} title="刷新">
          {busy ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
        </button>
        <button className="icon-button" onClick={() => root && void chat.openInFinder(root)} disabled={!root} title="在访达中打开">
          <ExternalLink size={13} />
        </button>
      </header>
      <div className="workspace-panel-path" title={root}>{root || '…'}</div>
      <div className="workspace-panel-actions">
        <button className="text-button" onClick={makeFile} title="新建文件"><Plus size={12} />新建文件</button>
        <button className="text-button" onClick={makeDir} title="新建文件夹"><FolderOpen size={12} />新建文件夹</button>
        <button className="text-button" onClick={() => fileRef.current?.click()} title="上传文件到工作区"><Plus size={12} />上传文件</button>
        <input ref={fileRef} type="file" multiple hidden onChange={(event) => { onUpload(event.target.files); event.target.value = '' }} />
      </div>
      {error && <p className="workspace-panel-error">{error}</p>}
      <div className="workspace-panel-list">
        {files.length === 0 ? (
          <p className="history-empty">还没有文件。新建或上传的文件会真实保存在电脑上。</p>
        ) : files.map((entry) => (
          <div key={entry.path} className={'workspace-file' + (entry.dir ? ' is-dir' : '')}>
            <button className="workspace-file-name" onClick={() => entry.dir ? undefined : open(entry.path)} title={entry.dir ? '文件夹' : '点击预览'}>
              {entry.dir ? <FolderOpen size={13} /> : <FileText size={13} />}
              <span>{entry.path}</span>
            </button>
            <span className="workspace-file-size">{entry.dir ? '' : sizeLabel(entry.bytes)}</span>
            <button className="workspace-file-del" onClick={() => remove(entry)} title="删除">
              <Trash2 size={11} />
            </button>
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
