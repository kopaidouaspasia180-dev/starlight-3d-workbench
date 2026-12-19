import type { DirectorContext, DirectorReply } from './aiGateway.js'
import { objectIds } from './sceneTypes.js'
import type { ObjectId, ScenePatch, ScenePatchOperation } from './sceneTypes.js'

const targetAliases: Array<[ObjectId, string[]]> = [
  ['helmet.main', ['安全帽', '头盔']],
  ['worker.colleague', ['同事', '第二个工人', '同事01']],
  ['worker.main', ['主角', '工人', '人物']],
  ['machine.primary', ['机床', '机器', '主机']],
]

const targetNames: Record<ObjectId, string> = {
  'machine.primary': '主机床',
  'worker.main': '主角 · 工人',
  'helmet.main': '安全帽',
  'worker.colleague': '同事 · 01',
}

function resolveTarget(message: string, fallback: string): ObjectId | null | undefined {
  const matches = targetAliases.filter(([, aliases]) => aliases.some((alias) => message.includes(alias))).map(([target]) => target)
  if (matches.length > 1) return null
  if (matches.length === 1) return matches[0]
  return objectIds.includes(fallback as ObjectId) ? fallback as ObjectId : undefined
}

type AxisDelta = { vector: [number, number, number]; label: string; distanceText: string }

function formatDistance(amount: number) {
  const trim = (value: number) => String(Number(value.toFixed(3)))
  if (amount >= 1) return `${trim(amount)} 米`
  if (amount < 0.01) return `${trim(amount * 1000)} 毫米`
  return `${trim(amount * 100)} 厘米`
}

function axisDelta(message: string): AxisDelta | null {
  const match = message.match(/(\d+(?:\.\d+)?)\s*(毫米|mm|厘米|公分|cm|米|m)/i)
  if (!match) return null
  const value = Number(match[1])
  const unit = match[2].toLowerCase()
  const amount = unit === '米' || unit === 'm' ? value : unit === '毫米' || unit === 'mm' ? value / 1000 : value / 100
  if (!Number.isFinite(amount) || amount <= 0) return null
  const distanceText = formatDistance(amount)
  if (/向左|左移|往左/.test(message)) return { vector: [-amount, 0, 0], label: '向左', distanceText }
  if (/向右|右移|往右/.test(message)) return { vector: [amount, 0, 0], label: '向右', distanceText }
  if (/向前|前移|往前/.test(message)) return { vector: [0, 0, -amount], label: '向前', distanceText }
  if (/向后|后移|往后/.test(message)) return { vector: [0, 0, amount], label: '向后', distanceText }
  if (/向上|上移|往上/.test(message)) return { vector: [0, amount, 0], label: '向上', distanceText }
  if (/向下|下移|往下/.test(message)) return { vector: [0, -amount, 0], label: '向下', distanceText }
  return null
}

export function buildLocalDirectorReply(message: string, context: DirectorContext, source: ScenePatch['source'] = 'local'): DirectorReply {
  const target = resolveTarget(message, context.objectId)
  if (target === null) {
    return { status: 'unsupported', text: '这条指令包含多个目标。当前本地导演一次只处理一个对象，请拆开描述；未生成补丁。' }
  }
  if (!target) return { status: 'unsupported', text: '无法确认要修改的对象。请先选择对象或在指令中写明目标；未生成补丁。' }

  const distance = axisDelta(message)
  if (!distance) {
    return {
      status: 'unsupported',
      text: '暂不支持这条指令。当前只支持单对象、明确方向和非零距离的位置移动，例如“把主角向右移动 8 厘米”。未生成任何补丁。',
    }
  }

  const operations: ScenePatchOperation[] = [{ op: 'transform.delta', target, delta: distance.vector, instruction: message }]
  const summary = `${targetNames[target]}：${distance.label} ${distance.distanceText}`
  const patch: ScenePatch = {
    id: `patch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    baseVersion: context.sceneVersion,
    source,
    summary,
    operations,
  }
  return { status: 'ok', text: `${summary}。请核对目标、增量和基准版本后再应用。`, patch }
}
