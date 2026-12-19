// 把 Charakuru（原 8766 独立进程）的源码内嵌进工作台的开发服务器。
//
// 原来：工作台(5173) 的「角色」页用 iframe 指向 http://127.0.0.1:8766/app/，
//       8766 是另一个进程，被守护进程每 10 秒健康检查，稍慢就被杀重启 → 页面老是掉。
// 现在：同一台 Vite 服务器（5173）直接挂载 Charakuru 的接口与静态页面：
//       页面：/app/            （同源 iframe）
//       接口：/api/settings|characters|requests|motions|app|state
//       数据：仍是 Charakuru 的原数据目录（~/Library/Application Support/Charakuru，
//             或用 CHARAKURU_DATA_DIR 覆盖），已有角色不用迁。
//
// 这里不改 Charakuru 本体代码，只复刻它 server.mjs 里的路由顺序，改用 connect 中间件签名。
import fs from 'node:fs/promises'
import path from 'node:path'
import { sameOrigin } from './charakuru/server-jobs.mjs'
import { createSettingsHandler } from './charakuru/server-settings.mjs'
import { createCharactersHandler } from './charakuru/server-characters.mjs'
import { createEarlyHandler } from './charakuru/server-early.mjs'
import { createLateHandler } from './charakuru/server-late.mjs'
import { createRequestsHandler } from './charakuru/server-requests.mjs'
import { dataRoot, pathWarning } from './charakuru/scripts/store/paths.mjs'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.vrma': 'model/gltf-binary',
  '.vrm': 'model/gltf-binary',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
}

/** Charakuru 自己处理的接口命名空间；其余 /api/* 留给工作台。 */
const CHARAKURU_API = /^\/api\/(settings|characters|requests|motions|app|state)(\/|$)/

export function createCharakuruMiddleware({ kitDir, dataDir, port = 5173, version = '2.0.0' } = {}) {
  const kit = path.resolve(kitDir)
  const pub = path.join(kit, 'public')
  const data = dataDir ? path.resolve(dataDir) : dataRoot()

  const handleSettings = createSettingsHandler({ root: data })
  const handleCharacters = createCharactersHandler({ root: data })
  const handleEarly = createEarlyHandler({ root: data })
  const handleLate = createLateHandler({ root: data })
  const handleRequests = createRequestsHandler({ root: data, kit, port, version })

  const warn = pathWarning(data)
  if (warn) console.warn('[警告 / Warning] ' + warn)

  const send = (res, status, body, type = 'application/json') => {
    res.writeHead(status, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(body)
  }

  const runHandlers = async (req, res, pathname) => {
    if (await handleSettings(req, res, pathname)) return true
    if (await handleEarly(req, res, pathname)) return true
    if (await handleLate(req, res, pathname)) return true
    if (await handleRequests(req, res, pathname)) return true
    if (await handleCharacters(req, res, pathname)) return true
    return false
  }

  const serveStatic = async (req, res, pathname) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false
    let rel
    try {
      rel = decodeURIComponent(pathname.slice(1)) + (pathname.endsWith('/') ? 'index.html' : '')
    } catch {
      return false
    }
    const file = path.resolve(pub, rel)
    if (file !== pub && !file.startsWith(pub + path.sep)) return false
    let bytes
    try {
      const info = await fs.stat(file)
      if (!info.isFile()) return false
      bytes = await fs.readFile(file)
    } catch {
      return false
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(req.method === 'HEAD' ? undefined : bytes)
    return true
  }

  /** connect 中间件：不归 Charakuru 的请求交给 Vite 后续中间件。 */
  async function charakuruMiddleware(req, res, next) {
    let pathname
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname
    } catch {
      return next()
    }

    const claimsApi = CHARAKURU_API.test(pathname)
    const claimsPage = pathname === '/app' || pathname.startsWith('/app/')

    if (!claimsApi && !claimsPage) {
      // 其余路径只有当它确实是 Charakuru public/ 里的文件（品牌图、字体、vendor）时才接管。
      const served = await serveStatic(req, res, pathname).catch(() => false)
      if (!served) next()
      return
    }

    if (!sameOrigin(req)) {
      return send(res, 403, JSON.stringify({ error: 'Local access only' }))
    }
    if (pathname === '/app') {
      res.writeHead(302, { Location: '/app/', 'Cache-Control': 'no-store' })
      return res.end()
    }

    try {
      if (claimsApi) {
        if (await runHandlers(req, res, pathname)) return
        if (pathname.startsWith('/api/')) return next()
      }
      if (await serveStatic(req, res, pathname)) return
      next()
    } catch (error) {
      if (!res.headersSent) {
        send(res, 400, JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
      } else {
        res.destroy()
      }
    }
  }

  charakuruMiddleware.dataRoot = data
  charakuruMiddleware.kitDir = kit
  return charakuruMiddleware
}
