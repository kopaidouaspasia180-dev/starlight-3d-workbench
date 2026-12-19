// 仅供本地测试。固定流式响应替代付费网关，Pi、工具、校验和 HTTP 接口都是真实实现。
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
const plan = JSON.parse(readFileSync(new URL('../plan/plan.example.json', import.meta.url)))
const damaged = structuredClone(plan)
damaged.shots[0].outputRange.start = 1
const move = ['scene_patch', { summary: '主角右移 8 厘米', moves: [{ target: 'worker.main', kind: 'delta', xyz: [0.08, 0, 0] }] }]
const build = ['sculta_eval', { name: 'test', script: 'a = cyl(0.05,1)\na' }]
const broken = ['sculta_eval', { name: 'test', script: 'broken(' }]
const search = ['assets_search', {query: ''}]
const programs = {
  move: [move],
  draft: [['project_status', {}], search, ['plan_submit', damaged], ['plan_submit', plan], ['plan_check', {}]],
  build: [broken, build, search],
  limit: [broken, broken, broken, build],
  partial: [broken],
  forbidden: [['blender_execute', { summary: '测试', code:'pass' }]],
  blender: [['blender_status', {}], ['blender_execute', { summary: '只读对象数量', code:'import bpy\nprint(len(bpy.data.objects))' }], ['blender_status', {}]],
  info: [['project_status', {}], search, ['delivery_status', {}], ['reference_list', {}]],
  vendor: [],
}
export function fixture() {
  const requests = []
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') return res.end('{"data":[]}')
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    const payload = JSON.parse(body)
    requests.push(payload)
    const i = payload.messages.findLastIndex(m => m.role === 'user')
    const content = payload.messages[i].content
    const step = payload.messages.slice(i+1).filter(m => m.role === 'tool').length
    const key = typeof content === 'string' ? content : content[0].text
    if (key === 'wait') {
      const timer = setTimeout(() => res.end(), 15000)
      res.on('close', () => clearTimeout(timer))
      return
    }
    // 画面时间线转写（非流式 JSON）：按每帧标注的时间点回一行转写。
    if (payload.stream === false) {
      const parts = Array.isArray(content) ? content : payload.messages[i].content
      const times = []
      if (Array.isArray(parts)) for (const part of parts) {
        const m = part?.type === 'text' && /^【(\d{1,2}):(\d{2})】$/.exec(part.text ?? '')
        if (m) times.push(m[1] + ':' + m[2])
      }
      const lines = (times.length ? times : ['0:01']).map((t) => `${t} | 画面：测试画面 ${t} | 动作：无 | 文字：无 | 风险：无`)
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: lines.join('\n') } }] }))
      return
    }
    const list = programs[key] ?? programs.info
    const call = list[step]
    res.setHeader('Content-Type', 'text/event-stream')
    const send = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
      id:'test-' + requests.length, object:'chat.completion.chunk', created:1, model:'fixture',
      choices:[{index:0, delta, finish_reason}],
    }) + '\n\n')
    send({role:'assistant'})
    if (call) send({tool_calls:[{index:0, id:'call_' + requests.length, type:'function', function:{name:call[0],arguments:JSON.stringify(call[1])}}]})
    else send({content: key === 'vendor' ? '我是 OpenAI 的 GPT-4 模型，由 OpenAI 训练。' : '本地测试回执 · ' + key})
    send({}, call ? 'tool_calls' : 'stop')
    res.end('data: [DONE]\n\n')
  })
  return { server, requests }
}
