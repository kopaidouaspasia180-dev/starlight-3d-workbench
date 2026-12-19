import { useCallback, useEffect, useRef, useState } from 'react'
import type { SceneDoc } from './lib/sceneDoc'

export type SceneSnapshot = {
  workspace: { id: string; name: string; dir: string }
  revision: string
  models: string
  exists: boolean
  scene: SceneDoc
  warnings: string[]
}

export async function postScene(workspace: string, action: 'place' | 'edit', data: object) {
  const response = await fetch('/api/scene/' + action + '?workspace=' + encodeURIComponent(workspace), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  if (!response.ok) throw Error((await response.json()).error || '更新场景失败')
}

export function useSceneSnapshot(workspace: string, revision: number) {
  const [latest, setLatest] = useState<SceneSnapshot | null>(null)
  const [issue, setIssue] = useState<{ id: string; message: string }>()
  const ticket = useRef(0)
  const refresh = useCallback(async () => {
    if (!workspace) return
    const current = ++ticket.current
    try {
      const response = await fetch('/api/scene/current?workspace=' + encodeURIComponent(workspace), { cache: 'no-store', signal: AbortSignal.timeout(8000) })
      const data = await response.json()
      if (current !== ticket.current) return
      if (!response.ok || !data.ok || data.workspace?.id !== workspace) throw Error(data.error || '工作区不可用')
      setIssue(undefined)
      setLatest(prev => prev?.workspace.id === workspace && prev.revision === data.revision && prev.models === data.models ? prev : data)
    } catch (e) {
      if (ticket.current === current) setIssue({ id: workspace, message: (e as Error).message })
    }
  }, [workspace])
  useEffect(() => {
    let stopped = false
    let timer: number
    async function next() {
      await refresh()
      if (!stopped) timer = window.setTimeout(next, 1200)
    }
    if (workspace) void next()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [refresh, revision, workspace])
  const snapshot = latest?.workspace.id === workspace ? latest : null
  const error = issue?.id === workspace ? issue.message : ''
  return { snapshot, error, loading: !snapshot && !error, refresh }
}
