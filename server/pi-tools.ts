import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { arr, num, obj, oneOf, str, unsafe, type Schema } from '@earendil-works/pi-schema'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { AgentMode, Approval, RunView, SceneReceipt, WorkContext } from '../src/lib/agentTypes.js'
import type { Plan, PlanValidation } from '../src/lib/planTypes.js'
import { applyScenePatch, objectIds, validateScenePatch, type ScenePatch } from '../src/lib/sceneTypes.js'
import { readFilm, readUeProject, scanAssets, scanReference } from './library.js'
import { scultaEvalScript, scultaDeviceDir } from './sculta.js'
import { blenderExecCode, blenderSceneInfo } from './blender.js'

export type ToolContext = {
  projectRoot: string
  work: WorkContext
  plan: Plan | null
  schema: Schema
  mode: AgentMode
  run: RunView
  validate: (json: string, signal?: AbortSignal) => Promise<PlanValidation>
  confirm: (action: Approval) => Promise<SceneReceipt>
  signal: AbortSignal
}

function tool<T extends Schema>(name: string, label: string, description: string, parameters: T,
  execute: AgentTool<T>['execute']): AgentTool<T> {
  return { name, label, description, parameters, execute }
}

function report(summary: string, data?: unknown) {
  const text = data === undefined ? summary : summary + '\n' + JSON.stringify(data).slice(0, 128000)
  return { content: [{ type: 'text' as const, text }], details: { summary } }
}

const vector = arr(num({ minimum: -1000, maximum: 1000 }), { minItems: 3, maxItems: 3 })
const title = str({ minLength: 1, maxLength: 140 })
const patchArgs = obj({
  summary: title,
  moves: arr(obj({
    target: oneOf(objectIds),
    kind: oneOf(['delta', 'set']),
    xyz: vector,
  }), { minItems: 1, maxItems: 4 }),
})

export function workbenchTools(ctx: ToolContext): AgentTool<any>[] {
  const { projectRoot, mode, run, work, signal } = ctx
  const root = dirname(projectRoot)
  let snapshot = false
  const submitted = new Set<string>()
  const tools: AgentTool<any>[] = [
    tool('project_status', '查看工程', '读取当前草稿全文、已审版本号、本机坐标、角色标记及本轮新增文件。', obj({}), async () => {
      const plan = run.plan ?? ctx.plan
      return report((plan ? '草稿 r' + plan.revision + ' · ' + plan.shots.length + ' 个镜头' : '暂无草稿') +
        ' · 场景 ' + work.scene.version, { ...work, plan, artifacts: run.artifacts })
    }),
    tool('assets_search', '查找资产', '在工程资产库按名称、类型或文件名检索。query 为空列出全部。inScene 仅指清单记录。', obj({
      query: str({ maxLength: 100 }),
    }), async (_, { query }) => {
      const items = await scanAssets(projectRoot, root, false)
      const matches = items.filter(item => [item.file, item.kind, item.label, item.sourceLabel]
        .some(value => value.toLowerCase().includes(query.trim().toLowerCase())))
      return report('匹配 ' + matches.length + ' 项资产' + (matches.length > 100 ? '，仅显示前 100 项' : ''),
        matches.slice(0, 100).map(({ id, label, kind, bytes, inScene }) => ({ id, label, kind, bytes, inScene })))
    }),
  ]
  if (mode === 'agent' || mode === 'plan') tools.push(
    tool('reference_list', '查看对标资料', '仅列出对标视频、拆解资料名称与媒体参数。未读画面或文档，不能用作事故事实。', obj({}), async () => {
      const { videos, docs } = await scanReference(root)
      return report(videos.length + ' 条对标视频 · ' + docs.length + ' 份拆解资料', { videos, docs })
    }),
    tool('delivery_status', '检查成片与 UE5', '只读检查已有成片及 UE 工程配置。无法据此断言正在渲染或像素流已运行。', obj({}), async () => {
      const [film, ue] = await Promise.all([readFilm(root), readUeProject(root)])
      return report((film ? '找到成片' : '未找到成片') + (ue ? ' · 已读 UE 工程' : ' · 未找到 UE 工程'),
        { film, ue: ue && { engine: ue.engine, pixelStreamingPlugin: ue.pixelStreaming } })
    }),
    tool('plan_check', '核查制作方案', '检查当前草稿的格式、证据、帧范围、资产与待核实事项。', obj({}), async () => {
      const plan = run.plan ?? ctx.plan
      if (!plan) return report('尚无方案可供核查')
      const check = await ctx.validate(JSON.stringify(plan), signal)
      return report(check.ok ? '方案通过校验 · ' + plan.openQuestions.length + ' 个待核实项' : '发现 ' + check.errors.length + ' 处错误',
        { ...check, assets: plan.assets, openQuestions: plan.openQuestions })
    }),
    tool('plan_submit', '生成并校验草稿', '创建或修改方案必须调用此工具。直接传入符合 Schema 的完整方案各字段。校验通过才会交给用户审核，不会自动上时间线。所有 id（planId 与每条的 id）只能用小写英文字母、数字、下划线，不超过 32 个字符，例如 shot_1、asset_1、q_1，不能用中文、大写、空格或短横线。镜头描述、待确认事项用大白话写给外行看。',
      unsafe<Plan>(ctx.schema), async (_, plan) => {
        const base = run.plan ?? ctx.plan
        if (base && plan.revision <= base.revision) throw new Error('请递增草稿版本至 ' + (base.revision + 1))
        const check = await ctx.validate(JSON.stringify(plan), signal)
        signal.throwIfAborted()
        if (!check.ok) throw new Error('未采用。请修正后重交：' + check.errors.join('，').slice(0, 1200))
        run.plan = plan
        run.validation = check
        return report('草稿 r' + plan.revision + ' · ' + plan.shots.length + ' 镜 · 已校验，待人工审核',
          { warnings: check.warnings, assets: plan.assets, openQuestions: plan.openQuestions })
      }),
  )
  if (mode === 'agent' || mode === 'scene') tools.push(
    tool('scene_patch', '核对场景位置', '提出一组位置变更。右 +x，上 +y，向前 +z，单位米。经用户确认后读取实际回执。', patchArgs,
      async (_, { summary, moves }) => {
        const scene = work.scene
        const patch: ScenePatch = {
          id: 'pi-' + randomUUID(), baseVersion: scene.version, summary, source: 'gateway',
          operations: moves.map(({ target, kind, xyz }) => {
            if (scene.lockedTargets.includes(target)) throw new Error('对象已锁定：' + target)
            const pos = xyz as [number, number, number]
            return kind === 'set' ? { op: 'transform.set', target, value: pos, instruction: summary }
              : { op: 'transform.delta', target, delta: pos, instruction: summary }
          }),
        }
        const error = validateScenePatch(scene, patch)
        if (error) throw new Error(error)
        const receipt = await ctx.confirm({ kind: 'scene', id: randomUUID(), patch })
        if (!receipt.ok) throw new Error(receipt.message)
        if (receipt.preview) return report(receipt.message)
        if (receipt.localOnly) run.localOnly = true
        work.scene = applyScenePatch(scene, patch)
        return report(receipt.message, { nodes: work.scene.nodes, version: work.scene.version })
      }),
  )
  if (mode === 'agent' || mode === 'sculta') tools.push(
    tool('sculta_eval', '生成设备模型', '按明确的建模要求运行 Sculta-Pipe，严格检查水密性，新建 GLB 入库，返回真实文件名。不要重复已成功的脚本。',
      obj({ script: str({ minLength: 1, maxLength: 16000 }), name: title }), async (_, { script, name }) => {
        if (submitted.has(script.trim())) throw new Error('此脚本已生成过文件，请使用已有产物。')
        if (run.artifacts.length >= 4) throw new Error('本轮已生成 4 个文件，请先核查。')
        const { glbPath, bytes, size } = await scultaEvalScript(script, name, projectRoot, signal)
        const file = basename(glbPath)
        const artifact = { id: 'device:' + file, file, bytes, size }
        submitted.add(script.trim())
        run.artifacts.push(artifact)
        const measure = size ? ' · 网格 XYZ ' + size.join(' × ') + ' 米（Y 向上）' : ''
        return report('已入库 ' + file + ' · ' + bytes + ' 字节' + measure, artifact)
      }),
  )
  if (mode === 'agent' || mode === 'blender') tools.push(
    tool('blender_status', '读取 Blender 场景', '读取本机 Blender 插件的实际场景快照，修改前后都要调用。', obj({}), async () => {
      const scene = await blenderSceneInfo(10000, signal)
      snapshot = true
      return report('已读取 Blender 场景（最多展示 10 个对象）', scene.slice(0, 8000))
    }),
    tool('blender_execute', '修改 Blender 场景', '先读取场景。逐次审核 bpy 脚本后执行。导入本次生成的 GLB 时用字符串 "__NEW_GLB_1__" 表示第一个新文件，按序递增。操作后检查场景。',
      obj({ summary: title, code: str({ minLength: 1, maxLength: 8000 }) }), async (_, { summary, code }) => {
        if (!snapshot) throw new Error('请先读取 Blender 场景。')
        // 路径在本机替换，模型只需知道本轮产物序号。
        const script = code.replace(/__NEW_GLB_(\d+)__/g, (_, n) => {
          const artifact = run.artifacts[Number(n) - 1]
          if (!artifact) throw new Error('没有该序号的新模型。')
          return join(scultaDeviceDir(projectRoot), artifact.file)
        })
        // 仅作第一道明显危险操作检查，绝不替代用户审阅，bpy 不是权限沙箱。
        if (/(?:^|[;\n])\s*(?:from\s+|import\s+(?!bpy\s*(?:$|[;\n])))|__|\b(?:eval|exec|open|compile|getattr|setattr|globals|locals|input|breakpoint)\s*\(|\.(?:wm|preferences|libraries|scripts|handlers|texts|save|remove|delete|unlink|system|driver_add|user_clear)\b/i.test(script)) {
          throw new Error('脚本包含不允许的导入、系统、删除或文件操作。请仅用 bpy 进行非破坏性场景编辑。')
        }
        const decision = await ctx.confirm({ id: randomUUID(), kind: 'blender', code: script, summary })
        if (!decision.ok) throw new Error('没有执行权限。')
        signal.throwIfAborted()
        snapshot = false
        const result = await blenderExecCode(script, 90000, signal)
        return report('Blender 已回执，需核对场景', result.replace(/\/Users\/[^\s"']+/g, '[本机路径]'))
      }),
  )
  return tools
}
