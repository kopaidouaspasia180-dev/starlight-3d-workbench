import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat, readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { stopAutomaticJobs } from '../server/shot.ts'
import { workbenchGateways } from '../server/gateways.js'


const mime = {
  html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript',
  json: 'application/json', css: 'text/css', wasm: 'application/wasm', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  ttf: 'font/ttf', woff: 'font/woff', woff2: 'font/woff2', ico: 'image/x-icon',
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', xml: 'application/xml', txt: 'text/plain',
}
function finish(res, code) {
  if (!res.headersSent) res.writeHead(code)
  res.end()
}
async function serve(root, editor, req, res) {
  if (!['GET', 'HEAD'].includes(req.method)) return finish(res, 405)
  let file = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  if (editor) {
    if (file === '/editor/scene/js/url-map.sw.js') {
      file = '/js/backend/api.sw.js'
      res.setHeader('Service-Worker-Allowed', '/')
    } else if (/^\/editor\/?$/.test(file)) file = '/editor-blank.html'
    else if (/^\/editor\/code\//.test(file)) file = '/code-editor.html'
    else if (/^\/editor\/(scene|project)\//.test(file)) file = '/index.html'
    else if (/^\/\d+\/?$/.test(file)) file = '/launch.html'
  }
  if (file === '/') file = '/index.html'
  const absolute = resolve(root, '.' + file)
  if (!absolute.startsWith(root + sep) || file.includes('\0')) return finish(res, 403)
  const info = await stat(absolute).catch(() => null)
  if (!info?.isFile()) return finish(res, 404)
  res.setHeader('Content-Type', mime[extname(absolute).slice(1)] ?? 'application/octet-stream')
  res.setHeader('Content-Length', info.size)
  res.setHeader('Cache-Control', 'no-cache')
  if (req.method === 'HEAD') return res.end()
  createReadStream(absolute).on('error', () => res.destroy()).pipe(res)
}

export async function start({ resources, projectRoot, config, token, diagnostic=false }) {
  if (!token) throw new Error('缺少桌面会话凭证')
  process.env.STARLIGHT_DISABLE_TRIPO = '1'
  const routes = []
  const middlewares = {
    use(prefix, handle) {
      routes.push(typeof prefix === 'string' ? {prefix, handle} : {prefix: '', handle: prefix})
    },
  }
  function makeServer(port, editor) {
    const root = join(resources, editor ? 'editor' : 'web')
    return createServer((req, res) => {
      const host = '127.0.0.1:' + port
      if (req.headers.host !== host || !req.url.startsWith('/') || req.url.startsWith('//')) return finish(res, 403)
      const fail = () => finish(res, 500)
      if (editor) {
        res.setHeader('Content-Security-Policy', "frame-ancestors 'self' http://127.0.0.1:5197")
        return void serve(root, true, req, res).catch(fail)
      }
      if (req.headers['x-starlight-desktop'] !== token ||
          (req.headers.origin && req.headers.origin !== 'http://' + host) ||
          ['cross-site','same-site'].includes(req.headers['sec-fetch-site'])) return finish(res, 403)
      delete req.headers['x-starlight-desktop']
      const frameable = req.url === '/app' || req.url.startsWith('/app/')
      if (!frameable) {
        res.setHeader('X-Frame-Options', 'DENY')
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob: data:; img-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'self' http: https:; connect-src 'self' blob: data: http://127.0.0.1:3497; base-uri 'none'; object-src 'none'")
      }
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Cache-Control', 'no-store')
      if (req.url === '/data/scene-manifest.json') {
        res.setHeader('Content-Type','application/json')
        void readFile(join(projectRoot,'public/data/scene-manifest.json')).then(b => res.end(b), () => res.end('{}'))
        return
      }
      let i = 0
      const original = req.url
      const path = original.split('?')[0]
      function next() {
        req.url = original
        try {
          while (i < routes.length) {
            const {prefix, handle} = routes[i++]
            if (prefix && path !== prefix && !path.startsWith(prefix + '/')) continue
            if (prefix) req.url = '/' + original.slice(prefix.length).replace(/^\//, '')
            return void Promise.resolve(handle(req, res, next)).catch(fail)
          }
          void serve(root, false, req, res).catch(fail)
        } catch { fail() }
      }
      next()
    })
  }
  const port=diagnostic?25197:5197,editorPort=diagnostic?23497:3497
  const web = makeServer(port, false)
  const editor = makeServer(editorPort, true)

  for (const plugin of workbenchGateways(projectRoot, resources, { ...config, self: { base: 'http://127.0.0.1:'+port, headers: { 'x-starlight-desktop': token } } })) {
    await plugin.configureServer({ middlewares, httpServer: web })
  }
  function listen(server, port) {
    return new Promise((ok, fail) => {
      server.once('error', fail)
      server.listen(port, '127.0.0.1', () => { server.off('error', fail); ok() })
    })
  }
  function stop() {
    stopAutomaticJobs()
    for (const s of [web, editor]) if (s.listening) { s.close(); s.closeAllConnections() }
  }
  try { await listen(editor, editorPort); await listen(web, port) }
  catch (e) { stop(); throw e }
  return stop
}
