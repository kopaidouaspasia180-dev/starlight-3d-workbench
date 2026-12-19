import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Sparkles, Box, CircleAlert, Loader2, RotateCcw, Search, Clapperboard, Film, FileText, Upload, Download, Trash2 } from 'lucide-react'
import { assetFileUrl, fetchAssets, formatBytes } from './lib/libraryClient'
import type { AssetIndex, AssetItem } from './lib/libraryClient'
import type { PreviewStats } from './AssetPreview'

const AssetPreview = lazy(() => import('./AssetPreview'))

/** 同一件资产会出现在多个来源里，卡片上用短名区分。 */
const sourceShort: Record<string, string> = { generated: '三维生成', device: '设备', character: '人物', production: '制作', ue: 'UE' }

/** FBX 常见单位是厘米，GLB 是米，这里不替模型猜单位，只给原始数值。 */
function formatSize(size: [number, number, number]) {
  return size.map((value) => value.toFixed(2)).join(' × ')
}

// ===== 对标拆解（01_对标视频 + 03_拆解与制作资料/对标画面，站内直接看） =====

type ReferenceItem = { id: string; name: string; size: number; kind: string; durationSec?: number | null; width?: number | null; height?: number | null }
type ReferenceIndex = { videos: ReferenceItem[]; docs: ReferenceItem[] }

function referenceFileUrl(id: string) {
  return `/api/reference/file?id=${encodeURIComponent(id)}`
}

function formatDuration(seconds?: number | null) {
  if (!seconds) return ''
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function ReferenceTab() {
  const [reference, setReference] = useState<ReferenceIndex | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [doc, setDoc] = useState<{ id: string; text: string } | null>(null)

  useEffect(() => {
    void fetch('/api/reference')
      .then((response) => response.json())
      .then((data: ReferenceIndex) => {
        setReference(data)
        const first = data.videos[0] ?? data.docs[0]
        if (first) setSelectedId(first.id)
      })
      .catch((problem) => setError(problem instanceof Error ? problem.message : String(problem)))
  }, [])

  const selected = useMemo(() => {
    if (!reference || !selectedId) return null
    return reference.videos.find((item) => item.id === selectedId) ?? reference.docs.find((item) => item.id === selectedId) ?? null
  }, [reference, selectedId])

  const docText = doc && doc.id === selectedId ? doc.text : null
  useEffect(() => {
    const ctrl = new AbortController()
    if (!selected) return
    if (selected.id.startsWith('ref-doc:') && /\.(md|csv)$/i.test(selected.name)) {
      void fetch(referenceFileUrl(selected.id), { signal: ctrl.signal })
        .then((response) => response.text())
        .then(text => setDoc({ id: selected.id, text }))
        .catch(() => { if (!ctrl.signal.aborted) setDoc({ id: selected.id, text: '读取失败，请重新选择资料。' }) })
    }
    return () => ctrl.abort()
  }, [selected])

  if (error) {
    return <div className="library-alert is-error"><CircleAlert size={15} /><span>对标拆解没读出来：{error}</span></div>
  }
  if (!reference) {
    return <div className="library-loading"><Loader2 size={16} className="spin" /><span>正在读取对标视频和拆解资料…</span></div>
  }

  const isVideo = selected?.id.startsWith('ref-video:') ?? false
  const isImage = !isVideo && /\.(jpg|jpeg|png)$/i.test(selected?.name ?? '')

  return (
    <div className="ref-split">
      <div className="ref-list">
        {reference.videos.length > 0 && (
          <>
            <p className="ref-list-title"><Film size={13} /> 对标视频</p>
            {reference.videos.map((item) => (
              <button key={item.id} className={'ref-item' + (selected?.id === item.id ? ' is-active' : '')} onClick={() => setSelectedId(item.id)}>
                <b>{item.name.replace(/\.mp4$/i, '')}</b>
                <span>
                  {formatDuration(item.durationSec)} · {item.width}×{item.height} · {formatBytes(item.size)}
                </span>
              </button>
            ))}
          </>
        )}
        {reference.docs.length > 0 && (
          <>
            <p className="ref-list-title"><FileText size={13} /> 拆解资料</p>
            {reference.docs.map((item) => (
              <button key={item.id} className={'ref-item' + (selected?.id === item.id ? ' is-active' : '')} onClick={() => setSelectedId(item.id)}>
                <b>{item.name}</b>
                <span>{item.kind} · {formatBytes(item.size)}</span>
              </button>
            ))}
          </>
        )}
        {reference.videos.length === 0 && reference.docs.length === 0 && (
          <p className="ref-empty">01_对标视频 和 03_拆解与制作资料/对标画面 里还没有文件。</p>
        )}
      </div>

      <div className="ref-viewer">
        {!selected ? (
          <p className="ref-empty">左边选一条对标视频或拆解资料。</p>
        ) : isVideo ? (
          <video key={selected.id} className="ref-video" src={referenceFileUrl(selected.id)} controls preload="metadata" />
        ) : isImage ? (
          <img key={selected.id} className="ref-image" src={referenceFileUrl(selected.id)} alt={selected.name} />
        ) : docText !== null ? (
          <pre className="ref-doc">{docText}</pre>
        ) : (
          <p className="ref-empty"><Loader2 size={14} className="spin" /> 正在读取 {selected.name}…</p>
        )}
      </div>
    </div>
  )
}

export default function AssetLibrary({ focus, onPlace }: { focus?: string; onPlace: (id: string) => void }) {
  const [tab, setTab] = useState<'assets' | 'reference'>('assets')
  const [index, setIndex] = useState<AssetIndex | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [source, setSource] = useState('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [resetToken, setResetToken] = useState(0)
  const [measured, setMeasured] = useState<{ id: string; value: PreviewStats } | null>(null)
  const [importing, setImporting] = useState(false)
  const [notice, setNotice] = useState('')
  const [importError, setImportError] = useState('')
  const importRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void fetchAssets()
      .then((data) => {
        setIndex(data)
        setSelectedId(focus || data.items[0]?.id || null)
      })
      .catch((problem) => setError(problem instanceof Error ? problem.message : String(problem)))
  }, [focus])

  const items = useMemo(() => {
    if (!index) return []
    const keyword = query.trim().toLowerCase()
    return index.items.filter((item) => {
      if (source !== 'all' && item.source !== source) return false
      if (!keyword) return true
      return `${item.label} ${item.file} ${item.kind}`.toLowerCase().includes(keyword)
    })
  }, [index, source, query])

  const selected: AssetItem | null = useMemo(() => items.find((item) => item.id === selectedId) ?? items[0] ?? null, [items, selectedId])

  /** 导入本地 .glb/.fbx 到资产库「10_导入资产」，成功后选中它。 */
  const importModels = async (list: FileList | null) => {
    const files = Array.from(list ?? [])
    if (!files.length || importing) return
    setImporting(true); setImportError(''); setNotice('')
    const done: string[] = []
    for (const file of files) {
      if (!/\.(glb|fbx)$/i.test(file.name)) { setImportError('只支持 .glb 或 .fbx 模型：' + file.name); continue }
      try {
        const response = await fetch('/api/assets/import', {
          method: 'POST', headers: { 'X-File-Name': encodeURIComponent(file.name) }, body: file,
        })
        const data = await response.json().catch(() => ({})) as { error?: string; file?: string }
        if (!response.ok || !data.file) throw Error(data.error || `导入失败（${response.status}）`)
        done.push(data.file)
      } catch (problem) {
        setImportError(file.name + '：' + (problem instanceof Error ? problem.message : String(problem)))
      }
    }
    if (done.length) {
      try {
        const data = await fetchAssets()
        setIndex(data)
        setTab('assets'); setSource('all'); setQuery(''); setSelectedId('imported:' + done[done.length - 1])
        setNotice(`已导入 ${done.length} 件：${done.join('、')}`)
      } catch (problem) {
        setImportError('导入完成但刷新列表失败：' + (problem instanceof Error ? problem.message : String(problem)))
      }
    }
    setImporting(false)
    if (importRef.current) importRef.current.value = ''
  }

  const exportSelected = () => {
    if (!selected) return
    const link = document.createElement('a')
    link.href = '/api/assets/export?id=' + encodeURIComponent(selected.id)
    link.download = selected.file
    document.body.appendChild(link)
    link.click()
    link.remove()
    setNotice('已开始导出：' + selected.file)
  }

  /** 删除选中资产：从磁盘移除模型文件，不可恢复。 */
  const deleteSelected = async () => {
    if (!selected) return
    if (!window.confirm(`删除资产「${selected.label}」？\n会从磁盘删掉模型文件 ${selected.file}，无法恢复。`)) return
    try {
      const response = await fetch('/api/assets/file?id=' + encodeURIComponent(selected.id), { method: 'DELETE' })
      const data = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw Error(data.error || `删除失败（${response.status}）`)
      const data2 = await fetchAssets()
      setIndex(data2)
      setSelectedId(null)
      setNotice('已删除：' + selected.file)
      setImportError('')
    } catch (problem) {
      setImportError('删除失败：' + (problem instanceof Error ? problem.message : String(problem)))
    }
  }

  const selectedKey = selected?.id ?? ''
  const stats = measured && measured.id === selectedKey ? measured.value : null
  const onStats = useCallback((value: PreviewStats) => setMeasured({ id: selectedKey, value }), [selectedKey])

  if (error) {
    return (
      <section className="library">
        <div className="library-alert is-error">
          <CircleAlert size={15} />
          <span>资产库没读出来：{error}</span>
        </div>
      </section>
    )
  }

  if (tab === 'reference') {
    return (
      <section className="library">
        <div className="library-main">
          <div className="library-head">
            <div>
              <h2>
                资产库 · 对标拆解
                <Clapperboard className="head-sparkle" size={17} />
              </h2>
              <p>三条对标视频和拆解文档在这里直接看，不用切出去。</p>
            </div>
            <div className="library-tabs">
              <button className="pill" onClick={() => setTab('assets')}>三维资产</button>
              <button className="pill is-active">对标拆解</button>
            </div>
          </div>
          <ReferenceTab />
        </div>
      </section>
    )
  }

  if (!index) {
    return (
      <section className="library">
        <div className="library-loading">
          <Loader2 size={16} className="spin" />
          <span>正在扫描工程里的模型资产…</span>
        </div>
      </section>
    )
  }

  return (
    <section className="library">
      <div className="library-main">
        <div className="library-head">
          <div>
            <h2>
              资产库
              <Sparkles className="head-sparkle" size={17} />
            </h2>
            <p>工程里除人物以外的三维模型，共 {index.items.length} 件。人物走「角色」页。</p>
          </div>
          <div className="library-tabs">
            <button className="pill is-active">三维资产</button>
            <button className="pill" onClick={() => setTab('reference')}>对标拆解</button>
          </div>
          <label className="library-search">
            <Search size={14} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜名称或文件名" />
          </label>
          <div className="library-tools">
            <button className="solid-button is-small" disabled={importing} onClick={() => importRef.current?.click()} title="导入本地 .glb / .fbx 模型到资产库">
              {importing ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
              {importing ? '导入中…' : '导入'}
            </button>
            <button className="solid-button is-small" disabled={!selected || importing} onClick={exportSelected} title="把选中的模型导出到本机下载目录">
              <Download size={14} />
              导出
            </button>
            <input ref={importRef} type="file" accept=".glb,.fbx" multiple hidden onChange={(event) => void importModels(event.target.files)} />
          </div>
        </div>

        <div className="library-filters">
          {(notice || importError) && (
            <div className={'library-alert library-toast' + (importError ? ' is-error' : '')} role="status">
              {importError ? <CircleAlert size={15} /> : <Box size={15} />}
              <span>{importError || notice}</span>
            </div>
          )}
          <button className={'pill ' + (source === 'all' ? 'is-active' : '')} onClick={() => setSource('all')}>
            全部
            <span>{index.items.length}</span>
          </button>
          {index.sources.map((entry) => (
            <button key={entry.id} className={'pill ' + (source === entry.id ? 'is-active' : '')} onClick={() => setSource(entry.id)}>
              {entry.label}
              <span>{index.items.filter((item) => item.source === entry.id).length}</span>
            </button>
          ))}
        </div>

        {items.length === 0 ? (
          <p className="library-empty">没有匹配的资产，换个关键词或来源试试。</p>
        ) : (
          <ul className="asset-grid">
            {items.map((item) => (
              <li key={item.id}>
                <button className={'asset-card ' + (selected?.id === item.id ? 'is-selected' : '')} onClick={() => setSelectedId(item.id)}>
                  <span className="asset-card-top">
                    <Box size={15} />
                    <b>{item.label}</b>
                    {item.inScene && <span className="asset-tag is-scene">已在场景</span>}
                  </span>
                  <span className="asset-card-file">{item.file}</span>
                  <span className="asset-card-meta">
                    <span className="asset-source">{sourceShort[item.source] ?? item.sourceLabel}</span>
                    <span>{item.kind}</span>
                    <span>{item.ext.toUpperCase()}</span>
                    <span>{formatBytes(item.bytes)}</span>
                    {item.triangles ? <span>{item.triangles.toLocaleString('zh-CN')} 面</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <aside className="library-detail">
        {selected ? (
          <>
            <div className="library-detail-head">
              <div>
                <h3>{selected.label}</h3>
                <span className="library-detail-file">{selected.file}</span>
              </div>
              {selected.ext === 'glb' && <button className="solid-button is-small" onClick={() => onPlace(selected.id)}>加入场景</button>}
              <button className="icon-button danger" onClick={() => void deleteSelected()} title="删除这个模型文件" aria-label="删除资产">
                <Trash2 size={15} />
              </button>
              <button className="icon-button" onClick={() => setResetToken((token) => token + 1)} title="重置视角" aria-label="重置视角">
                <RotateCcw size={15} />
              </button>
            </div>

            {selected.previewable ? (
              <Suspense
                fallback={
                  <div className="asset-preview">
                    <div className="asset-preview-note">正在加载预览器…</div>
                  </div>
                }
              >
                <AssetPreview url={assetFileUrl(selected.id)} ext={selected.ext === 'glb' ? 'glb' : 'fbx'} resetToken={resetToken} onStats={onStats} />
              </Suspense>
            ) : (
              <div className="asset-preview">
                <div className="asset-preview-note">这个格式不支持在浏览器里预览</div>
              </div>
            )}

            <dl className="library-facts">
              <div>
                <dt>来源</dt>
                <dd>
                  {selected.sourceLabel}
                  <span className="library-note">{selected.sourceNote}</span>
                </dd>
              </div>
              <div>
                <dt>类型</dt>
                <dd>{selected.kind}</dd>
              </div>
              <div>
                <dt>大小</dt>
                <dd>{formatBytes(selected.bytes)}</dd>
              </div>
              <div>
                <dt>三角面</dt>
                <dd>{stats ? stats.triangles.toLocaleString('zh-CN') : selected.triangles ? `${selected.triangles.toLocaleString('zh-CN')}（交付清单）` : '预览加载后显示'}</dd>
              </div>
              <div>
                <dt>尺寸</dt>
                <dd>{stats ? `${formatSize(stats.size)}（模型原始单位）` : '预览加载后显示'}</dd>
              </div>
              <div>
                <dt>场景</dt>
                <dd>{selected.inScene ? '已在场景清单里' : '还没进场景清单'}</dd>
              </div>
              <div className="is-wide">
                <dt>路径</dt>
                <dd className="library-path">{selected.path}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p className="library-empty">左边选一件资产，这里会显示实时预览和文件信息。</p>
        )}
      </aside>
    </section>
  )
}
