import { readPlan } from './planTypes'
import type { Plan, PlanValidation } from './planTypes'

export type PlanLoadResult =
  | { status: 'ready'; source: string; plan: Plan; warnings: string[] }
  /** 校验不过也把草稿留在 plan 里，用户才能在面板里继续改回来。 */
  | { status: 'invalid'; source: string; plan: Plan | null; errors: string[]; warnings: string[] }
  | { status: 'unavailable'; source: string; reason: string }

const OFFLINE_HINT = '方案接口只在 npm run dev 的开发服务器里存在，静态构建没有这个接口。'

async function readError(response: Response) {
  const payload = (await response.json().catch(() => null)) as { error?: string } | null
  return payload?.error ?? `接口返回 ${response.status}`
}

export async function validatePlanText(text: string): Promise<PlanValidation> {
  const response = await fetch('/api/plan/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: text,
  })
  if (!response.ok) throw new Error(await readError(response))
  return (await response.json()) as PlanValidation
}

/** 校验不通过的方案一律不返回 plan，界面拿不到可渲染的数据。 */
export async function loadPlanText(text: string, source: string): Promise<PlanLoadResult> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { status: 'invalid', source, plan: null, errors: ['方案不是合法的 JSON'], warnings: [] }
  }

  const read = readPlan(parsed)
  const plan = read.ok ? read.plan : null

  let validation: PlanValidation
  try {
    validation = await validatePlanText(text)
  } catch (problem) {
    const message = problem instanceof Error ? problem.message : String(problem)
    // 离线也要把草稿交回去，否则用户一编辑就丢内容；只是明确标成未校验、禁止审核。
    return { status: 'invalid', source, plan, errors: [`改动没能校验：${message}（${OFFLINE_HINT}）`], warnings: [] }
  }

  if (!validation.ok) {
    return { status: 'invalid', source, plan, errors: validation.errors, warnings: validation.warnings }
  }

  if (!read.ok) return { status: 'invalid', source, plan: null, errors: [read.error], warnings: validation.warnings }
  return { status: 'ready', source, plan: read.plan, warnings: validation.warnings }
}

export async function fetchServerPlan(): Promise<{ text: string; source: string } | { error: string }> {
  let response: Response
  try {
    response = await fetch('/api/plan')
  } catch {
    return { error: `开发服务器没有响应。${OFFLINE_HINT}` }
  }
  if (!response.ok) return { error: await readError(response) }
  if (!(response.headers.get('content-type') ?? '').includes('json')) return { error: OFFLINE_HINT }
  return { text: await response.text(), source: response.headers.get('X-Starlight-Plan-File') ?? 'plan.example.json' }
}
