import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

type Registry = { linked: string[]; hidden: string[] }
type Workspace = { id: string; name: string; path: string; available: boolean; hidden: boolean }
const directPattern = /^direct:([a-zA-Z0-9_-]{1,100})$/

export function safeTarget(root: string, relative: string) {
  if (!relative || relative.split(/[\\/]/).some(p => !p || p.startsWith('.')) || relative.includes('\0')) throw Error('请使用工作区内的相对路径')
  let target = root
  for (const part of relative.split(/[\\/]/)) {
    target = join(target, part)
    if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error('不能通过符号链接访问文件')
  }
  if (!target.startsWith(root + sep)) throw Error('路径不允许')
  return target
}

export function workspaceStore(project: string) {
  const base = realpathSync(project)
  const managed = join(base, '工作区')
  const direct = join(base, '会话工作区')
  const registry = join(base, '.starlight-workspaces.local')
  function ensureDir(dir: string) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    if (!lstatSync(dir).isDirectory() || realpathSync(dir) !== dir) throw Error('工作区路径已变更，请重新添加')
    return dir
  }
  function read(): Registry {
    return existsSync(registry) ? JSON.parse(readFileSync(registry, 'utf8')) : { linked: [], hidden: [] }
  }
  function save(state: Registry) {
    const temp = registry + '.' + randomUUID()
    writeFileSync(temp, JSON.stringify(state), { flag: 'wx', mode: 0o600 })
    renameSync(temp, registry)
  }
  function list(): Workspace[] {
    ensureDir(managed)
    const { linked, hidden } = read()
    const local = readdirSync(managed, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(entry => join(managed, entry.name))
    return [...new Set([...local, ...linked])].map(path => {
      let available = false
      try { available = realpathSync(path) === path && lstatSync(path).isDirectory() } catch { /* 外接磁盘可能离线 */ }
      const id = 'ws-' + createHash('sha256').update(path).digest('hex').slice(0, 24)
      return { id, name: basename(path), path, available, hidden: hidden.includes(path) }
    })
  }
  function select(id: string, hidden: boolean) {
    const item = list().find(x => x.id === id)
    if (!item) throw Error('找不到该工作区')
    const state = read()
    state.hidden = state.hidden.filter(path => path !== item.path)
    if (hidden) state.hidden.push(item.path)
    save(state)
    return { ...item, hidden }
  }
  function add(path: string) {
    path = realpathSync(path)
    if (!lstatSync(path).isDirectory() || path === dirname(path) || path === direct || path.startsWith(direct + sep)) throw Error('请选择项目文件夹')
    const state = read()
    if (dirname(path) !== managed || basename(path).startsWith('.')) state.linked = [...new Set([...state.linked, path])]
    state.hidden = state.hidden.filter(p => p !== path)
    save(state)
    return list().find(w => w.path === path)!
  }
  function create(name: string) {
    if (!name || name.startsWith('.') || /[\\/:*?"<>|\u0000-\u001f]/.test(name) || name.length > 60) throw Error('请输入 1–60 个字符的有效文件夹名称')
    const path = safeTarget(ensureDir(managed), name)
    if (existsSync(path)) throw Error('同名文件夹已存在，请从列表中打开或恢复')
    mkdirSync(path)
    return add(path)
  }
  function root(id: string) {
    const directId = directPattern.exec(id)?.[1]
    if (directId) return ensureDir(safeTarget(ensureDir(direct), directId))
    const item = list().find(w => w.id === id && !w.hidden && w.available)
    if (!item) throw Error('工作区不可用，请重新添加文件夹')
    return item.path
  }
  function identify(dir: string, items = list()) {
    if (!dir) return
    const path = resolve(dir)
    if (dirname(path) === direct && directPattern.test('direct:' + basename(path))) return 'direct:' + basename(path)
    return items.find(w => w.path === path && !w.hidden)?.id
  }
  return { list, select, create, add, root, identify }
}

// 直接写入原始字节，避免视频在浏览器和网关中重复转成大段 base64。
export async function saveUpload(req: IncomingMessage, root: string, name: string) {
  const limit = 2 * 1024 ** 3
  if (Number(req.headers['content-length']) > limit) throw Error('单个文件不能超过 2 GB')
  const file = basename(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
  if (!file || file.startsWith('.') || Buffer.byteLength(file) > 235) throw Error('文件名无效或过长')
  const into = safeTarget(root, 'uploads')
  mkdirSync(into, { recursive: true })
  const ext = extname(file)
  let bytes = 0
  for (let n = 0; n < 10000; n++) {
    const unique = n ? basename(file, ext) + ' (' + n + ')' + ext : file
    const target = join(into, unique)
    const out = createWriteStream(target, { flags: 'wx', mode: 0o600 })
    try {
      await new Promise<void>((ok, fail) => { out.once('open', () => ok()); out.once('error', fail) })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw error
    }
    try {
      await pipeline(req, new Transform({ transform(chunk, _, done) {
        bytes += chunk.length
        if (bytes > limit) done(Error('单个文件不能超过 2 GB'))
        else done(null, chunk)
      } }), out)
      if (!bytes) throw Error('文件内容为空')
      return { name: unique, path: target, dir: root, bytes }
    } catch (error) {
      try { unlinkSync(target) } catch { /* 已清理 */ }
      throw error
    }
  }
  throw Error('同名文件过多，请重命名')
}
