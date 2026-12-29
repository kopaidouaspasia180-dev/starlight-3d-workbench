import { compile } from '@earendil-works/pi-schema'
import { readFileSync, existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { createLibraryGateway } from './library.js'
import { createDeviceGateway } from './device.js'
import { createBlenderGateway } from './blender.js'
import { createScultaGateway } from './sculta.js'
import { createPiAgentGateway } from './pi-agent.js'
import { createOpenCodeGateway } from './opencode.js'
import { createSceneGateway } from './scene.js'
import { createCharacterAuto } from './characterAuto.js'
import { createVideoDigestGateway } from './video.js'
import { transcribeMediaFile } from './audio.js'

const runFile = promisify(execFile)
/** 单个附件的大小上限，以及塞进对话的正文上限。 */
const ATTACH_MAX_BYTES = 40 * 1024 * 1024
const ATTACH_TEXT_LIMIT = 16000
type PlanValidation = { ok: boolean; errors: string[]; warnings: string[] }

function readBody(request: any) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

/** 附件走 base64 上传，必须在超限时立刻掐断，不能把整段读进内存。 */
function readBodyWithLimit(request: any, limit: number) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error(`附件超过 ${Math.round(ATTACH_MAX_BYTES / 1024 / 1024)} MB`))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
  })
}

type ExtractedAttachment = {
  name: string
  ok: boolean
  kind: string
  text: string
  truncated: boolean
  note: string
  chars: number
  /** 本地语音转写全文（视频/音频带音轨时）。 */
  audioTranscript?: string
  /** 有音轨但没转成时的一句原因。 */
  audioNote?: string
}

// 开发服务器与打包应用共用全部业务网关。程序资源与可写工程相互独立。
export function workbenchGateways(projectRoot: string, resources: string, config: {
  baseUrl: string
  apiKey: string
  model: string
  pickFolder?: () => Promise<string | undefined>
  planFile?: string
  self?: { base?: string; headers?: Record<string, string> }
}) {
  const { baseUrl: llmBaseUrl, apiKey: llmApiKey } = config
  const planDir = join(resources, 'plan')
  const validatorPath = join(planDir, 'validate_plan.py')
  const schemaPath = join(planDir, 'plan.schema.json')
  const extractorPath = join(planDir, 'extract_text.py')
  const defaultPlanPath = join(projectRoot, 'plan', basename(config.planFile ?? 'plan.example.json'))
  /** 解析实现只有 plan/extract_text.py 一份，工作台不重复写规则。 */
  async function extractAttachment(name: string, data: Buffer): Promise<ExtractedAttachment> {
    const dir = await mkdtemp(join(tmpdir(), 'starlight-attach-'))
    // 只留文件名里安全的字符，扩展名必须保住，解析器靠它选分支。
    const safeName = name.replace(/[^\w.\-一-龥]+/g, '_').slice(0, 120) || 'attachment'
    const file = join(dir, safeName)
    try {
      await writeFile(file, data)
      const helper=join(resources,'motion','studio')
      if(name.toLowerCase().endsWith('.pdf')&&existsSync(helper)){
        try{
          const {stdout}=await runFile(helper,['pdf',file],{maxBuffer:8*1024*1024,timeout:180000})
          if(stdout.trim())return {name,ok:true,chars:stdout.trim().length,kind:'pdf',text:stdout.trim().slice(0,ATTACH_TEXT_LIMIT),note:'本机 PDF 识别，最多 60 页',truncated:stdout.trim().length>ATTACH_TEXT_LIMIT}
        }catch{/* fall through to the text layer */}
      }
      const { stdout } = await runFile('python3', [extractorPath, file], { maxBuffer: 8 * 1024 * 1024 })
      const parsed = JSON.parse(stdout) as { ok?: boolean; kind?: string; text?: string; note?: string }
      let text = typeof parsed.text === 'string' ? parsed.text : ''
      let audioTranscript = ''
      let audioNote = ''
      // 带音轨的视频/音频顺手在本地做一次语音听写，声音内容也进上下文。
      if (parsed.ok === true && parsed.kind === 'media' && /音频轨/.test(text)) {
        const audio = await transcribeMediaFile(file)
        if (audio.ok && audio.text) {
          audioTranscript = audio.text
          text += `\n【语音转写（本机离线听写，可能有同音错字）】\n${audio.text}`
        } else if (audio.note) {
          audioNote = audio.note
        }
      }
      const chars = text.length
      const truncated = text.length > ATTACH_TEXT_LIMIT
      return {
        name,
        ok: parsed.ok === true,
        kind: typeof parsed.kind === 'string' ? parsed.kind : 'unknown',
        text: truncated ? text.slice(0, ATTACH_TEXT_LIMIT) : text,
        truncated,
        note: typeof parsed.note === 'string' ? parsed.note : '',
        chars,
        ...(audioTranscript ? { audioTranscript } : {}),
        ...(audioNote ? { audioNote } : {}),
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  function sendJson(response: any, status: number, payload: unknown) {
    response.statusCode = status
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify(payload))
  }

  function decodeValidation(stdout: string): PlanValidation {
    const result = JSON.parse(stdout) as PlanValidation
    result.warnings = result.warnings.filter(w => !w.includes('没有安装 jsonschema'))
    return result
  }

  // Pi 先验证同一份 Schema，再交给 Python 校验帧、引用、证据等业务约束。
  const planShape = compile(JSON.parse(readFileSync(schemaPath, 'utf8')))
  async function runPlanValidator(planText: string, signal?: AbortSignal): Promise<PlanValidation> {
    const value = JSON.parse(planText)
    if (!planShape.check(value)) return { ok: false, errors: planShape.errors(value).slice(0, 20).map(e => e.path + ' ' + e.message), warnings: [] }

    const dir = await mkdtemp(join(tmpdir(), 'starlight-plan-'))
    const file = join(dir, 'plan.json')
    try {
      await writeFile(file, planText, 'utf8')
      try {
        const { stdout } = await runFile('python3', [validatorPath, file, schemaPath, '--json'], { maxBuffer: 4 * 1024 * 1024, signal, timeout: 15000 })
        return decodeValidation(stdout)
      } catch (problem) {
        // 校验不通过时 python 以退出码 1 结束，JSON 仍在 stdout 里。
        const stdout = (problem as { stdout?: string }).stdout
        if (stdout) return decodeValidation(stdout)
        throw problem
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  function planChatGateway() {
    return {
      name: 'starlight-plan-chat-gateway',
      configureServer(server: { middlewares: { use: (path: string, handler: (request: any, response: any) => void) => void } }) {
        server.middlewares.use('/api/plan/chat/health', (_request, response) => {
          void (async () => {
            try {
              const headers: Record<string, string> = {}
              if (llmApiKey) headers.Authorization = `Bearer ${llmApiKey}`
              const upstream = await fetch(`${llmBaseUrl}/models`, { headers })
              sendJson(response, 200, { ok: upstream.ok, model: config.model || '未配置' })
            } catch {
              // 原始报错和网关地址可能暴露上游信息，只回通用状态。
              sendJson(response, 200, { ok: false, model: config.model || '未配置', error: '模型连接异常，请检查模型配置' })
            }
          })()
        })

      },
    }
  }

  function attachGateway() {
    return {
      name: 'starlight-attach-gateway',
      configureServer(server: { middlewares: { use: (path: string, handler: (request: any, response: any) => void) => void } }) {
        server.middlewares.use('/api/plan/attach', (request, response) => {
          if (request.method !== 'POST') {
            sendJson(response, 405, { error: 'POST required' })
            return
          }
          void (async () => {
            try {
              // base64 会比原文大约三分之一，留出余量再判超限。
              const raw = await readBodyWithLimit(request, ATTACH_MAX_BYTES * 2)
              let payload: { name?: unknown; data?: unknown }
              try {
                payload = JSON.parse(raw.toString('utf8')) as { name?: unknown; data?: unknown }
              } catch {
                sendJson(response, 400, { error: '请求体不是合法的 JSON' })
                return
              }
              const name = typeof payload.name === 'string' ? payload.name : ''
              const base64 = typeof payload.data === 'string' ? payload.data : ''
              if (!name || !base64) {
                sendJson(response, 400, { error: '缺少文件名或内容' })
                return
              }
              const data = Buffer.from(base64, 'base64')
              if (data.length === 0) {
                sendJson(response, 400, { error: '附件内容是空的' })
                return
              }
              if (data.length > ATTACH_MAX_BYTES) {
                sendJson(response, 413, { error: `附件超过 ${Math.round(ATTACH_MAX_BYTES / 1024 / 1024)} MB` })
                return
              }
              sendJson(response, 200, await extractAttachment(name, data))
            } catch (problem) {
              const message = problem instanceof Error ? problem.message : String(problem)
              sendJson(response, 500, { error: `素材解析没有跑起来：${message}` })
            }
          })()
        })
      },
    }
  }

  function planGateway() {
    return {
      name: 'starlight-plan-gateway',
      configureServer(server: { middlewares: { use: (path: string, handler: (request: any, response: any) => void) => void } }) {
        server.middlewares.use('/api/plan/validate', (request, response) => {
          if (request.method !== 'POST') {
            sendJson(response, 405, { error: 'POST required' })
            return
          }
          void (async () => {
            try {
              const text = await readBody(request)
              try {
                // 先确认是合法 JSON，再交给校验器，避免把解析错误当成规则错误。
                JSON.parse(text)
              } catch {
                sendJson(response, 400, { error: '请求体不是合法的 JSON' })
                return
              }
              sendJson(response, 200, await runPlanValidator(text))
            } catch (problem) {
              const message = problem instanceof Error ? problem.message : String(problem)
              sendJson(response, 500, { error: `方案校验没有跑起来：${message}` })
            }
          })()
        })

        server.middlewares.use('/api/plan', (request, response) => {
          if (request.method !== 'GET') {
            sendJson(response, 405, { error: 'GET required' })
            return
          }
          void (async () => {
            try {
              const text = await readFile(defaultPlanPath, 'utf8')
              response.statusCode = 200
              response.setHeader('Content-Type', 'application/json')
              response.setHeader('X-Starlight-Plan-File', basename(defaultPlanPath))
              response.end(text)
            } catch (problem) {
              const message = problem instanceof Error ? problem.message : String(problem)
              sendJson(response, 404, { error: `读取方案文件失败：${message}` })
            }
          })()
        })
      },
    }
  }


  return [
    createPiAgentGateway(projectRoot, config, runPlanValidator, schemaPath),
    createOpenCodeGateway(projectRoot, resources, config),
    createSceneGateway(projectRoot),
    createCharacterAuto(projectRoot, resources, (config as any).self),
    createVideoDigestGateway(),
    planChatGateway(), attachGateway(), createLibraryGateway(projectRoot), createDeviceGateway(projectRoot),
    createBlenderGateway(), createScultaGateway(), planGateway(),
  ]
}
