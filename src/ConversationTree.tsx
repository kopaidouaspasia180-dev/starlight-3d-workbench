import { useRef, useState } from 'react'
import { ChevronRight, Folder, FolderOpen, FolderPlus, FolderMinus, Search, SquarePen, Trash2, X } from 'lucide-react'
import type { useOpenCodeChat } from './useOpenCodeChat'

type Chat = ReturnType<typeof useOpenCodeChat>

export default function ConversationTree({ chat, home, show }: { chat: Chat; home: boolean; show: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const filter = query.trim().toLowerCase()
  const matches = (name: string) => name.toLowerCase().includes(filter)
  async function add(input: Parameters<Chat['addWorkspace']>[0]) {
    setSaving(true)
    setError('')
    try {
      if (await chat.addWorkspace(input)) {
        setClosed({})
        dialog.current?.close()
        setQuery('')
        show()
      }
    } catch (e) { setError((e as Error).message) }
    finally { setSaving(false) }
  }
  function row(s: Chat['sessions'][number]) {
    return <div className={'session-item' + (home && s.id === chat.activeId ? ' is-active' : '')} key={s.id}>
      <button disabled={chat.busy} className="session-title" title={s.title}
        onClick={() => { chat.openSession(s.id); show() }}>{s.title}</button>
      <button className="session-del" disabled={chat.busy} aria-label={'删除会话：' + s.title}
        onClick={() => void chat.deleteSession(s.id)}><Trash2 size={13} /></button>
    </div>
  }
  const direct = chat.sessions.filter(s => s.workspace.startsWith('direct:') && matches(s.title))
  return <>
    <label className="thread-search"><Search size={15} />
      <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索文件夹或对话" aria-label="搜索文件夹或对话" />
    </label>
    <div className="thread-tree">
      <div className="sidebar-section-head"><span>工作区</span>
        <button className="section-add" disabled={chat.busy} title="添加工作区" aria-label="添加工作区"
          onClick={() => { setName(''); setError(''); dialog.current?.showModal() }}><FolderPlus size={16} /></button>
      </div>
      {!chat.workspaces.length && <p className="sidebar-empty">添加文件夹，在里面开展对话。</p>}
      {chat.workspaces.map(w => {
        const sessions = chat.sessions.filter(s => s.workspace === w.id && (matches(w.name) || matches(s.title)))
        if (!matches(w.name) && !sessions.length) return null
        const folded = !filter && closed[w.id]
        const selected = home && chat.currentWorkspace === w.id
        const Icon = selected ? FolderOpen : Folder
        const start = () => {
          setClosed(prev => ({ ...prev, [w.id]: false }))
          setQuery('')
          chat.startNewSession(w.id)
          show()
        }
        return <section key={w.id} aria-label={w.name} className="thread-group">
          <div className={'thread-folder' + (selected ? ' selected' : '')}>
            <button aria-expanded={!folded} aria-label={'展开或收起 ' + w.name}
              onClick={() => setClosed(prev => ({ ...prev, [w.id]: !folded }))}><ChevronRight size={13} /></button>
            <button className="folder-label" disabled={chat.busy || !w.available} onClick={start} title={w.path}>
              <Icon size={16} /><span className="workspace-name">{w.name}{w.available ? '' : ' · 离线'}</span>
            </button>
            <button disabled={chat.busy || !w.available} title={'在「' + w.name + '」新建对话'} onClick={start}><SquarePen size={14} /></button>
            <button disabled={chat.busy} title={'移除工作区「' + w.name + '」'} onClick={() => void chat.removeWorkspace(w)}><FolderMinus size={14} /></button>
          </div>
          {!folded && <div className="folder-threads">{sessions.map(row)}
            {!sessions.length && selected && <small>发送第一条消息后保存到这里</small>}
          </div>}
        </section>
      })}
      <div className="sidebar-section-head"><span>直接对话</span>
        <button className="section-add" disabled={chat.busy} title="新建直接对话"
          onClick={() => { chat.startNewSession(); setQuery(''); show() }}><SquarePen size={15} /></button>
      </div>
      {direct.map(row)}
      {!direct.length && <p className="sidebar-empty">{filter ? '没有匹配的直接对话' : '无需选择文件夹，直接开始。'}</p>}
    </div>
    <dialog className="workspace-dialog" ref={dialog} aria-label="添加工作区">
      <form onSubmit={e => { e.preventDefault(); if (name.trim()) void add({ name: name.trim() }) }}>
        <header><strong>添加工作区</strong><button className="icon-button" type="button" aria-label="关闭" onClick={() => dialog.current?.close()}><X size={16} /></button></header>
        {chat.canPick && <button type="button" disabled={saving} className="pick-dir" onClick={() => void add({ pick: true })}><FolderOpen size={16} />选择电脑上的文件夹…</button>}
        <label>新建项目文件夹<input autoFocus maxLength={60} value={name} onChange={e => setName(e.target.value)} placeholder="例如，轧钢车间安全培训" /></label>
        <small>新文件夹保存在当前工程的「工作区」目录。仅添加你信任的文件夹。</small>
        {chat.hiddenFolders.length > 0 && <div className="restore-folders"><small>已移除的工作区</small>
          {chat.hiddenFolders.map(w => <button title={w.path} type="button" key={w.id} disabled={saving || !w.available}
            onClick={() => void add({ restore: w.id })}>{w.name} · {w.available ? '重新添加' : '离线'}</button>)}
        </div>}
        {error && <span role="alert">{error}</span>}
        <footer><button type="button" className="text-button" onClick={() => dialog.current?.close()}>取消</button>
          <button disabled={!name.trim() || saving} className="solid-button">创建并打开</button></footer>
      </form>
    </dialog>
  </>
}
