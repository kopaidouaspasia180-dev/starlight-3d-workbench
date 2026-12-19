// 工作台自己的模型调用助手：读 .env.local 合入的 STARLIGHT_ 环境变量。
// 注意：必须在请求处理时读取（不能用模块顶层常量），因为 loadEnv 在 defineConfig 里才合入 process.env。

export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string | ChatPart[]
}

function endpoint() {
  const baseUrl = (process.env.STARLIGHT_LLM_BASE_URL ?? 'http://127.0.0.1:8091/v1').replace(/\/+$/, '')
  const apiKey = process.env.STARLIGHT_LLM_API_KEY ?? ''
  const model = process.env.STARLIGHT_LLM_MODEL ?? 'swe-2-flash-medium'
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  return { baseUrl, model, headers }
}

/** 通用对话调用：支持纯文本或图文混合消息、超时与取消。 */
export async function callWorkbenchChat(
  messages: ChatMessage[],
  options: { temperature?: number; maxTokens?: number; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const { baseUrl, model, headers } = endpoint()
  const timeout = options.timeoutMs ?? 60000
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  timer.unref?.()
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        messages,
        temperature: options.temperature ?? 0.2,
        stream: false,
        max_tokens: options.maxTokens,
      }),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`模型网关返回 ${response.status}${detail ? `：${detail.slice(0, 300)}` : ''}`)
    }
    const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] }
    const content = payload.choices?.[0]?.message?.content
    if (!content) throw new Error('模型没有返回内容')
    return content
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

export async function callWorkbenchModel(
  messages: ChatMessage[],
  options: { temperature?: number; maxTokens?: number } = {},
): Promise<string> {
  return callWorkbenchChat(messages, options)
}

/** 模型偶尔会把 JSON 包在代码围栏里，或前后带一句话。 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : trimmed
  try {
    return JSON.parse(candidate)
  } catch {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start === -1 || end <= start) throw new Error('模型输出里找不到 JSON 对象')
    return JSON.parse(candidate.slice(start, end + 1))
  }
}
