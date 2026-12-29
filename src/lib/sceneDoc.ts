// 工作台场景文档：智能体与三维场景之间的唯一数据契约。
// 智能体（OpenCode）在自己的工作区里读写 scene.json，工作台服务端校验后由前端实时渲染。
export type Vec3 = [number, number, number]

export const sceneItemTypes = ['box', 'sphere', 'cylinder', 'cone', 'torus', 'plane', 'capsule', 'model'] as const
export type SceneItemType = typeof sceneItemTypes[number]

export type SceneItem = {
  id: string
  type: SceneItemType
  name?: string
  /** 米制，Y 轴向上。 */
  position: Vec3
  /** 角度（度）。 */
  rotation: Vec3
  scale: Vec3
  /** 尺寸含义随类型变化，见 sceneSizeHint。 */
  size: Vec3
  color: string
  opacity: number
  roughness: number
  metalness: number
  emissive?: string
  /** type=model 时指向工作区内的 .glb/.gltf 相对路径。 */
  src?: string
  grounded?: boolean
  visible: boolean
}

export type SceneDoc = {
  camera?: {position:Vec3;target:Vec3;fov:number}
  version: 1
  name: string
  items: SceneItem[]
}

/** 给智能体和界面的尺寸说明。 */
export const sceneSizeHint: Record<SceneItemType, string> = {
  box: 'size = [宽, 高, 深]',
  sphere: 'size[0] = 直径',
  cylinder: 'size = [直径, 高, 任意]',
  cone: 'size = [底圆直径, 高, 任意]',
  capsule: 'size = [直径, 高, 任意]',
  torus: 'size = [外径, 管直径, 任意]',
  plane: 'size = [宽, 深, 任意]（水平地面，朝上）',
  model: 'size 不生效，用 src 指向 .glb/.gltf',
}

export const sceneDocExample = {
  version: 1,
  name: '示例场景',
  items: [
    { id: 'warning_pillar', type: 'box', name: '红色警示柱', position: [0, 0.5, 0], size: [0.4, 1, 0.4], color: '#e5484d' },
    { id: 'safety_cone', type: 'cone', name: '锥桶', position: [1.2, 0.35, 0.4], size: [0.6, 0.7, 0], color: '#ff8a00' },
    { id: 'worker', type: 'model', name: '工人模型', position: [-1.5, 0, 1], src: 'assets/worker.glb' },
  ],
}

const MAX_ITEMS = 400
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function num(value: unknown, fallback: number, min: number, max: number) {
  return isFiniteNumber(value) ? Math.min(max, Math.max(min, value)) : fallback
}

function vec3(value: unknown, fallback: Vec3, min: number, max: number): Vec3 {
  if (isFiniteNumber(value)) return [num(value, fallback[0], min, max), num(value, fallback[1], min, max), num(value, fallback[2], min, max)]
  if (!Array.isArray(value)) return [...fallback]
  return [
    num(value[0], fallback[0], min, max),
    num(value[1], fallback[1], min, max),
    num(value[2], fallback[2], min, max),
  ]
}

const colorPattern = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
function color(value: unknown, fallback: string) {
  return typeof value === 'string' && colorPattern.test(value.trim()) ? value.trim().toLowerCase() : fallback
}

function cleanSrc(value: unknown) {
  if (typeof value !== 'string') return undefined
  const src = value.trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (!src || src.startsWith('/') || src.split('/').some(part => part === '..' || part === '' || part.startsWith('.'))) return undefined
  if (!/\.(glb|gltf)$/i.test(src)) return undefined
  return src
}

const defaultSize: Record<SceneItemType, Vec3> = {
  box: [1, 1, 1],
  sphere: [1, 1, 1],
  cylinder: [1, 1, 1],
  cone: [1, 1, 1],
  capsule: [1, 1, 1],
  torus: [1, 0.25, 0.25],
  plane: [1, 1, 1],
  model: [1, 1, 1],
}

const defaultColor = '#8fa3c8'

export function normalizeSceneDoc(raw: unknown): { doc: SceneDoc; warnings: string[] } {
  const warnings: string[] = []
  const source = Array.isArray(raw) ? { items: raw } : raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
  if (!source) return { doc: { version: 1, name: '工作台场景', items: [] }, warnings: ['scene.json 不是有效对象'] }
  const c=(source as Record<string,unknown>).camera as Partial<NonNullable<SceneDoc['camera']>>|undefined
  const camera=c&&Array.isArray(c.position)&&Array.isArray(c.target)?{position:vec3(c.position,[6,6,11],-2000,2000),target:vec3(c.target,[0,1,0],-2000,2000),fov:num(c.fov,42,10,110)}:undefined
  const rawItems = Array.isArray(source.items) ? source.items : []
  if (!Array.isArray(source.items)) warnings.push('scene.json 缺少 items 数组')
  if (rawItems.length > MAX_ITEMS) warnings.push(`物件超过 ${MAX_ITEMS} 个，只显示前 ${MAX_ITEMS} 个`)
  const used = new Set<string>()
  const items: SceneItem[] = []
  rawItems.slice(0, MAX_ITEMS * 2).forEach((entry, index) => {
    if (items.length >= MAX_ITEMS) return
    if (!entry || typeof entry !== 'object') { warnings.push(`第 ${index + 1} 项不是对象，已跳过`); return }
    const raw = entry as Record<string, unknown>
    const type = typeof raw.type === 'string' && (sceneItemTypes as readonly string[]).includes(raw.type) ? raw.type as SceneItemType : null
    if (!type) { warnings.push(`第 ${index + 1} 项 type=${String(raw.type)} 不支持，已跳过`); return }
    const rawId = typeof raw.id === 'string' ? raw.id.trim().replace(/[^\w-]/g, '_').slice(0, 64) : ''
    let id = rawId || `item_${index + 1}`
    let suffix = 1
    while (used.has(id)) id = `${rawId || `item_${index + 1}`}_${++suffix}`
    used.add(id)
    const emit = raw.emissive !== undefined && raw.emissive !== '' ? color(raw.emissive, '') : ''
    const src = type === 'model' ? cleanSrc(raw.src) : undefined
    if (type === 'model' && !src) warnings.push(`物件 ${id} 是 model，但 src 不是工作区内的 .glb/.gltf 路径`)
    const item: SceneItem = {
      id, type,
      ...(typeof raw.name === 'string' && raw.name.trim() ? { name: raw.name.trim().slice(0, 80) } : {}),
      position: vec3(raw.position, [0, 0, 0], -2000, 2000),
      rotation: vec3(raw.rotation, [0, 0, 0], -3600, 3600),
      scale: vec3(raw.scale, [1, 1, 1], 0.001, 1000),
      size: vec3(raw.size, defaultSize[type], 0.001, 2000),
      color: color(raw.color, defaultColor),
      opacity: num(raw.opacity, 1, 0, 1),
      roughness: num(raw.roughness, 0.65, 0, 1),
      metalness: num(raw.metalness, 0.1, 0, 1),
      ...(emit ? { emissive: emit } : {}),
      ...(src ? { src } : {}),
      grounded: raw.grounded === true,
      visible: raw.visible === false ? false : true,
    }
    items.push(item)
  })
  return {
    doc: { version: 1, camera, name: typeof source.name === 'string' && source.name.trim() ? source.name.trim().slice(0, 80) : '工作台场景', items },
    warnings,
  }
}

export function emptySceneDoc(name = '工作台场景'): SceneDoc {
  return { version: 1, name, items: [] }
}

export function sceneAssetUrl(workspaceId: string, src: string) {
  return `/api/scene/asset?workspace=${encodeURIComponent(workspaceId)}&path=${encodeURIComponent(src)}`
}
