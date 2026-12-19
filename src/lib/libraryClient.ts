/**
 * 资产库和成片页的客户端。数据全部来自开发服务器扫描到的真实文件。
 */

export type AssetItem = {
  id: string
  file: string
  path: string
  base: string
  label: string
  kind: string
  source: string
  sourceLabel: string
  sourceNote: string
  ext: string
  bytes: number
  mtime: number
  triangles: number | null
  inScene: boolean
  previewable: boolean
}

export type AssetSource = { id: string; label: string; note: string }

export type AssetIndex = { sources: AssetSource[]; items: AssetItem[] }

export type FilmInfo = {
  film: {
    name: string
    bytes: number
    mtime: number
    preview: string | null
    durationSec: number | null
    width: number | null
    height: number | null
    codec: string | null
    fps: number | null
  } | null
  ue: { projectPath: string; engine: string; plugins: string[]; pixelStreaming: boolean } | null
  editorRunning: boolean
  projectOpen: boolean
}

async function readError(response: Response) {
  const payload = (await response.json().catch(() => null)) as { error?: string } | null
  return payload?.error ?? `接口返回 ${response.status}`
}

export async function fetchAssets(): Promise<AssetIndex> {
  const response = await fetch('/api/assets')
  if (!response.ok) throw new Error(await readError(response))
  return (await response.json()) as AssetIndex
}

export async function fetchFilm(): Promise<FilmInfo> {
  const response = await fetch('/api/film')
  if (!response.ok) throw new Error(await readError(response))
  return (await response.json()) as FilmInfo
}

export function assetFileUrl(id: string) {
  return `/api/assets/file?id=${encodeURIComponent(id)}`
}

export function filmUrl() {
  return '/api/film/file'
}

export function filmPreviewUrl() {
  return '/api/film/preview'
}

export function formatBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${bytes} B`
}
