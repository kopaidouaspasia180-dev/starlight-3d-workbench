import { buildLocalDirectorReply } from './localDirector.js'
import type { ScenePatch } from './sceneTypes.js'

export type DirectorContext = {
  objectId: string
  objectLabel: string
  frame: number
  projectId: string
  sceneVersion: string
}

export type DirectorReply = {
  text: string
  patch?: ScenePatch
  status?: 'ok' | 'unsupported' | 'unavailable'
  engine?: 'gateway' | 'local-rules' | 'local-fallback'
}

export async function requestScenePatch(message: string, context: DirectorContext): Promise<DirectorReply> {
  try {
    const response = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, context }),
    })
    if (response.ok) {
      const payload = await response.json() as DirectorReply
      // 网关正常时应给出 engine（gateway=模型 / local-rules=模型不可用退回规则），缺省按旧网关处理。
      return { ...payload, engine: payload.engine ?? 'gateway' }
    }
  } catch {
    // The local preview remains available while the gateway is not configured.
  }

  return { ...buildLocalDirectorReply(message, context), engine: 'local-fallback' }
}
