// Sculta 建模网关：调用本机 sculta CLI（~/.local/bin/sculta，GPL-3.0 开源引擎）做参数化建模。
// 中文指令 → 模型写 Sculta-Pipe 脚本 → CLI 生成水密 GLB → 存入「08_设备模型」自动进资产库。
// /api/sculta/health  GET  探活（CLI 版本）
// 写操作统一经过 Pi 的 sculta_eval 工具。
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile, copyFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'

const SCULTA_BIN = process.env.SCULTA_BIN || join(homedir(), '.local/bin/sculta')

export const SCULTA_RULES = `Sculta-Pipe 语法速览（# 是注释；// 是整除不是注释）：
- 图元：box(sx,sy,sz) cyl(r,h,segs=32,axis=z) cone(r0,r1,h) sphere(r) icosphere(r,subdiv=1) torus(R,r) pipe(ro,ri,h) text3d("T",height=,depth=) gear(z,m=,h=,bore=)
- 图元参数：at=(x,y,z) z0=Z rot=(rx,ry,rz)
- 布尔与变形：add(b,at=) cut(b,at=) intersect(b) shell(t,open_top=true) bevel(edges,w) [vertical|top_rim|bottom_rim|outer_rim|sharp|all] extrude(faces,d) inset(faces,amt) subsurf(levels=1) mirror(x|y|z) array(n,step) radial(n,r=,axis=z)
- 变换：move(x,y,z) rot(rx,ry,rz) scale(sx,sy,sz) align(x|y|z,min|center|max,val) on(base)
- 组合：用 | 管道串联，如 a = box(1,1,1) | bevel(all,0.02)；合并用 union 或 add；变量赋值 name = expr；最后一行留一个变量（或 result）作为输出。
- 材质：mat(name,color=(r,g,b),metallic=0,roughness=0.5)
- 列表可以展开成多个部件，配合 --scene 全部导出；单部件导出时只导出最后一个被修改的变量。

硬规则：
1. 脚本必须水密（strict 模式校验），一次可以建多个部件（多个变量）。
2. 尺寸用米：车间场景里的设备约 0.2~2.5 米。
3. 不要用列表里没有的函数；不确定的语法宁可换成基础图元+布尔。
4. 脚本里不要有 import、print，纯声明式。`

type EvalOutcome = { ok: boolean; log: string; glbPath?: string; pngPath?: string }

/** 「08_设备模型」目录（资产库自动扫描），pi 智能体工具也用。 */
export function scultaDeviceDir(projectRoot: string): string {
  return resolve(resolve(projectRoot, '..'), '08_设备模型')
}

// Sculta 默认导出合并网格。把位置数据的实际范围反馈给模型，便于核对米制尺寸。
function inspectModel(bytes: Buffer) {
  if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'glTF' ||
    bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length ||
    bytes.toString('ascii', 16, 20) !== 'JSON') throw new Error('模型未通过 GLB 文件检查')
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
  const positions = json.meshes?.flatMap((mesh: { primitives: { attributes: { POSITION: number } }[] }) =>
    mesh.primitives.map(p => json.accessors?.[p.attributes.POSITION])) ?? []
  if (!positions.length || !positions.every((a: { count: number; type: string }) => a?.count > 0 && a.type === 'VEC3')) {
    throw new Error('模型未包含有效的网格顶点')
  }
  const bounds = positions[0]
  if (positions.length !== 1 || json.nodes?.length !== 1 || !bounds.min || !bounds.max) return undefined
  const size = [0, 1, 2].map(i => Number((bounds.max[i] - bounds.min[i]).toFixed(5)))
  if (size.some(x => !Number.isFinite(x) || x <= 0)) throw new Error('模型尺寸无效')
  return size
}

/**
 * 跑一段 Sculta-Pipe 脚本并把水密 GLB + 预览图落进「08_设备模型」。
 * pi 智能体的 sculta_eval 工具底层就是它：脚本报错时把 log 原样抛回去，让智能体自己改脚本重试。
 */
export async function scultaEvalScript(script: string, baseName: string, projectRoot: string, signal?: AbortSignal) {
  const dir = scultaDeviceDir(projectRoot)
  await mkdir(dir, { recursive: true })
  const safe = baseName.replace(/[^\w一-龥-]+/g, '_').slice(0, 48) || 'model'
  const base = 'Sculta_' + safe + '_' + randomUUID().slice(0, 8)
  const work = await mkdtemp(join(dir, '.pi-'))
  const model = join(work, 'model.glb')
  const preview = join(work, 'preview.png')
  const glbPath = join(dir, base + '.glb')
  const pngPath = join(dir, base + '.png')
  try {
    const out = await runEval(script, model, preview, work, signal)
    signal?.throwIfAborted()
    if (!out.ok) throw new Error(out.log || '建模引擎执行失败')
    const bytes = await readFile(model)
    const size = inspectModel(bytes)
    signal?.throwIfAborted()
    // 只发布经过校验的新文件。同名、并发或重试都不会覆盖已有资产。
    await copyFile(model, glbPath, constants.COPYFILE_EXCL)
    await copyFile(preview, pngPath, constants.COPYFILE_EXCL).catch(() => undefined)
    return { ok: true, glbPath, pngPath, bytes: bytes.length, size, log: out.log }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

async function runEval(script: string, glbPath: string, pngPath: string, workDir: string, signal?: AbortSignal): Promise<EvalOutcome> {
  const scriptPath = join(workDir, 'model.sculta')
  await writeFile(scriptPath, script, 'utf8')
  try {
    await promisify(execFile)(SCULTA_BIN,
      ['eval', '--strict', '--no-fs', '--out', glbPath, '--render', pngPath, '--size', '512', scriptPath],
      { signal, timeout: 120_000, maxBuffer: 8_000_000, cwd: workDir, env: { HOME: workDir, PATH: '/usr/bin:/bin' } })
    return { ok: true, log: '', glbPath, pngPath }
  } catch (problem) {
    const e = problem as { stdout?: string; stderr?: string }
    return { ok: false, log: [e.stderr, e.stdout].filter(Boolean).join('\n').replaceAll(workDir, '.').slice(0, 1400) }
  }
}

function sendJson(response: any, status: number, payload: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(payload))
}

export function createScultaGateway() {
  return {
    name: 'starlight-sculta-gateway',
    configureServer(server: { middlewares: { use: (path: string, handler: (request: any, response: any) => void) => void } }) {
      server.middlewares.use('/api/sculta/health', (_request: any, response: any) => {
        execFile(SCULTA_BIN, ['--version'], { timeout: 10_000 }, (error, stdout) => {
          if (error) return sendJson(response, 200, { ready: false, reason: '找不到 sculta 命令' })
          sendJson(response, 200, { ready: true, version: stdout.trim().split('\n')[0] })
        })
      })

    },
  }
}
