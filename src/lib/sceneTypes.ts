export const objectIds = ['machine.primary', 'worker.main', 'helmet.main', 'worker.colleague'] as const
export type ObjectId = typeof objectIds[number]

export type Transform = {
  position: [number, number, number]
  rotation: [number, number, number]
  scale: [number, number, number]
}

export type SceneState = {
  version: string
  frame: number
  nodes: Record<ObjectId, Transform>
  trackOffsets: Record<string, number>
  lockedTargets: string[]
}

export type ScenePatchOperation = {
  op: 'transform.delta' | 'transform.set' | 'timeline.shift' | 'timeline.lock'
  target: string
  instruction: string
  delta?: [number, number, number]
  value?: [number, number, number]
  frameDelta?: number
}

export type ScenePatch = {
  id: string
  baseVersion: string
  source: 'local' | 'gateway' | 'openai'
  summary: string
  operations: ScenePatchOperation[]
}

type Vector3 = [number, number, number]

const isVector = (value: unknown): value is Vector3 => Array.isArray(value)
  && value.length === 3
  && value.every((item) => typeof item === 'number' && Number.isFinite(item))

function normalizeVersion(version: unknown, fallback: string) {
  if (typeof version !== 'string') return fallback
  if (/^v\d+$/.test(version)) return version
  const legacy = version.match(/^v(\d+(?:\.\d+)+)$/)
  if (!legacy) return fallback
  const total = legacy[1].split('.').reduce((sum, part) => sum + Number(part), 0)
  return `v${total}`
}

export function createInitialSceneState(): SceneState {
  return {
    version: 'v12',
    frame: 168,
    nodes: {
      'machine.primary': { position: [-1, 0, -0.6], rotation: [0, 0, 0], scale: [1, 1, 1] },
      'worker.main': { position: [1.3, 0, 1.4], rotation: [0, 0, 0], scale: [1, 1, 1] },
      'helmet.main': { position: [1.3, 3.82, 1.4], rotation: [0, 0, 0], scale: [1, 1, 1] },
      'worker.colleague': { position: [4, 0, 2.8], rotation: [0, 0, 0], scale: [1, 1, 1] },
    },
    trackOffsets: {},
    lockedTargets: [],
  }
}

export function restoreSceneState(value: unknown): SceneState {
  const initial = createInitialSceneState()
  if (!value || typeof value !== 'object') return initial
  const saved = value as Partial<SceneState>
  const savedNodes = saved.nodes && typeof saved.nodes === 'object' ? saved.nodes : initial.nodes
  const nodes = Object.fromEntries(objectIds.map((id) => {
    const candidate = savedNodes[id]
    const fallback = initial.nodes[id]
    return [id, {
      position: isVector(candidate?.position) ? [...candidate.position] : fallback.position,
      rotation: isVector(candidate?.rotation) ? [...candidate.rotation] : fallback.rotation,
      scale: isVector(candidate?.scale) ? [...candidate.scale] : fallback.scale,
    }]
  })) as SceneState['nodes']
  const trackOffsets = Object.fromEntries(Object.entries(saved.trackOffsets ?? {})
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])))

  return {
    version: normalizeVersion(saved.version, initial.version),
    frame: typeof saved.frame === 'number' && Number.isInteger(saved.frame) ? Math.max(0, saved.frame) : initial.frame,
    nodes,
    trackOffsets,
    lockedTargets: Array.isArray(saved.lockedTargets) ? saved.lockedTargets.filter((target): target is string => typeof target === 'string') : [],
  }
}

export function validateScenePatch(state: SceneState, patch: ScenePatch): string | null {
  if (patch.baseVersion !== state.version) return `补丁基于 ${patch.baseVersion}，当前场景是 ${state.version}。请重新生成补丁。`
  if (!Array.isArray(patch.operations) || patch.operations.length === 0) return '补丁不包含任何操作，已阻止应用。'

  for (const operation of patch.operations) {
    if (!operation || typeof operation !== 'object') return '补丁包含无效操作。'
    if (!['transform.delta', 'transform.set', 'timeline.shift', 'timeline.lock'].includes(operation.op)) {
      return `补丁包含不支持的操作 ${String(operation.op)}。`
    }
    if (typeof operation.target !== 'string' || !operation.target) return '补丁包含空目标实体。'
    if ((operation.op === 'transform.delta' || operation.op === 'transform.set') && !state.nodes[operation.target as ObjectId]) {
      return `场景中找不到目标实体 ${operation.target}。`
    }
    if (operation.op === 'transform.delta' && !isVector(operation.delta)) return `实体 ${operation.target} 的位置增量无效。`
    if (operation.op === 'transform.set' && !isVector(operation.value)) return `实体 ${operation.target} 的位置值无效。`
    if (operation.op === 'timeline.shift' && (!Number.isInteger(operation.frameDelta) || operation.frameDelta === 0)) {
      return `轨迹 ${operation.target} 的帧偏移无效。`
    }
  }
  return null
}

export function applyScenePatch(state: SceneState, patch: ScenePatch): SceneState {
  const versionNumber = Number(state.version.replace(/^v/, ''))
  const next: SceneState = {
    ...state,
    version: `v${Number.isInteger(versionNumber) ? versionNumber + 1 : 1}`,
    nodes: Object.fromEntries(objectIds.map((id) => [id, {
      position: [...state.nodes[id].position] as Vector3,
      rotation: [...state.nodes[id].rotation] as Vector3,
      scale: [...state.nodes[id].scale] as Vector3,
    }])) as SceneState['nodes'],
    trackOffsets: { ...state.trackOffsets },
    lockedTargets: [...state.lockedTargets],
  }

  for (const operation of patch.operations) {
    if (operation.op === 'timeline.shift' && operation.frameDelta) {
      next.trackOffsets[operation.target] = (next.trackOffsets[operation.target] ?? 0) + operation.frameDelta
      continue
    }
    if (operation.op === 'timeline.lock') {
      if (!next.lockedTargets.includes(operation.target)) next.lockedTargets.push(operation.target)
      continue
    }

    const node = next.nodes[operation.target as ObjectId]
    if (!node) continue
    if (operation.op === 'transform.delta' && operation.delta) {
      node.position = [
        node.position[0] + operation.delta[0],
        node.position[1] + operation.delta[1],
        node.position[2] + operation.delta[2],
      ]
    }
    if (operation.op === 'transform.set' && operation.value) node.position = [...operation.value]
  }

  return next
}
