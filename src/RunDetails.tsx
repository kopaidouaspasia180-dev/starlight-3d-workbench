import { Box, Check, CircleAlert, Loader2 } from 'lucide-react'
import type { AgentStep, Approval, Artifact } from './lib/agentTypes'

export function RunDetails({ steps, files, live, openAsset }: {
  steps?: AgentStep[]; files?: Artifact[]; live: boolean; openAsset: (id: string) => void
}) {
  return <>
    {!!steps?.length && <details className="agent-trace" open={live || steps.some(s => s.ok === false && !steps.some(r => r.tool === s.tool && r.ok))}>
      <summary>{live ? '正在执行' : '执行记录'} · {steps.length} 步</summary>
      <ol>{steps.map((s, i) => <li key={i} className={s.ok === false ? 'is-failed' : ''}>
        {s.ok === null ? <Loader2 className="spin" size={13} /> : s.ok ? <Check size={14} /> : <CircleAlert size={13} />}
        <div><b>{s.label}</b>{s.summary && <span>{s.summary}</span>}</div>
      </li>)}</ol>
    </details>}
    {files?.map(f => <button key={f.id} className="agent-file" onClick={() => openAsset(f.id)}>
      <Box size={16} /><span>{f.file}</span><small>{(f.bytes / 1024).toFixed(1)} KB · 查看</small>
    </button>)}
  </>
}

export function ConfirmAction({ action, sceneOpen, busy, onDecide, openScene }: {
  action: Approval; sceneOpen: boolean; busy: boolean
  onDecide: (approved: boolean) => void; openScene: () => void
}) {
  const go = action.kind === 'scene' && !sceneOpen
  return <section className="agent-confirm">
    <b>{action.kind === 'scene' ? '核对场景变更 · ' + action.patch.baseVersion : '核对 Blender 脚本'}</b>
    {action.kind === 'scene' ? <>
      <p>{action.patch.summary}</p>
      {action.patch.operations.map((op, i) => <code key={i}>{op.target} · {op.value ? '设为' : '移动'} [{(op.value ?? op.delta)?.join(', ')}] 米</code>)}
      <p>若编辑器缺少对应实体，只记录本机位置。</p>
    </> : <>
      <p>{action.summary}</p>
      <pre>{action.code}</pre>
      <p>此脚本会以 Blender 的本机权限运行，可能修改文件。仅在看懂并信任全部代码时允许。</p>
    </>}
    <div>
      <button type="button" className="text-button" disabled={busy} onClick={() => onDecide(false)}>拒绝并停止</button>
      <button type="button" className="solid-button" disabled={busy} onClick={() => go ? openScene() : onDecide(true)}>
        {go ? '去场景核对' : action.kind === 'scene' ? '应用位置' : '允许执行一次'}
      </button>
    </div>
  </section>
}
