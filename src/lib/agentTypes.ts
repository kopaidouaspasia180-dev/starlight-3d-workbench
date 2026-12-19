import type { Plan, PlanValidation } from './planTypes.js'
import type { ScenePatch, SceneState } from './sceneTypes.js'

export type AgentMode = 'plan' | 'agent' | 'scene' | 'blender' | 'sculta'
export type WorkContext = {
  workspace: string
  selected: string
  scene: SceneState
  approved: { planId: string; revision: number } | null
  characterStaged: boolean
  engine: 'preview' | 'playcanvas'
}
export type AgentStep = {
  tool: string
  label: string
  summary: string
  ok: boolean | null
  ms?: number
}
export type Approval = { id: string } & (
  { kind: 'blender'; code: string; summary: string } |
  { kind: 'scene'; patch: ScenePatch }
)
export type Artifact = { id: string; file: string; bytes: number; size?: number[] }
export type RunView = {
  id: string
  status: 'running' | 'waiting' | 'completed' | 'partial' | 'cancelled' | 'failed'
  steps: AgentStep[]
  artifacts: Artifact[]
  approval?: Approval
  localOnly?: boolean
  plan?: Plan
  validation?: PlanValidation
  reply: string
}
export type SceneReceipt = { ok: boolean; message: string; version?: string; preview?: boolean; localOnly?: boolean }
