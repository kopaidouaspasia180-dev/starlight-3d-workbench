// 对话页的实时场景预览 + 场景页共用的轮询钩子。
// 智能体在工作区里写 scene.json，这里每 1.5 秒看一眼最新内容，变了就重建三维场景。
import { Layers3, Loader2, RefreshCw } from 'lucide-react'
import SceneDocCanvas from './SceneDocCanvas'
import type { useSceneSnapshot } from './useSceneSnapshot'

type PanelProps = {
  aspect:number
  live: ReturnType<typeof useSceneSnapshot>
  selected: string | null
  onSelect: (id: string | null) => void
  onOpenScene: () => void
}

export default function ChatScenePanel({ live, aspect, selected, onSelect, onOpenScene }: PanelProps) {
  const { snapshot, error, loading, refresh } = live
  const items = snapshot?.scene.items ?? []
  const active = items.filter((item) => item.visible !== false)
  const problem = error

  return (
    <aside className="workspace-panel scene-panel" aria-label="场景实时预览">
      <header className="workspace-panel-head">
        <span className="workspace-panel-title"><Layers3 size={13} />场景预览</span>
        <span className="spacer" />
        <button className="icon-button" onClick={() => void refresh()} disabled={loading} title="刷新场景">
          {loading ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
        </button>
        <button className="text-button" onClick={onOpenScene} title="在场景页里查看">进场景</button>
      </header>
      <div className="workspace-panel-path" title={snapshot?.workspace?.dir || ''}>
        {active.length > 0 ? `工作区「${snapshot?.workspace?.name ?? ''}」· ${active.length} 个物件` : '还没有物件'}
      </div>
      {problem && <p className="workspace-panel-error">{problem}</p>}
      <div className="scene-panel-view" style={{aspectRatio:aspect}}>
        {snapshot ? (
          <SceneDocCanvas
            aspect={aspect}
            key={snapshot!.workspace.id}
            models={snapshot!.models}
            scene={snapshot!.scene}
            workspaceId={snapshot!.workspace?.id}
            selectedId={selected}
            onSelect={onSelect}
          />
        ) : (
          <div className="scene-panel-empty">
            <Layers3 size={22} />
            <b>智能体搭的东西会出现在这里</b>
            <span>试试“搭一台冲床，在前方加两根黄色防护柱”。</span>
          </div>
        )}
      </div>
      <span className="workspace-panel-path">与项目场景共用镜头 · 单位米 · 拖动旋转</span>
      {items.length > 0 && <select className="scene-choice" aria-label="选择场景物件" value={selected || ''} onChange={e => onSelect(e.target.value || null)}>
        <option value="">选择物件后可让 AI 继续修改</option>
        {items.map(i => <option value={i.id} key={i.id}>{i.name || i.id}{i.visible ? '' : '（隐藏）'}</option>)}
      </select>}
      {selected && (
        <div className="scene-panel-selected">
          <span>已选物件</span>
          <code>{items.find((item) => item.id === selected)?.name || selected}</code>
          <button className="text-button" onClick={() => onSelect(null)}>取消</button>
        </div>
      )}
      {snapshot?.warnings?.length ? (
        <p className="scene-panel-warn" title={snapshot.warnings.join('\n')}>
          {snapshot.warnings.length} 条提示：{snapshot.warnings[0]}
        </p>
      ) : null}
    </aside>
  )
}
