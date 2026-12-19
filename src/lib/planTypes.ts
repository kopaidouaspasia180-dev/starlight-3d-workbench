/**
 * 制作方案（plan/plan.schema.json）的读取类型与安全读取。
 *
 * 规则校验只有 plan/validate_plan.py 一份实现，这里不做规则判断，
 * 只保证拿到未通过校验或结构异常的方案时界面不会崩。
 */

export type FrameRange = { start: number; endExclusive: number }

export type PlanInput = {
  id: string
  kind: string
  role: string
  path: string
  durationSec?: number
  fps?: number
  resolution?: [number, number]
  notes?: string
}

export type PlanEvidence = {
  inputId: string
  startFrame?: number
  endExclusive?: number
  timecode?: string
  note: string
}

export type PlanShot = {
  id: string
  order: number
  sourceInputId?: string
  sourceRange?: FrameRange
  outputRange: FrameRange
  camera?: string
  description: string
  evidence?: PlanEvidence[]
  confidence: string
  blockedBy?: string[]
}

export type PlanAsset = {
  id: string
  kind: string
  name: string
  source: string
  path?: string
  derivedFrom?: string
  sceneEntityId?: string
  spec?: string
  status: string
  notes?: string
}

export type PlanKeyMark = { sourceFrame: number; label: string }

export type PlanAction = {
  id: string
  assetId: string
  sourceRange?: FrameRange
  outputRange?: FrameRange
  label: string
  description?: string
  keyMarks?: PlanKeyMark[]
  evidence?: PlanEvidence[]
  confidence: string
  blockedBy?: string[]
}

export type PlanOpenQuestion = {
  id: string
  question: string
  impact: string
  howToVerify: string
  blocks?: string[]
}

export type PlanAssumption = { id: string; statement: string; risk: string }

export type PlanAcceptanceCheck = {
  id: string
  sourceFrame?: number
  outputFrame?: number
  what: string
}

export type PlanTarget = {
  durationSec: number
  fps: number
  resolution: [number, number]
  aspect?: string
  usage: string
  audio?: string
  notes?: string
}

export type Plan = {
  schemaVersion: string
  planId: string
  revision: number
  createdAt?: string
  inputs: PlanInput[]
  target: PlanTarget
  shots: PlanShot[]
  assets: PlanAsset[]
  actions: PlanAction[]
  openQuestions: PlanOpenQuestion[]
  assumptions?: PlanAssumption[]
  acceptanceChecks: PlanAcceptanceCheck[]
  render?: { engine?: string; preset?: string; outputDir?: string; notes?: string }
}

export type PlanValidation = { ok: boolean; errors: string[]; warnings: string[] }

export type PlanReadResult = { ok: true; plan: Plan } | { ok: false; error: string }

const arrayKeys = ['inputs', 'shots', 'assets', 'actions', 'openQuestions', 'acceptanceChecks'] as const

/** 只做「能不能安全渲染」的结构检查，规则判断交给校验器。 */
export function readPlan(value: unknown): PlanReadResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: '方案顶层必须是对象' }
  const raw = value as Record<string, unknown>
  if (typeof raw.planId !== 'string' || !raw.planId) return { ok: false, error: '方案缺少 planId' }
  for (const key of arrayKeys) {
    if (!Array.isArray(raw[key])) return { ok: false, error: `方案缺少数组字段 ${key}` }
  }
  const target = raw.target
  if (!target || typeof target !== 'object' || Array.isArray(target)) return { ok: false, error: '方案缺少 target' }
  const { fps, durationSec } = target as Record<string, unknown>
  if (typeof fps !== 'number' || typeof durationSec !== 'number' || fps <= 0 || durationSec <= 0) {
    return { ok: false, error: 'target 的 fps 和 durationSec 必须是正数' }
  }
  return { ok: true, plan: raw as unknown as Plan }
}

export function planTotalFrames(plan: Plan) {
  return Math.round(plan.target.durationSec * plan.target.fps)
}

export function inRange(range: FrameRange | undefined, frame: number) {
  return !!range && frame >= range.start && frame < range.endExclusive
}

export function shotAtFrame(plan: Plan, frame: number) {
  return plan.shots.find((shot) => inRange(shot.outputRange, frame))
}

export function assetById(plan: Plan, id: string) {
  return plan.assets.find((asset) => asset.id === id)
}

export function questionById(plan: Plan, id: string) {
  return plan.openQuestions.find((question) => question.id === id)
}

export function formatRange(range?: FrameRange) {
  if (!range) return '—'
  return `[${range.start}, ${range.endExclusive})`
}

export function frameCount(range?: FrameRange) {
  return range ? range.endExclusive - range.start : 0
}

/** 动作关键标记的源帧换算到成片帧号。 */
export function keyMarkOutputFrame(action: PlanAction, sourceFrame: number) {
  if (!action.sourceRange || !action.outputRange) return null
  return action.outputRange.start + (sourceFrame - action.sourceRange.start)
}

export const inputRoleLabels: Record<string, string> = {
  'event-reference': '照着做的原视频',
  benchmark: '只看风格参考',
  'fact-sheet': '情况说明',
  breakdown: '别人的分析',
  brand: '品牌素材',
  other: '其他',
}

export const inputKindLabels: Record<string, string> = {
  video: '视频',
  text: '文字',
  document: '文档',
  image: '图片',
  audio: '音频',
}

export const assetSourceLabels: Record<string, string> = {
  existing: '现成的，直接用',
  reuse: '拿现成的改一改',
  model: '要做新模型',
  generate: '要生成',
  missing: '还没着落',
}

export const assetStatusLabels: Record<string, string> = {
  ready: '能用了',
  draft: '刚做好，待检查',
  missing: '还没做',
}

export const assetKindLabels: Record<string, string> = {
  character: '角色',
  object: '物体',
  environment: '场景',
  camera: '机位',
  overlay: '叠层',
  audio: '音频',
}
