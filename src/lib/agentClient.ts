import type { AgentMode, RunView, WorkContext, SceneReceipt } from './agentTypes'
import type { PlannerTurn } from './planChat'
import type { Plan } from './planTypes'

async function request<T>(suffix: string, data?: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch('/api/agent/runs' + suffix, {
    method: data ? 'POST' : 'GET', signal,
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
  })
  const payload = await res.json()
  if (!res.ok) throw new Error(payload.error ?? '任务服务暂不可用。')
  return payload
}

export function startAgent(sessionId: string, mode: AgentMode, context: WorkContext, messages: PlannerTurn[], plan: Plan | null) {
  return request<{id: string}>('', { sessionId, mode, context, messages, plan })
}

export function inspectRun(id: string, signal: AbortSignal) {
  return request<RunView>('/' + encodeURIComponent(id), undefined, signal)
}

export function stopRun(id: string) {
  return request<RunView>('/' + encodeURIComponent(id) + '/cancel', {})
}

export function claimScene(id: string, approvalId: string) {
  return request('/' + encodeURIComponent(id) + '/claim', { approvalId })
}

export function decide(id: string, approvalId: string, approved: boolean, receipt?: SceneReceipt) {
  return request('/' + encodeURIComponent(id) + '/approve', { approvalId, approved, receipt })
}
