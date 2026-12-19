// Blender 精修网关：工作台直连本机 Blender 插件 socket（127.0.0.1:9876，mcp-for-blender addon）。
// 协议：发送 {"type": 命令, "params": {...}} JSON，回收 {"status": "success"|"error", "result"|"message"}。
// /api/blender/health  GET   探活（ping）
// /api/blender/scene   GET   读取场景对象列表
// 写操作统一经过 Pi 逐次审批。
import net from 'node:net'

const BLENDER_HOST = '127.0.0.1'
const BLENDER_PORT = 9876

type BlenderResponse = { status: string; result?: unknown; message?: string }

/** 连接插件 socket，发送一条命令，等完整 JSON 回包。 */
function blenderCommand(command: { type: string; params?: Record<string, unknown> }, timeoutMs = 120_000, signal?: AbortSignal): Promise<BlenderResponse> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const socket = net.createConnection({ host: BLENDER_HOST, port: BLENDER_PORT }, () => {
      socket.write(JSON.stringify(command))
    })
    socket.setEncoding('utf8')
    let buffer = ''
    const finish = (fn: () => void) => {
      signal?.removeEventListener('abort', abort)
      socket.removeAllListeners()
      socket.destroy()
      fn()
    }
    const abort = () => finish(() => reject(new Error('已停止等待 Blender 回执，已发出的命令可能仍在执行')))
    signal?.addEventListener('abort', abort, { once: true })
    socket.on('end', () => finish(() => reject(new Error('Blender 未回传完整结果'))))
    socket.on('data', (chunk: string) => {
      buffer += chunk
      try {
        const parsed = JSON.parse(buffer) as BlenderResponse
        finish(() => resolve(parsed))
      } catch {
        /* 回包还没收完整，继续等 */
      }
    })
    socket.on('error', (error: Error) => finish(() => reject(new Error(`连不上 Blender 插件（${error.message}）。请确认 Blender 已打开且启用了 MCP for Blender 插件。`))))
    socket.setTimeout(timeoutMs, () => finish(() => reject(new Error('Blender 响应超时'))))
  })
}

function textOf(result: unknown): string {
  if (typeof result === 'string') return result
  try { return JSON.stringify(result, null, 1) } catch { return String(result) }
}

/** 探活：Blender 插件是否在线（pi 智能体工具也用）。 */
export async function blenderPing(timeoutMs = 5000): Promise<boolean> {
  try {
    const pong = await blenderCommand({ type: 'ping' }, timeoutMs)
    return pong.status === 'success'
  } catch {
    return false
  }
}

/** 读场景对象列表（pi 智能体工具也用）。 */
export async function blenderSceneInfo(timeoutMs = 20_000, signal?: AbortSignal): Promise<string> {
  const res = await blenderCommand({ type: 'get_scene_info' }, timeoutMs, signal)
  if (res.status !== 'success') throw new Error(res.message ?? '读取场景失败')
  return textOf(res.result)
}

/** 在 Blender 里执行一段 bpy Python 代码，返回结果文本（pi 智能体工具也用）。 */
export async function blenderExecCode(code: string, timeoutMs = 120_000, signal?: AbortSignal): Promise<string> {
  const res = await blenderCommand({ type: 'execute_code', params: { code } }, timeoutMs, signal)
  if (res.status !== 'success') throw new Error(res.message ?? 'Blender 执行失败')
  return textOf(res.result).slice(0, 4000)
}

function sendJson(response: any, status: number, payload: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(payload))
}

export function createBlenderGateway() {
  return {
    name: 'starlight-blender-gateway',
    configureServer(server: { middlewares: { use: (path: string, handler: (request: any, response: any) => void) => void } }) {
      server.middlewares.use('/api/blender/health', (_request: any, response: any) => {
        void (async () => {
          try {
            const pong = await blenderCommand({ type: 'ping' }, 5000)
            sendJson(response, 200, { ready: pong.status === 'success', model: '星尘flash' })
          } catch (error) {
            sendJson(response, 200, { ready: false, model: '星尘flash', reason: (error as Error).message })
          }
        })()
      })

      server.middlewares.use('/api/blender/scene', (_request: any, response: any) => {
        void (async () => {
          try {
            const res = await blenderCommand({ type: 'get_scene_info' })
            sendJson(response, 200, { ok: res.status === 'success', scene: res.result ?? res.message })
          } catch (error) {
            sendJson(response, 502, { ok: false, error: (error as Error).message })
          }
        })()
      })

      for (const path of ['/api/blender/exec', '/api/blender/ai']) {
        server.middlewares.use(path, (_request, response) => {
          sendJson(response, 410, { ok: false, error: '请通过 /api/agent/runs 的 blender 模式预览并确认后执行。' })
        })
      }
    },
  }
}
