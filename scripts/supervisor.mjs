// 星际思维 3D 工作台 · 服务守护进程
// 职责：保证工作台(5173)、PlayCanvas 编辑器(3487) 两个本地服务一直在跑。
// 角色工作室（Charakuru 源码）已内嵌进工作台同源 /app/，不再单独起 8766 进程，
// 所以这里只剩两个服务。
//
// 每 10 秒做一次健康检查；连续 2 次无响应才判定掉线并重启，避免角色重建/卡片重绘时
// 一次短暂的卡顿就被误杀（之前 8766 老是「掉」就是单次超时即重启导致的）。
// 配合 macOS LaunchAgent（com.starlight.workbench）可在开机后自动运行、崩溃后自动拉起。
import { spawn, execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
// 项目根固定写死：本脚本可能被复制到 ~/.starlight 供 launchd 使用，不能依赖脚本自身位置推导
const ROOT = '/Users/a/Documents/Codex/2026-12-18/new-chat-2/outputs/车间三维安全视频/starlight-3d-workbench'
const LOG_DIR = join(ROOT, 'logs')

// 单实例锁：防止 launchd 版和手动版守护进程同时跑
const LOCK_FILE = '/tmp/starlight-supervisor.lock'
if (existsSync(LOCK_FILE)) {
  try {
    const oldPid = Number(readFileSync(LOCK_FILE, 'utf8').trim())
    process.kill(oldPid, 0) // 还活着 → 直接退出
    console.log(`已有守护进程在运行（pid ${oldPid}），本实例退出。`)
    process.exit(0)
  } catch {
    unlinkSync(LOCK_FILE) // 残留锁文件，清掉
  }
}
writeFileSync(LOCK_FILE, String(process.pid))
process.on('exit', () => { try { unlinkSync(LOCK_FILE) } catch {} })

const SERVICES = [
  { name: '工作台前端', port: 5173, health: '/', cwd: ROOT, args: ['run', 'dev'] },
  { name: 'PlayCanvas 编辑器', port: 3487, health: '/index.html', cwd: join(ROOT, 'opensource/playcanvas-editor'), args: ['run', 'dev'] },
]

const PROBE_TIMEOUT_MS = 10_000
const FAILS_BEFORE_RESTART = 2
const TICK_MS = 10_000
const CHILD_KILL_GRACE_MS = 3000

mkdirSync(LOG_DIR, { recursive: true })
// launchd 环境下 PATH 只有系统目录，补上 node/npm 所在目录，保证子进程能找到 npm
const NODE_BIN = dirname(process.execPath)
process.env.PATH = `${NODE_BIN}:${process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin'}`
const log = (text) => {
  const line = `[${new Date().toISOString()}] ${text}`
  try { appendFileSync(join(LOG_DIR, 'supervisor.log'), line + '\n') } catch {}
  console.log(line)
}

const state = new Map() // name -> { child, restarting, fails, wasDown }

function killChild(entry, port) {
  if (entry?.child) {
    try { process.kill(-entry.child.pid, 'SIGTERM') } catch {}
    entry.child = null
  }
  // 守护进程重启后旧服务的 child 句柄丢了，按端口把占用者找出来杀掉（只在本机 loopback 端口上）
  try {
    const out = execFileSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' })
    for (const pidText of out.split('\n').map((line) => line.trim()).filter(Boolean)) {
      const pid = Number(pidText)
      if (Number.isInteger(pid) && pid > 1 && pid !== process.pid) {
        try { process.kill(pid, 'SIGTERM') } catch {}
      }
    }
  } catch {
    // lsof 不可用或端口没人监听，交给后面的启动重试
  }
}

function startService(service, entry) {
  log(`启动 ${service.name}（端口 ${service.port}）…`)
  try {
    const child = spawn('npm', service.args, {
      cwd: service.cwd,
      env: process.env,
      stdio: 'ignore',
      detached: true, // 独立进程组，便于整组杀掉重启
    })
    child.on('error', (error) => log(`${service.name} 启动失败：${error.message}`))
    child.unref()
    entry.child = child
  } catch (error) {
    log(`${service.name} 启动异常：${error.message}`)
  }
}

async function probe(service) {
  try {
    const response = await fetch(`http://127.0.0.1:${service.port}${service.health}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    return response.ok || response.status < 500
  } catch {
    return false
  }
}

async function check(service) {
  const entry = state.get(service.name)
  if (entry.restarting) return
  const ok = await probe(service)
  if (ok) {
    if (entry.wasDown) log(`${service.name} 已恢复（端口 ${service.port}）`)
    entry.wasDown = false
    entry.fails = 0
    return
  }
  entry.fails += 1
  // 连续失败计数没到阈值：先记一笔，下一轮再看
  if (entry.fails < FAILS_BEFORE_RESTART) {
    log(`${service.name} 探活失败（${entry.fails}/${FAILS_BEFORE_RESTART}），再观察一轮…`)
    return
  }
  entry.wasDown = true
  entry.restarting = true
  entry.fails = 0
  log(`${service.name} 连续 ${FAILS_BEFORE_RESTART} 次无响应，正在重启…`)
  killChild(entry, service.port)
  // 稍等端口释放再拉起，避免 vite 端口占用冲突
  setTimeout(() => {
    startService(service, entry)
    entry.restarting = false
  }, CHILD_KILL_GRACE_MS)
}

for (const service of SERVICES) state.set(service.name, { child: null, restarting: false, fails: 0, wasDown: true })

async function tick() {
  await Promise.all(SERVICES.map((service) => check(service)))
}

log('星际思维服务守护进程已启动（工作台前端 5173 + PlayCanvas 3487；角色工作室已内嵌 5173/app/）')
await tick()
setInterval(tick, TICK_MS)

process.on('SIGTERM', () => {
  log('守护进程收到退出信号，保留各服务进程继续运行。')
  process.exit(0)
})
