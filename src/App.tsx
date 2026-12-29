import ShotStudio from './ShotStudio'
import {Production} from './Production'
import {useProduction} from './useProduction'
import {ListChecks} from 'lucide-react'
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import {
  Box,
  Bot,
  CircleAlert,
  Film,
  Layers3,
  Loader2,
  MessageSquare,
  Plus,
  MonitorPlay,
  PanelRightClose,
  PanelRightOpen,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Trash2,
  UserRound,
  WandSparkles,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import './App.css'
import AssetLibrary from './AssetLibrary'
import DeviceStudio from './DeviceStudio'
import FilmStage from './FilmStage'
import { useOpenCodeChat } from './useOpenCodeChat'
import PlanChat from './PlanChat'
import type { SceneReceipt } from './lib/agentTypes'
import type { PlanLoadResult } from './lib/planClient'
import { assetById, formatRange, keyMarkOutputFrame, planTotalFrames, questionById, shotAtFrame } from './lib/planTypes'
import type { Plan, PlanAction } from './lib/planTypes'
import { applyScenePatch, createInitialSceneState, objectIds, restoreSceneState, validateScenePatch } from './lib/sceneTypes'
import type { ObjectId, ScenePatch, SceneState } from './lib/sceneTypes'

import WorkerChat from './WorkerChat'
import ConversationTree from './ConversationTree'
import './Conversation.css'
import { postScene, useSceneSnapshot } from './useSceneSnapshot'

const desktop = import.meta.env.VITE_DESKTOP === '1'
const SceneCanvas = lazy(() => import('./SceneCanvas'))
const SceneDocCanvas = lazy(() => import('./SceneDocCanvas'))
const ChatScenePanel = lazy(() => import('./ChatScenePanel'))

type WorkspaceId = 'chat' | 'scene' | 'characters' | 'devices' | 'assets' | 'film' | 'refine'
type DockTab = 'inspector' | 'director'
type EngineMode = 'preview' | 'playcanvas' | 'demo'

// 会话优先（Codex / WorkBuddy 式）：左边是会话列表与人物，制作板块放在下方。
const workspaceMeta: Record<WorkspaceId, { label: string; status: string; icon: LucideIcon }> = {
  chat: { label: '会话', status: '对话', icon: MessageSquare },
  characters: { label: '人物', status: '人物工作室', icon: UserRound },
  devices: { label: '设备', status: '三维设备生成', icon: Bot },
  scene: { label: '场景', status: '场景编辑', icon: Layers3 },
  assets: { label: '资产库', status: '三维模型资产', icon: Box },
  refine: { label: '人物与场景精修', status: '精修项目', icon: WandSparkles },
  film: { label: '项目成片', status: '项目成片', icon: MonitorPlay },
}

const objectLabels: Record<ObjectId, string> = {
  'machine.primary': '主机床',
  'worker.main': '主角 · 工人',
  'helmet.main': '安全帽',
  'worker.colleague': '同事 · 01',
}

const objectNotes: Record<ObjectId, string> = {
  'machine.primary': '静态设备',
  'worker.main': '骨骼角色',
  'helmet.main': '附属道具',
  'worker.colleague': '骨骼角色',
}

type TrackClip = { id: string; start: number; end: number; label: string; blocked: boolean; entityId?: string; title: string }
type TrackMark = { id: string; frame: number; label: string }
type TrackRow = { key: string; label: string; note: string; entityId?: string; clips: TrackClip[]; marks: TrackMark[] }

function isSceneEntity(id?: string): id is ObjectId {
  return !!id && (objectIds as readonly string[]).includes(id)
}

/** 时间线轨道完全由通过校验且已人工审核的方案生成，不保留任何示意数据。 */
function buildTrackRows(plan: Plan): TrackRow[] {
  const rows: TrackRow[] = [
    {
      key: 'shots',
      label: '镜头',
      note: `${plan.shots.length} 镜`,
      clips: plan.shots.map((shot) => ({
        id: shot.id,
        start: shot.outputRange.start,
        end: shot.outputRange.endExclusive,
        label: shot.id,
        blocked: !!shot.blockedBy?.length,
        title: `${shot.id} · ${shot.description}`,
      })),
      marks: [],
    },
  ]

  const byAsset = new Map<string, PlanAction[]>()
  for (const action of plan.actions) {
    if (!action.outputRange) continue
    const list = byAsset.get(action.assetId) ?? []
    list.push(action)
    byAsset.set(action.assetId, list)
  }

  for (const [assetId, actions] of byAsset) {
    const asset = assetById(plan, assetId)
    const marks = actions.flatMap((action) =>
      (action.keyMarks ?? []).map((mark, index) => {
        const frame = keyMarkOutputFrame(action, mark.sourceFrame)
        return frame === null ? null : { id: `${action.id}-${index}`, frame, label: `${action.label} · ${mark.label}` }
      }),
    )
    rows.push({
      key: assetId,
      label: asset?.name ?? assetId,
      note: asset?.sceneEntityId ?? '未映射实体',
      entityId: asset?.sceneEntityId,
      clips: actions.map((action) => ({
        id: action.id,
        start: action.outputRange!.start,
        end: action.outputRange!.endExclusive,
        label: action.label,
        blocked: !!action.blockedBy?.length,
        entityId: asset?.sceneEntityId,
        title: `${action.id} · ${action.label}${action.description ? ` · ${action.description}` : ''}`,
      })),
      marks: marks.filter((mark): mark is TrackMark => mark !== null),
    })
  }

  const checks = plan.acceptanceChecks.filter((check) => typeof check.outputFrame === 'number')
  if (checks.length) {
    rows.push({
      key: 'checks',
      label: '验收点',
      note: `${checks.length} 处`,
      clips: [],
      marks: checks.map((check) => ({ id: check.id, frame: check.outputFrame!, label: `${check.id} · ${check.what}` })),
    })
  }

  return rows
}

type AiChannel = 'scene' | 'blender' | 'sculta' | 'agent'

const directorExamples = [
  '把主角向右移动 1 米',
  '让机床靠近主角一点',
  '把安全帽升高 20 厘米',
  '同事站到机床旁边',
]

const channelExamples: Record<AiChannel, string[]> = {
  scene: directorExamples,
  blender: ['给安全帽模型加一个下颏带并倒角', '把防滑踏板的孔距改成 10 厘米', '把选中模型的面数减一半', '给机床外壳加一个检修口'],
  sculta: ['生成一个 0.6×0.4×0.05 米四角带孔的防滑踏板', '造一个 1.2 米高带护栏的登高梯台', '生成一个带把手和观察窗的安全门板'],
  agent: ['检查总指挥派给你的场景任务', '检查场景中的设备间距和人物位置', '把选中的物件向右移动一米'],
}

const channelPlaceholder: Record<AiChannel, string> = {
  scene: '跟 AI 说要改哪里，例如：让机床靠近主角',
  blender: '用中文描述 Blender 里的精修需求，例如：给安全帽加下颏带',
  sculta: '描述要生成的设备（写清尺寸），例如：0.6×0.4×0.05 米防滑踏板',
  agent: '向场景智能体描述摆位、尺寸或选中物件的修改需求…',
}

const notConnectedYet = [
  'FBX / GLB / VRM 资产导入',
  '动作关键帧与轨迹编辑',
  '机位与灯光锁定',
  'UE 渲染与导出',
]

const projectStorageKey = 'starlight:workshop_cctv:project'

type PatchRecord = { id: string; summary: string; appliedVersion: string }

type StoredProject = { sceneState: SceneState; characterStaged: boolean; records: PatchRecord[] }

function loadProject(): StoredProject {
  const initial = createInitialSceneState()
  try {
    const raw = window.localStorage.getItem(projectStorageKey)
    if (!raw) return { sceneState: initial, characterStaged: false, records: [] }
    const saved = JSON.parse(raw) as { sceneState?: unknown; characterStaged?: unknown; records?: unknown }
    const records = Array.isArray(saved.records)
      ? saved.records
          .filter((item): item is PatchRecord => !!item && typeof item === 'object' && typeof (item as PatchRecord).id === 'string' && typeof (item as PatchRecord).summary === 'string' && typeof (item as PatchRecord).appliedVersion === 'string')
          .slice(0, 20)
      : []
    return { sceneState: restoreSceneState(saved.sceneState), characterStaged: saved.characterStaged === true, records }
  } catch {
    return { sceneState: initial, characterStaged: false, records: [] }
  }
}

function persistProject(sceneState: SceneState, characterStaged: boolean, records: PatchRecord[]) {
  try {
    window.localStorage.setItem(projectStorageKey, JSON.stringify({ sceneState, characterStaged, records }))
    return true
  } catch {
    return false
  }
}


function readWorkspaceHash(): WorkspaceId {
  const id = decodeURIComponent(window.location.hash.replace(/^#\/?/, '')) as WorkspaceId
  if (id === ('plan' as WorkspaceId)) return 'chat'
  return ((desktop && id === 'refine') || id === 'characters' || id === 'devices' || id === 'assets' || id === 'film' || id === 'chat' || id === 'scene') ? id : 'chat'
}

/** 变换输入框：输入过程中只改草稿，失焦或回车才提交，避免每敲一个字符就发一条补丁。 */
function TransformInput({ value, onCommit, step = 0.1 }: { value: number; onCommit: (value: number) => void; step?: number }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const parsed = Number(draft)
    if (Number.isFinite(parsed) && parsed !== value) onCommit(parsed)
    setDraft(null)
  }
  return (
    <input
      type="number"
      step={step}
      value={draft ?? String(value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
        if (event.key === 'Escape') {
          setDraft(null)
        }
      }}
    />
  )
}

// 方案草稿、审核结果和对话都存本机，刷新后接着做，不用重新生成。
const planStorageKey = 'starlight:workshop_cctv:plan'
type StoredPlan = { planResult: PlanLoadResult | null; approvedPlan: Plan | null; approvedRevision: number | null }

function loadStoredPlan(): StoredPlan {
  const empty: StoredPlan = { planResult: null, approvedPlan: null, approvedRevision: null }
  try {
    const raw = window.localStorage.getItem(planStorageKey)
    if (!raw) return empty
    const saved = JSON.parse(raw) as Partial<StoredPlan>
    const result = saved.planResult ?? null
    return {
      // 只恢复结构完整的草稿，避免旧数据把面板搞崩。
      planResult: result && (result.status === 'ready' || result.status === 'invalid') && result.source ? result : null,
      approvedPlan: saved.approvedPlan ?? null,
      approvedRevision: typeof saved.approvedRevision === 'number' ? saved.approvedRevision : null,
    }
  } catch {
    return empty
  }
}

function persistStoredPlan(value: StoredPlan) {
  try {
    window.localStorage.setItem(planStorageKey, JSON.stringify(value))
  } catch {
    // 浏览器不让写就算了，状态仍在内存里，不影响当前会话。
  }
}

function loadStoredFrame(fallback: number): number {
  try {
    const raw = window.localStorage.getItem(projectStorageKey)
    if (!raw) return fallback
    const saved = JSON.parse(raw) as { sceneState?: { frame?: unknown } }
    const frame = saved.sceneState?.frame
    return typeof frame === 'number' && Number.isInteger(frame) && frame >= 0 ? frame : fallback
  } catch {
    return fallback
  }
}

// 内嵌服务探活：定期检查本地服务是否可达。
// 不可达时返回 online=false（界面显示自动重连层）；恢复时 retryKey+1 触发 iframe 重新加载。
function useServiceProbe(url: string, intervalMs = 4000) {
  const [online, setOnline] = useState(true)
  const [retryKey, setRetryKey] = useState(0)
  const wasOfflineRef = useRef(false)
  useEffect(() => {
    let cancelled = false
    const probe = async () => {
      try {
        await fetch(url, { mode: 'no-cors', cache: 'no-store' })
        if (cancelled) return
        setOnline(true)
        if (wasOfflineRef.current) {
          wasOfflineRef.current = false
          setRetryKey((key) => key + 1)
        }
      } catch {
        if (!cancelled) {
          wasOfflineRef.current = true
          setOnline(false)
        }
      }
    }
    void probe()
    const timer = setInterval(() => void probe(), intervalMs)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [url, intervalMs])
  return { online, retryKey }
}

function App() {
  const [shotOpen,setShotOpen]=useState(false)
  const [project] = useState<StoredProject>(loadProject)
  const [storedPlan] = useState<StoredPlan>(loadStoredPlan)

  // 首页就是方案对话：先设计方案，审核通过后才进角色/场景。
  // URL hash 可以直接定位板块（#characters / #scene ...），刷新后仍停在原处。
  const [workspace, setWorkspace] = useState<WorkspaceId>(readWorkspaceHash)

  // 前进/后退要把地址栏与板块一起切，所以用 pushState；hashchange 覆盖手动改地址栏的情况。
  const openWorkspace = (id: WorkspaceId) => {
    setDrawer(false)
    production.show(false);production.confirm(false)
    setGateNotice('')
    if (id === 'devices') setDevicesVisited(true)
    if (id === 'scene') setEngineMode('preview')
    setWorkspace(id)
    const hash = `#${id}`
    if (window.location.hash !== hash) window.history.pushState({ workspace: id }, '', hash)
  }

  useEffect(() => {
    const sync = () => setWorkspace(readWorkspaceHash())
    window.addEventListener('popstate', sync)
    window.addEventListener('hashchange', sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener('hashchange', sync)
    }
  }, [])
  const [selectedId, setSelectedId] = useState<ObjectId>('worker.main')
  const [engineMode, setEngineMode] = useState<EngineMode>('preview')
  const [selection, setSelection] = useState<{ workspace: string; id: string | null }>({ workspace: '', id: null })
  const [sceneOpen, setSceneOpen] = useState(true)
  const chat = useOpenCodeChat(selection, false)
  const liveScene = useSceneSnapshot(chat.loading ? '' : chat.currentWorkspace, chat.fileRevision)
  const production=useProduction(chat.currentWorkspace,chat.activeId,chat.messages,liveScene.snapshot,chat.loading||chat.sending||!!liveScene.error)
  const department=workspace==='characters'?'人物':workspace==='devices'?'设备':workspace==='scene'?'场景':undefined
  const goProduction=(id:'scene'|'assets'|'devices'|'characters')=>{
    production.show(false);production.confirm(false);openWorkspace(id)
    if(id==='devices'||id==='characters')setDrawer(true)
  }
  const allSceneItems = liveScene.snapshot?.scene.items ?? []
  const sceneDocItems = allSceneItems.filter(item => item.visible)
  const selectedItem = selection.workspace === chat.currentWorkspace ? allSceneItems.find(item => item.id === selection.id) : undefined
  const docSelected = selectedItem?.id ?? null
  const setDocSelected = (id: string | null) => setSelection({ workspace: chat.currentWorkspace, id })
  const hasSceneDoc = engineMode === 'preview'
  const [devicesVisited, setDevicesVisited] = useState(workspace === 'devices')
  const [sceneSaving, setSceneSaving] = useState(false)
  const [resetToken, setResetToken] = useState(0)
  const [dockTab, setDockTab] = useState<DockTab>('director')
  const [dockOpen, setDockOpen] = useState(true)
  const [aiChannel, setAiChannel] = useState<AiChannel>('agent')
  const [blenderReady, setBlenderReady] = useState<boolean | null>(null)
  const [scultaReady, setScultaReady] = useState<boolean | null>(null)
  const [drawer, setDrawer] = useState(false)
  const [assetFocus, setAssetFocus] = useState('')
  const [timelineOpen, setTimelineOpen] = useState(false)
  const [currentFrame, setCurrentFrame] = useState(() => loadStoredFrame(project.sceneState.frame))
  const [playing, setPlaying] = useState(false)
  const [gatewayAvailable, setGatewayAvailable] = useState(false)
  const [gatewayChecking, setGatewayChecking] = useState(false)
  const [saved, setSaved] = useState(false)
  const [storageError, setStorageError] = useState<string | null>(null)
  const [characterStaged, setCharacterStaged] = useState(project.characterStaged)
  const [records, setRecords] = useState<PatchRecord[]>(project.records)
  const [characterPageLoaded, setCharacterPageLoaded] = useState(false)
  // 角色工作室是内嵌单页：后台把人物请求做完后（/api/requests/current 由有变无）自动刷新 iframe，让画面跳到新步骤；
  // 另外给一个手动「刷新」按钮（只重载页面，不会丢数据）。
  const [frameReload, setFrameReload] = useState(0)
  const charJobRef = useRef(false)
  useEffect(() => {
    if (desktop || workspace !== 'characters') return
    let stop = false
    const poll = () => fetch('/api/requests/current', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then((d: any) => {
      if (stop) return
      const active = !!d
      if (charJobRef.current && !active) setFrameReload(n => n + 1)
      charJobRef.current = active
    }).catch(() => {})
    void poll()
    const timer = setInterval(poll, 5000)
    return () => { stop = true; clearInterval(timer) }
  }, [workspace])
  const [sceneState, setSceneState] = useState<SceneState>(project.sceneState)
  const sceneStateRef = useRef(project.sceneState)
  const playCanvasFrameRef = useRef<HTMLIFrameElement>(null)

  // 通道探活：切到 Blender/设备建模时检查对应服务是否在线
  useEffect(() => {
    if (aiChannel === 'blender') {
      void fetch('/api/blender/health')
        .then((response) => response.json())
        .then((data: { ready: boolean }) => setBlenderReady(data.ready))
        .catch(() => setBlenderReady(false))
    }
    if (aiChannel === 'sculta') {
      void fetch('/api/sculta/health')
        .then((response) => response.json())
        .then((data: { ready: boolean }) => setScultaReady(data.ready))
        .catch(() => setScultaReady(false))
    }
  }, [aiChannel])
  const patchApplyingRef = useRef(false)
  const [patchApplying, setPatchApplying] = useState(false)
  const [patchError, setPatchError] = useState<string | null>(null)
  const [manifestInfo, setManifestInfo] = useState({ frames: 375, fps: 25, assets: 13 })
  const [gateNotice, setGateNotice] = useState('')

  // 方案分三层：对话产出的草稿 → 人工审核通过 → 送进场景。
  const [planResult] = useState<PlanLoadResult | null>(storedPlan.planResult)
  const [approvedRevision, setApprovedRevision] = useState<number | null>(storedPlan.approvedRevision)
  const [approvedPlan, setApprovedPlan] = useState<Plan | null>(storedPlan.approvedPlan)

  // 方案草稿/审核状态一变就落盘，刷新后能接着改。
  useEffect(() => {
    persistStoredPlan({ planResult, approvedPlan, approvedRevision })
  }, [planResult, approvedPlan, approvedRevision])

  // 校验不过时也要拿到草稿，用户才能在方案面板里改回来；能不能审核由 planResult.status 决定。
  const draftPlan = planResult && planResult.status !== 'unavailable' ? planResult.plan : null
  const planErrors = planResult?.status === 'invalid' ? planResult.errors : []
  // 场景只用已审核的方案。草稿怎么改都不会影响时间线。
  const plan = approvedPlan
  const totalFrames = plan ? planTotalFrames(plan) : manifestInfo.frames
  const fps = plan ? plan.target.fps : manifestInfo.fps
  const trackRows = useMemo(() => (plan ? buildTrackRows(plan) : []), [plan])
  const currentShot = plan ? shotAtFrame(plan, currentFrame) : undefined
  const currentActions = useMemo(
    () => (plan ? plan.actions.filter((action) => action.outputRange && currentFrame >= action.outputRange.start && currentFrame < action.outputRange.endExclusive) : []),
    [plan, currentFrame],
  )

  useEffect(() => {
    if (!playing) return
    const interval = window.setInterval(() => setCurrentFrame((frame) => (frame >= totalFrames - 1 ? 0 : frame + 1)), 1000 / fps)
    return () => window.clearInterval(interval)
  }, [fps, totalFrames, playing])

  useEffect(() => {
    fetch('/data/scene-manifest.json')
      .then((response) => response.json() as Promise<{ frames?: number; fps?: number; static?: unknown; skeletal?: unknown; moving?: unknown }>)
      .then((manifest) => {
        const size = (value: unknown) => (Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.keys(value).length : 0)
        setManifestInfo({
          frames: manifest.frames ?? 375,
          fps: manifest.fps ?? 25,
          assets: size(manifest.static) + size(manifest.skeletal) + size(manifest.moving),
        })
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    fetch('/api/agent/health').then(response => response.json()).then(data => setGatewayAvailable(data.ok)).catch(() => setGatewayAvailable(false))
  }, [])

  const flashSaved = (persisted: boolean, failureText: string) => {
    setSaved(persisted)
    setStorageError(persisted ? null : failureText)
    window.setTimeout(() => setSaved(false), 1600)
  }

  const connectGateway = async () => {
    setGatewayChecking(true)
    try {
      const response = await fetch('/api/agent/health')
      setGatewayAvailable((await response.json()).ok)
    } catch {
      setGatewayAvailable(false)
    } finally {
      setGatewayChecking(false)
    }
  }

  const saveProject = () => flashSaved(persistProject(sceneState, characterStaged, records), '本机保存失败，请检查浏览器存储权限。')

  /** 定位帧时把帧号也存进本机，刷新后回到同一帧；播放过程中的逐帧跳动不写盘。 */
  const seekFrame = (frame: number) => {
    const clamped = Math.max(0, Math.min(frame, totalFrames - 1))
    setCurrentFrame(clamped)
    const next = { ...sceneStateRef.current, frame: clamped }
    sceneStateRef.current = next
    setSceneState(next)
    persistProject(next, characterStaged, records)
  }
  /** 暂停播放时把当前帧落盘，避免刷新后跳回旧帧。 */
  const togglePlaying = () => {
    if (playing) seekFrame(currentFrame)
    setPlaying((value) => !value)
  }

  const resetProject = () => {
    if (!window.confirm('重置会清除本机保存的补丁、坐标和角色标记，确定继续？')) return
    const fresh = createInitialSceneState()
    sceneStateRef.current = fresh
    setSceneState(fresh)
    setCharacterStaged(false)
    setRecords([])
    setCurrentFrame(fresh.frame)
    setPatchError(null)
    try {
      window.localStorage.removeItem(projectStorageKey)
      setStorageError(null)
    } catch {
      setStorageError('浏览器不允许清除本机存储。')
    }
  }

  /** 成品 VRM 会自动进资产库，所以这个按钮做真事：记住角色已完成，并带制作者去资产库看模型。 */
  const viewCharacterAssets = () => {
    setCharacterStaged(true)
    setSelectedId('worker.main')
    openWorkspace('assets')
    flashSaved(persistProject(sceneState, true, records), '本机保存失败，角色完成标记没有持久化。')
  }

  const approvePlan = () => {
    if (!draftPlan || planResult?.status !== 'ready' || planErrors.length > 0) return
    setApprovedPlan(draftPlan)
    setApprovedRevision(draftPlan.revision)
    setCurrentFrame(0)
    setTimelineOpen(true)
    openWorkspace('scene')
  }

  /** 检查器里手动改坐标：走补丁管线，PlayCanvas 模式下实体同步移动并留记录。 */
  const editPosition = (id: (typeof objectIds)[number], index: number, value: number) => {
    const latest = sceneStateRef.current
    const node = latest.nodes[id]
    if (!node) return
    const next = [...node.position] as [number, number, number]
    next[index] = value
    applyPatch({
      id: `manual-${Date.now()}`,
      baseVersion: latest.version,
      source: 'local',
      summary: `手动调整 ${objectLabels[id]} 位置为 (${next.map((item) => item.toFixed(2)).join(', ')})`,
      operations: [{ op: 'transform.set', target: id, instruction: '检查器手动输入坐标', value: next }],
    })
  }

  /** 旋转与缩放：桥接尚未支持，直接写本机状态（程序化预览即时生效），版本照常递增。 */
  const editNodeTransform = (id: (typeof objectIds)[number], field: 'rotation' | 'scale', index: number, value: number) => {
    const latest = sceneStateRef.current
    const node = latest.nodes[id]
    if (!node) return
    const vector = [...node[field]] as [number, number, number]
    vector[index] = value
    const versionNumber = Number(latest.version.replace(/^v/, ''))
    const next = {
      ...latest,
      version: `v${Number.isInteger(versionNumber) ? versionNumber + 1 : 1}`,
      nodes: { ...latest.nodes, [id]: { ...node, [field]: vector } },
    }
    sceneStateRef.current = next
    setSceneState(next)
    persistProject(next, characterStaged, records)
    flashSaved(true, '本机保存失败，请检查浏览器存储权限。')
  }

  const playCanvasUrl = import.meta.env.VITE_PLAYCANVAS_EDITOR_URL ?? 'http://127.0.0.1:3487/index.html'
  const charakuruUrl = import.meta.env.VITE_CHARAKURU_URL ?? '/app/'
  const charakuruProbe = useServiceProbe(charakuruUrl)
  const playCanvasProbe = useServiceProbe(playCanvasUrl)

  const applyPatch = (patch: ScenePatch, done?: (result: SceneReceipt) => void) => {
    const fail = (message: string) => {
      setPatchError(message)
      done?.({ ok: false, message })
    }
    if (patchApplyingRef.current) {
      fail('另一条补丁正在等待 PlayCanvas 回执，请稍后再应用。')
      return
    }

    const validationError = validateScenePatch(sceneStateRef.current, patch)
    if (validationError) {
      fail(validationError)
      return
    }

    const commitPatch = (destination: string, localOnly = false) => {
      const latest = sceneStateRef.current
      const latestError = validateScenePatch(latest, patch)
      if (latestError) {
        patchApplyingRef.current = false
        setPatchApplying(false)
        fail(latestError)
        return
      }
      const next = applyScenePatch(latest, patch)
      sceneStateRef.current = next
      const nextRecords = [{ id: patch.id, summary: patch.summary, appliedVersion: next.version }, ...records.filter((record) => record.id !== patch.id)].slice(0, 20)
      const persisted = persistProject(next, characterStaged, nextRecords)
      setSceneState(next)
      setRecords(nextRecords)
      flashSaved(persisted, '本机状态已修改，但保存失败。')
      done?.({ ok: true, version: next.version, localOnly, message: destination + ' · ' + next.version + (persisted ? '' : '，本机存储失败') })
      patchApplyingRef.current = false
      setPatchApplying(false)
      setPatchError(null)
    }

    const transformTargets = [
      ...new Set(
        patch.operations
          .filter((operation) => operation.op === 'transform.delta' || operation.op === 'transform.set')
          .map((operation) => operation.target),
      ),
    ]
    // 手动输入和 AI 补丁都允许「实体缺失/编辑器未就绪」时先落到本机状态，不让用户的操作白打。
    const localFallbackOk = patch.id.startsWith('manual-') || patch.source === 'gateway' || patch.source === 'local'

    if (engineMode !== 'playcanvas' || transformTargets.length === 0) {
      commitPatch('已应用到本机预览')
      return
    }

    const frame = playCanvasFrameRef.current
    if (!frame?.contentWindow) {
      // 方案页等没有挂载 PlayCanvas 编辑器的视图：补丁先记入本机场景状态，到场景页再核对实体。
      if (localFallbackOk) {
        commitPatch('已记入本机场景状态', true)
        return
      }
      fail('PlayCanvas 编辑器尚未加载，补丁没有应用。')
      return
    }

    const targetOrigin = new URL(playCanvasUrl, window.location.href).origin
    let timeoutId = 0
    const cleanup = () => {
      window.clearTimeout(timeoutId)
      window.removeEventListener('message', onMessage)
    }
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.source !== frame.contentWindow || event.origin !== targetOrigin) return
      const data = event.data as { type?: string; id?: string; appliedTargets?: string[]; missingTargets?: string[]; unsupportedOperations?: string[] }
      if (data.type !== 'starlight:scene-patch-applied' || data.id !== patch.id) return
      cleanup()
      const appliedTargets = new Set(data.appliedTargets ?? [])
      const missingTargets = data.missingTargets?.length ? data.missingTargets : transformTargets.filter((target) => !appliedTargets.has(target))
      if (missingTargets.length) {
        patchApplyingRef.current = false
        setPatchApplying(false)
        // 手动输入的坐标不允许白打：实体缺失时先记入本机状态，导入资产后自然对上。
        if (localFallbackOk) {
          commitPatch('PlayCanvas 缺少实体，仅记录本机位置', true)
          setGateNotice(`PlayCanvas 场景里还没有实体 ${missingTargets.join('、')}，坐标已记入本机状态。`)
          return
        }
        fail(`PlayCanvas 场景里没有实体 ${missingTargets.join('、')}，补丁未应用。`)
        return
      }
      if (data.unsupportedOperations?.length) {
        patchApplyingRef.current = false
        setPatchApplying(false)
        fail(`PlayCanvas 尚未实现操作 ${data.unsupportedOperations.join('、')}，补丁未应用。`)
        return
      }
      commitPatch('PlayCanvas 已确认应用')
    }

    patchApplyingRef.current = true
    setPatchApplying(true)
    setPatchError(null)
    window.addEventListener('message', onMessage)
    timeoutId = window.setTimeout(() => {
      cleanup()
      patchApplyingRef.current = false
      setPatchApplying(false)
      // 编辑器没加载时手动输入也别丢值：先记本机，等编辑器起来再同步。
      if (localFallbackOk) {
        commitPatch('PlayCanvas 回执超时，仅确认本机坐标', true)
        setGateNotice('等待 PlayCanvas 回执超时，只确认了本机坐标。')
        return
      }
      fail('等待 PlayCanvas 回执超时，补丁未应用。')
    }, 1800)
    frame.contentWindow.postMessage({ type: 'starlight:scene-patch', patch }, targetOrigin)
  }

  const selectedNode = sceneState.nodes[selectedId]
  const [seenResult, setSeenResult] = useState(chat.sceneResult)
  if (seenResult !== chat.sceneResult) {
    setSeenResult(chat.sceneResult)
    if (chat.sceneResult?.session === chat.activeId) {
      setSceneOpen(true)
      setEngineMode('preview')
    }
  }
  const startDirector=()=>{showScene();setShotOpen(true)}
  const showScene = () => { setEngineMode('preview'); openWorkspace('scene'); void liveScene.refresh() }
  const place = async (asset: string) => {
    try {
      await postScene(chat.currentWorkspace, 'place', { asset })
      showScene()
    } catch (problem) { setGateNotice((problem as Error).message) }
  }
  const editScene = async (key: string, value: number | boolean, axis?: number) => {
    if (!docSelected || !liveScene.snapshot || sceneSaving) return
    setSceneSaving(true)
    setGateNotice('')
    try {
      await postScene(chat.currentWorkspace, 'edit', { id: docSelected, key, axis, value, revision: liveScene.snapshot.revision })
    } catch (problem) { setGateNotice((problem as Error).message) }
    finally { await liveScene.refresh(); setSceneSaving(false) }
  }
  const approval = chat.live?.approval
  const pendingPatches = approval?.kind === 'scene' ? [{ patch: approval.patch }] : []
  const frameLabel =
    '00:' +
    String(Math.floor(currentFrame / fps)).padStart(2, '0') +
    '.' +
    String(Math.round(((currentFrame % fps) / fps) * 100)).padStart(2, '0')
  const totalLabel =
    '00:' +
    String(Math.floor(totalFrames / fps)).padStart(2, '0') +
    '.' +
    String(Math.round(((totalFrames % fps) / fps) * 100)).padStart(2, '0')

  const openDirector = () => {
    setAiChannel("agent");production.show(false)
    setDockOpen(true)
    setDockTab('director')
    window.setTimeout(() => document.querySelector<HTMLTextAreaElement>('.dock-director textarea')?.focus(), 0)
  }

  const planState =
    !draftPlan ? (planResult?.status === 'invalid' ? 'invalid' : 'empty') : planErrors.length > 0 ? 'invalid' : approvedRevision === draftPlan.revision && JSON.stringify(approvedPlan) === JSON.stringify(draftPlan) ? 'approved' : 'pending'

  const chatProps = {
    chat, plan: draftPlan, planSource: planResult?.source ?? '', onApprove: approvePlan,
    errors: planErrors, approved: planState === 'approved', approvedRevision,
    openScene: () => { showScene(); setAiChannel('agent'); openDirector() },
    openPlan: () => { openWorkspace('chat') },
    openAsset: (id: string) => { setAssetFocus(id); openWorkspace('assets') },
  }
  const role=workspace==='film'?'UE5 成片':workspaceMeta[workspace].label
  const taskLabel = workspace==='chat'?(approval ? '等待确认' : chat.sending ? '执行中' : '项目总指挥'):role+'智能体'
  const aspect=plan?.target.resolution? plan.target.resolution[0]/plan.target.resolution[1]:16/9
  const workerProps={...chatProps,role,project:chat.currentWorkspace,selection:role==='场景'?selection:{workspace:'',id:null}}
  const projects=[...chat.workspaces.filter(w=>w.available), ...chat.sessions.filter(s=>s.workspace.startsWith('direct:')).map(s=>({id:s.workspace,name:s.title}))]
  if(!projects.some(p=>p.id===chat.currentWorkspace))projects.push({id:chat.currentWorkspace,name:'直接对话'})
  const switchProject=(id:string)=>{
    if(chat.busy)return
    const thread=chat.sessions.find(s=>s.workspace===id)
    if(thread)chat.openSession(thread.id)
    else chat.startNewSession(id)
    setEngineMode('preview');setDrawer(false);production.show(false);production.confirm(false)
  }
  return (
    <div className="app" onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDrop={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}>
      <div className="grain-overlay"  aria-hidden="true" />
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="brand-mark" role="img" aria-label="星际思维 Logo">
            <img src="/starlight-mark-v3.png" alt="" />
          </span>
          <span className="sidebar-brand-text">
            <b>星际思维</b>
            <span>STARLIGHT THINKING</span>
          </span>
        </div>

        <button
          className="session-new"
          onClick={() => { if (workspace !== 'chat') openWorkspace('chat'); chat.startNewSession() }}
          disabled={chat.busy}
          title="新建直接对话"
        >
          <Plus size={15} />
          <span>新对话</span>
        </button>

        <nav className="sidebar-nav sidebar-functions" aria-label="功能导航">
          <button className={'nav-item ' + (workspace === 'characters' ? 'is-active' : '')} onClick={() => openWorkspace('characters')}>
            <UserRound size={16} />
            <span>人物</span>
          </button>
          {(['devices', 'scene', 'assets', 'film'] as WorkspaceId[]).map((id) => {
            const Icon = workspaceMeta[id].icon
            return (
              <button key={id} className={'nav-item ' + (workspace === id ? 'is-active' : '')} onClick={() => openWorkspace(id)}>
                <Icon size={16} />
                <span>{workspaceMeta[id].label}</span>
              </button>
            )
          })}
          {desktop && <button id="refinement-nav" className={'nav-item '+(workspace==='refine'?'is-active':'')} onClick={() => openWorkspace('refine')} title="人物与场景精修">
            <WandSparkles size={16} />
            <span>精修</span>
          </button>}
        </nav>

        <ConversationTree chat={chat} home={workspace === 'chat'} show={() => openWorkspace('chat')} />

        <div className="sidebar-foot">
          <span className="muted-note">{desktop ? '桌面版 1.9 β4 · 本机工程' : '网页版 · 本机工程'}</span>
        </div>
      </aside>

      <div className="main">
        <header className="pagebar">
          <div className="pagebar-crumb">
            {(() => {
              const Icon = workspaceMeta[workspace].icon
              return <Icon size={15} />
            })()}
            <span>{workspace === 'chat' ? chat.folder?.name || '直接对话' : workspaceMeta[workspace].label}</span>
            {workspace!=='chat'&&workspace!=='scene'&&workspace!=='refine'&&<select className="project-picker" aria-label="当前项目" disabled={chat.busy} value={chat.currentWorkspace} onChange={e=>switchProject(e.target.value)}>
              {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
            </select>}
            {workspace === 'chat' && <span className="thread-breadcrumb">{chat.sessions.find(s => s.id === chat.activeId)?.title || '新对话'}</span>}
          </div>
          <span className="spacer" />
          {workspace === 'refine' ? <button className="files-toggle" onClick={()=>openWorkspace('chat')}>回到对话</button> : workspace === 'chat' ? <span className="agent-label"><Sparkles size={14} />{taskLabel}</span> :
            <button className={'text-button agent-launch' + (approval ? ' waiting' : '')}
              onClick={() => {production.show(false);if(workspace==='scene')openDirector();else setDrawer(!drawer)}}>
              <Sparkles size={14} />{taskLabel}
            </button>}
          {(workspace==='film'||workspace==='scene')&&<button className="files-toggle" onClick={()=>openWorkspace('chat')}><MessageSquare size={15}/>回到对话</button>}
          {(workspace==='chat'||department)&&<button className={'files-toggle'+(production.open?' is-on':'')} aria-expanded={production.open} onClick={()=>{setDrawer(false);production.show(!production.open);production.confirm(false)}}><ListChecks size={15}/>{department?department+'任务':production.here?'协作中':'项目清单'} {production.rows.filter(r=>!department||department===r.kind).length||''}</button>}
          {workspace === 'chat' && <button className={'files-toggle' + (!production.open&&sceneOpen ? ' is-on' : '')} aria-expanded={!production.open&&sceneOpen} onClick={() => { setSceneOpen(production.open||!sceneOpen); production.show(false);production.confirm(false) }}>
            <Layers3 size={15} />{!production.open&&sceneOpen ? '收起场景' : '场景'}</button>}
          {workspace === 'scene' && (
            <>
              <span className="chip">{fps} FPS</span>
              <span className="chip">{plan?.target.resolution ? `${plan.target.resolution[0]} × ${plan.target.resolution[1]}` : '1280 × 720'}</span>
              {!hasSceneDoc && <span className="chip" title="本机场景状态版本">{sceneState.version}</span>}
              {hasSceneDoc && <span className="chip" title="scene.json 里的物件数量">场景物件 {sceneDocItems.length}</span>}
              <span
                className={'gateway ' + (gatewayAvailable ? 'is-online' : 'is-offline')}
                title="星尘智能体配置状态"
              >
                <span className="dot" />
                {gatewayAvailable ? '模型已配置' : '模型未配置'}
              </span>
              <button className="text-button" onClick={connectGateway} disabled={gatewayChecking} title="检查模型配置">
                {gatewayChecking ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                {gatewayChecking ? '检查中' : '检查配置'}
              </button>
              {hasSceneDoc ? <span className="chip">{sceneSaving ? '保存中…' : liveScene.error ? '同步异常' : liveScene.snapshot?.exists ? '自动保存' : '等待搭建'}</span> : <>
              <button className="text-button" onClick={saveProject}>
                <Save size={14} />
                保存
              </button>
              <button className="text-button is-quiet" onClick={resetProject} title="清除本机保存的补丁和坐标">
                <Trash2 size={14} />
                重置
              </button>
              </>}
            </>
          )}
        </header>

        {department&&production.open&&<Production key={department} focus={department} p={production} go={goProduction}/>}
        {drawer && workspace !== 'chat' && workspace !== 'scene' && (
          <aside className="agent-drawer">
            <header><Sparkles size={15} />{taskLabel} · {chat.folder?.name||"直接对话"}
              <span className="spacer" /><button className="icon-button" onClick={() => setDrawer(false)} aria-label="关闭智能体"><X size={16} /></button>
            </header>
            <WorkerChat key={role+chat.currentWorkspace} {...workerProps} />
          </aside>
        )}
        {gateNotice && (
          <div className="gate-notice" role="status">
            <CircleAlert size={14} />
            <span>{gateNotice}</span>
            <button className="icon-button" onClick={() => setGateNotice('')} title="关闭提示" aria-label="关闭提示">
              <X size={13} />
            </button>
          </div>
        )}

        {(devicesVisited || workspace === 'devices') && <div className="device-container" hidden={workspace !== 'devices'}>
          <DeviceStudio workspace={chat.currentWorkspace} onScene={showScene} onOpenAssets={() => openWorkspace('assets')} />
        </div>}
        {workspace === 'chat' ? (
          <div className="chat-page">
            <div className="chat-page-body">
              <PlanChat key={JSON.stringify([chat.currentWorkspace,chat.activeId])} {...chatProps} hideHistory filmTools={{locked:!!production.active,shots:startDirector}}/>
              {production.open&&<Production key={chat.activeId||chat.currentWorkspace} p={production} go={goProduction}/>}
              {!production.open&&sceneOpen && (
                <Suspense fallback={<aside className="workspace-panel scene-panel"><div className="scene-panel-empty"><b>正在加载场景…</b></div></aside>}>
                  <ChatScenePanel aspect={aspect} live={liveScene} selected={docSelected} onSelect={setDocSelected} onOpenScene={showScene} />
                </Suspense>
              )}

            </div>
          </div>
        ) : workspace === 'refine' ? (
          <section id="refinement-slot" aria-label="精修编辑区" style={{display:'grid',placeItems:'center',minHeight:0}}>正在载入精修…</section>
        ) : workspace === 'characters' && desktop ? (
          <section className="character"><div className="character-foot">
            <span>使用本地 GLB 人物，或在精修中从视频提取动作。</span>
            <button className="solid-button" onClick={()=>openWorkspace('refine')}>打开人物精修</button>
            <button className="text-button" onClick={viewCharacterAssets}>查看人物资产</button>
          </div></section>
        ) : workspace === 'characters' ? (
          <section className="character">
            <div className="character-frame-wrap">
              <iframe key={`${charakuruProbe.retryKey}-${frameReload}`} className="character-frame" src={charakuruUrl==='/app/'?'/app/?workspace='+encodeURIComponent(chat.currentWorkspace):charakuruUrl} title="角色工作室" onLoad={() => setCharacterPageLoaded(true)} onError={() => setCharacterPageLoaded(false)} />
              {!charakuruProbe.online && (
                <div className="iframe-reconnect" role="status">
                  <span className="reconnect-spinner" />
                  <div className="reconnect-text">
                    <strong>角色工作室连接中，正在自动重连…</strong>
                    <span>角色工作室已内嵌在工作台服务里（同源 /app/），工作台服务恢复后此页面自动接回。</span>
                  </div>
                </div>
              )}
            </div>
            <div className="character-foot">
              <span className={'source-state ' + (characterPageLoaded ? 'is-online' : '')}>
                <span className="dot" />
                {characterPageLoaded ? '角色工作室已加载（内嵌）' : '等待角色工作室页面'}
              </span>
              <span className="muted-note">成品 VRM 已自动同步进资产库「人物模型」，可直接预览；导入 PlayCanvas 场景仍需手动处理。</span>
              <span className="spacer" />
              <button className="text-button is-quiet" onClick={() => setFrameReload(n => n + 1)} title="重新加载角色工作室页面（只刷新页面，数据不丢）">
                <RotateCcw size={14} />
                刷新
              </button>
              <button className="solid-button" onClick={viewCharacterAssets}>
                <Layers3 size={14} />
                去资产库看人物模型
              </button>
            </div>
          </section>
        ) : workspace === 'devices' ? null : workspace === 'assets' ? (
          <AssetLibrary onPlace={asset => void place(asset)} key={assetFocus} focus={assetFocus} />
        ) : workspace === 'film' ? (
          <FilmStage key={chat.currentWorkspace} workspace={chat.currentWorkspace}/>
        ) : (
          <div className="scene">
            {shotOpen&&liveScene.snapshot&&<ShotStudio onPlan={()=>{openWorkspace('chat');production.show(true)}} production={production} thread={chat.sessions.find(s=>s.id===chat.activeId)?.title||""} key={chat.currentWorkspace} snap={liveScene.snapshot} videos={production.videos} current={production.video} selected={docSelected} close={()=>setShotOpen(false)} refresh={liveScene.refresh}/>}
            <div className={'stage ' + (dockOpen ? '' : 'is-dock-closed')}>
              <section className="viewport">
                <div className="viewport-head">
                  <select aria-label="项目场景" className="project-picker" disabled={chat.busy} value={chat.currentWorkspace} onChange={e=>switchProject(e.target.value)}>
                    {projects.map(p=><option key={p.id} value={p.id}>{p.name} · 项目场景</option>)}
                  </select>
                  <select className="project-picker tools" aria-label="场景工具" value={engineMode} onChange={e=>setEngineMode(e.target.value as EngineMode)}>
                    <option value="preview">工作台场景</option><option value="demo">示例车间</option><option value="playcanvas">PlayCanvas 编辑器</option>
                  </select>
                  <button disabled={!liveScene.snapshot} onClick={()=>setShotOpen(true)} className="solid-button"><Sparkles size={15}/>自动制作与精修</button>
                  <span className="viewport-object">
                    <span className="obj-tag">OBJ</span>
                    {hasSceneDoc ? (selectedItem?.name || docSelected || '未选中物件') : objectLabels[selectedId]}
                    <code>{hasSceneDoc ? (docSelected ?? liveScene.snapshot?.workspace?.name ?? 'scene.json') : selectedId}</code>
                  </span>
                  <span className="spacer" />
                  {engineMode === 'preview' && (
                    <button className="text-button" onClick={() => {sessionStorage.removeItem("view:"+chat.currentWorkspace);setResetToken((token) => token + 1)}}>
                      <RotateCcw size={14} />
                      重置视角
                    </button>
                  )}
                  <button className="icon-button" onClick={() => setDockOpen((open) => !open)} title={dockOpen ? '收起右侧面板' : '展开右侧面板'} aria-expanded={dockOpen}>
                    {dockOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
                  </button>
                </div>

                <div className="viewport-body">
                  {shotOpen ? null : engineMode === 'playcanvas' ? (
                    <iframe key={playCanvasProbe.retryKey} ref={playCanvasFrameRef} className="playcanvas-frame" src={`${playCanvasUrl}${playCanvasUrl.includes('?') ? '&' : '?'}ui=focus`} title="PlayCanvas 开源编辑器" />
                  ) : hasSceneDoc && liveScene.snapshot ? (
                    <Suspense fallback={<div className="canvas-loading">正在加载工作台场景…</div>}>
                      <SceneDocCanvas
                        key={chat.currentWorkspace + ':' + resetToken}
                        aspect={aspect}
                        models={liveScene.snapshot.models}
                        scene={liveScene.snapshot.scene}
                        workspaceId={liveScene.snapshot.workspace?.id}
                        selectedId={docSelected}
                        onSelect={setDocSelected}
                      />
                    </Suspense>
                  ) : hasSceneDoc ? (
                    <div className="canvas-loading">{liveScene.error || '正在同步当前工作区…'}</div>
                  ) : (
                    <Suspense fallback={<div className="canvas-loading">正在加载三维预览…</div>}>
                      <SceneCanvas selectedId={selectedId} sceneState={sceneState} resetToken={resetToken} />
                    </Suspense>
                  )}
                  {engineMode === 'playcanvas' && !playCanvasProbe.online && (
                    <div className="iframe-reconnect" role="status">
                      <span className="reconnect-spinner" />
                      <div className="reconnect-text">
                        <strong>场景服务连接中，正在自动重连…</strong>
                        <span>PlayCanvas 编辑器服务暂时不可用，守护进程会自动拉起，恢复后自动接回。</span>
                      </div>
                    </div>
                  )}
                  {engineMode === 'preview' && (
                    <div className="viewport-overlay">
                      <span>{sceneDocItems.length ? '工作台场景 · 实时同步' : '场景为空 · 在右侧 AI 编辑中描述要搭建的物件'}</span>
                      <span>{hasSceneDoc ? '拖动旋转 · 滚轮缩放 · 点击选中物件' : '拖动旋转 · 滚轮缩放'}</span>
                    </div>
                  )}
                  {hasSceneDoc && (liveScene.error || !!liveScene.snapshot?.warnings.length) && (
                    <div className="scene-doc-error"><CircleAlert size={14} />{liveScene.error || liveScene.snapshot?.warnings[0]}</div>
                  )}
                </div>

                <div className="viewport-foot">
                  <span>{engineMode === 'playcanvas' ? 'PlayCanvas 原生界面，外层不叠加控件' : hasSceneDoc
                    ? `工作台场景 · ${sceneDocItems.length} 个物件 · 来自「${liveScene.snapshot?.workspace?.name ?? '工作区'}」· 智能体写入 scene.json 后自动出现`
                    : '示例车间 · 与当前项目分开显示'}</span>
                  <span className="spacer" />
                  {patchApplying && <span className="state-warn">等待 PlayCanvas 回执…</span>}
                  {!patchApplying && patchError && (
                    <span className="state-error">
                      <CircleAlert size={14} />
                      {patchError}
                    </span>
                  )}
                  {!hasSceneDoc && !patchApplying && !patchError && <span className="muted-note">待应用补丁 {pendingPatches.length}</span>}
                </div>
              </section>

              {dockOpen && (
                <aside className="dock">
                  <div className="dock-tabs" role="tablist">
                    <button role="tab" aria-selected={dockTab === 'inspector'} className={dockTab === 'inspector' ? 'is-active' : ''} onClick={() => setDockTab('inspector')}>
                      检查器
                    </button>
                    <button role="tab" aria-selected={dockTab === 'director'} className={dockTab === 'director' ? 'is-active' : ''} onClick={() => setDockTab('director')}>
                      AI 编辑
                      {pendingPatches.length > 0 && <span className="tab-count">{pendingPatches.length}</span>}
                    </button>
                  </div>

                  {dockTab === 'inspector' && hasSceneDoc ? (
                    <div className="dock-body">
                      <section className="block">
                        <h3>当前场景 · {allSceneItems.length} 个物件</h3>
                        {!allSceneItems.length && <p className="muted-note">让智能体搭建场景，或从资产库加入模型。</p>}
                        <div className="object-list live-objects">
                          {allSceneItems.map(item => <button key={item.id} className={'object-item ' + (docSelected === item.id ? 'is-selected' : '')}
                            onClick={() => setDocSelected(item.id)}>
                            <span className="object-name">{item.name || item.id}</span>
                            <span className="object-note">{item.visible ? item.type : '已隐藏'}</span><code>{item.id}</code>
                          </button>)}
                        </div>
                      </section>
                      {selectedItem && <section className="block" key={selectedItem.id}>
                        <h3>{selectedItem.name || selectedItem.id}</h3>
                        <button className="text-button" disabled={sceneSaving || chat.sending} onClick={() => void editScene('visible', !selectedItem.visible)}>
                          {selectedItem.visible ? '隐藏物件' : '显示物件'}
                        </button>
                        <fieldset className="field-grid live-transform" disabled={sceneSaving || chat.sending}>
                          {(['position','rotation','scale'] as const).map(key => (['X','Y','Z'] as const).map((axis, i) => (
                            <label key={key + axis}><span>{key[0].toUpperCase() + axis}</span>
                              <TransformInput value={selectedItem[key][i]} step={key === 'rotation' ? 5 : 0.1}
                                onCommit={value => void editScene(key, value, i)} />
                            </label>)))}
                        </fieldset>
                        <p className="muted-note">位置（米）· 旋转（度）· 缩放。回车或移开焦点自动保存。</p>
                        <button className="text-button block-action" onClick={openDirector}>让 AI 修改选中物件</button>
                      </section>}
                    </div>
                  ) : dockTab === 'inspector' ? (
                    <div className="dock-body">
                      <section className="block">
                        <h3>当前镜头 · 第 {currentFrame} 帧</h3>
                        {!plan ? (
                          <p className="muted-note">没有已审核的方案，时间线不铺镜头和动作。</p>
                        ) : currentShot ? (
                          <div className="shot-card">
                            <div className="shot-head">
                              <span className="obj-tag">SHOT</span>
                              <b>{currentShot.id}</b>
                              <span className="muted-note">第 {currentShot.order} 镜</span>
                            </div>
                            <p>{currentShot.description}</p>
                            <dl className="shot-meta">
                              <div>
                                <dt>输出帧</dt>
                                <dd className="mono">{formatRange(currentShot.outputRange)}</dd>
                              </div>
                              <div>
                                <dt>源帧</dt>
                                <dd className="mono">{formatRange(currentShot.sourceRange)}</dd>
                              </div>
                              <div>
                                <dt>机位</dt>
                                <dd>{currentShot.camera ?? '—'}</dd>
                              </div>
                            </dl>
                            {currentShot.blockedBy?.length ? (
                              <p className="state-warn">
                                待核实：{currentShot.blockedBy.map((id) => questionById(plan, id)?.question ?? id).join('；')}
                              </p>
                            ) : null}
                            {currentActions.length > 0 && (
                              <ul className="action-now">
                                {currentActions.map((action) => (
                                  <li key={action.id}>
                                    <code>{action.id}</code>
                                    <span>{action.label}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ) : (
                          <p className="muted-note">这一帧没有对应镜头。</p>
                        )}
                      </section>

                      <section className="block">
                        <h3>对象</h3>
                        <div className="object-list">
                          {objectIds.map((id) => (
                            <button key={id} className={'object-item ' + (selectedId === id ? 'is-selected' : '')} onClick={() => setSelectedId(id)}>
                              <span className="object-name">{objectLabels[id]}</span>
                              <span className="object-note">{objectNotes[id]}</span>
                              <code>{id}</code>
                            </button>
                          ))}
                        </div>
                      </section>

                      <section className="block">
                        <h3>变换 · 位置 / 旋转 / 缩放</h3>
                        <div className="field-grid">
                          {(['X', 'Y', 'Z'] as const).map((axis, index) => (
                            <label key={`p${axis}`}>
                              <span>P{axis}</span>
                              <TransformInput value={selectedNode.position[index]} onCommit={(value) => editPosition(selectedId, index, value)} />
                            </label>
                          ))}
                          {(['X', 'Y', 'Z'] as const).map((axis, index) => (
                            <label key={`r${axis}`}>
                              <span>R{axis}</span>
                              <TransformInput value={selectedNode.rotation[index]} onCommit={(value) => editNodeTransform(selectedId, 'rotation', index, value)} />
                            </label>
                          ))}
                          {(['X', 'Y', 'Z'] as const).map((axis, index) => (
                            <label key={`s${axis}`}>
                              <span>S{axis}</span>
                              <TransformInput value={selectedNode.scale[index]} onCommit={(value) => editNodeTransform(selectedId, 'scale', index, value)} step={0.05} />
                            </label>
                          ))}
                        </div>
                        <p className="muted-note">位置输入会经补丁管线同步到 PlayCanvas 实体；旋转与缩放目前在程序化预览生效，PlayCanvas 里请直接在编辑器中拖动调整。回车或失焦提交。</p>
                      </section>

                      <section className="block">
                        <h3>补丁记录</h3>
                        {records.length === 0 && pendingPatches.length === 0 ? (
                          <p className="muted-note">还没有补丁。在「AI 编辑」里提出调整，核对后即可应用。</p>
                        ) : (
                          <ul className="record-list">
                            {pendingPatches.map((message) => (
                              <li key={message.patch!.id} className="is-pending">
                                <span className="record-summary">{message.patch!.summary}</span>
                                <span className="record-state">待应用</span>
                              </li>
                            ))}
                            {records.map((record) => (
                              <li key={record.id} className="is-applied">
                                <span className="record-summary">{record.summary}</span>
                                <span className="record-state">已应用 → {record.appliedVersion}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <button className="text-button block-action" onClick={openDirector}>
                          <WandSparkles size={14} />
                          打开 AI 编辑
                        </button>
                      </section>

                      <section className="block">
                        <h3>尚未接入</h3>
                        <ul className="todo-list">
                          {notConnectedYet.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      </section>
                    </div>
                  ) : (
                    <div className="dock-body dock-director">
                      <div className="director-context">
                        <div className="segmented ai-channels" role="group" aria-label="AI 通道">
                          <button className={aiChannel === 'scene' ? 'is-active' : ''} onClick={() => setAiChannel('scene')}>
                            场景摆位
                          </button>
                          <button className={aiChannel === 'blender' ? 'is-active' : ''} onClick={() => setAiChannel('blender')}>
                            Blender 精修
                          </button>
                          <button className={aiChannel === 'sculta' ? 'is-active' : ''} onClick={() => setAiChannel('sculta')}>
                            设备建模
                          </button>
                          <button className={aiChannel === 'agent' ? 'is-active' : ''} onClick={() => setAiChannel('agent')}>
                            场景智能体
                          </button>
                        </div>
                        <div className="agent-target">{hasSceneDoc ? selectedItem?.name || docSelected || '当前工作区场景' : objectLabels[selectedId]} · {frameLabel}</div>
                      </div>
                      <div>
                      {aiChannel === 'blender' && blenderReady === false && (
                        <p className="channel-warn">Blender 未连接：请打开 Blender 应用并启用 MCP for Blender 插件。</p>
                      )}
                      {aiChannel === 'sculta' && scultaReady === false && (
                        <p className="channel-warn">Sculta 引擎不可用，请检查本机安装。</p>
                      )}
                      </div>
                      <WorkerChat key={role+chat.currentWorkspace} {...workerProps} channel={aiChannel} sceneOpen examples={channelExamples[aiChannel]} placeholder={channelPlaceholder[aiChannel]} />
                    </div>
                  )}
                </aside>
              )}
            </div>

            <section className={'timeline ' + (timelineOpen ? 'is-open' : '')}>
              <div className="timeline-bar">
                <button disabled={!liveScene.snapshot} className="text-button" onClick={()=>setShotOpen(true)}>编辑关键帧</button>
                <button className="icon-button" onClick={togglePlaying} title={playing ? '暂停' : '播放'}>
                  {playing ? <Square size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
                </button>
                <code className="timecode">{frameLabel}</code>
                <span className="muted-note">/ {totalLabel}</span>
                <input
                  className="scrub"
                  type="range"
                  min={0}
                  max={Math.max(0, totalFrames - 1)}
                  value={currentFrame}
                  onChange={(event) => seekFrame(Number(event.target.value))}
                  aria-label="当前帧"
                />
                <span className="muted-note">第 {currentFrame} 帧</span>
                {currentShot && <span className="chip">{currentShot.id}</span>}
                <button className="text-button" onClick={() => setTimelineOpen((open) => !open)} aria-expanded={timelineOpen}>
                  <Film size={14} />
                  {timelineOpen ? '收起轨道' : '展开轨道'}
                </button>
              </div>
              {timelineOpen && (
                <div className="timeline-body">
                  {plan ? (
                    <>
                      <p className="muted-note">
                        方案 {plan.planId} r{plan.revision} · 原始分镜只读。点击「精修与复刻」编辑项目动作和运镜。
                      </p>
                      <div className="track-rows">
                        {trackRows.map((row) => (
                          <div key={row.key} className={'track-row ' + (row.entityId && row.entityId === selectedId ? 'is-selected' : '')}>
                            <span className="track-name">
                              {isSceneEntity(row.entityId) ? (
                                <button
                                  className="link-button"
                                  onClick={() => {
                                    const entityId = row.entityId
                                    if (isSceneEntity(entityId)) setSelectedId(entityId)
                                  }}
                                >
                                  {row.label}
                                </button>
                              ) : (
                                <span>{row.label}</span>
                              )}
                              <code>{row.note}</code>
                            </span>
                            <span className="track-lane">
                              {row.clips.map((clip) => (
                                <button
                                  key={clip.id}
                                  className={'track-clip' + (clip.blocked ? ' is-blocked' : '') + (currentFrame >= clip.start && currentFrame < clip.end ? ' is-current' : '')}
                                  style={{ left: (clip.start / totalFrames) * 100 + '%', width: ((clip.end - clip.start) / totalFrames) * 100 + '%' }}
                                  title={clip.title}
                                  onClick={() => {
                                    seekFrame(clip.start)
                                    if (isSceneEntity(clip.entityId)) setSelectedId(clip.entityId)
                                  }}
                                >
                                  <span>{clip.label}</span>
                                </button>
                              ))}
                              {row.marks.map((mark) => (
                                <span
                                  key={mark.id}
                                  className="track-mark"
                                  style={{ left: (mark.frame / totalFrames) * 100 + '%' }}
                                  title={`${mark.label}（输出帧 ${mark.frame}）`}
                                />
                              ))}
                              <span className="track-playhead" style={{ left: ((currentFrame + 0.5) / totalFrames) * 100 + '%' }} />
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="timeline-empty">
                      <p className="muted-note">还没审核方案，镜头轨道暂时为空；播放、拖帧和右侧编辑都照常可用。</p>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}

        <footer className="statusbar">
          <span>{workspace === 'scene' ? (engineMode === 'playcanvas' ? 'PlayCanvas 开源编辑器' : hasSceneDoc ? '工作台场景 · 实时同步' : '示例车间') : workspaceMeta[workspace].status}</span>
          {workspace === 'chat' && <span className="status-workspace" title={chat.workspaceDir ?? '会话工作区'}>{chat.workspaceDir ? '工作区 ' + chat.workspaceDir : '直接对话 · 独立素材目录'}</span>}
          <span>{hasSceneDoc ? '当前场景 ' + sceneDocItems.length + ' 项' : '场景清单 ' + manifestInfo.assets + ' 项'}</span>
          {workspace!=='chat'&&(plan||draftPlan)&&<span>{plan ? `已审核方案 ${plan.shots.length} 镜 / ${plan.actions.length} 动作 / ${plan.openQuestions.length} 待核实` : '方案待人工审核'}</span>}
          <span className="spacer" />
          {storageError && <span className="state-error">{storageError}</span>}
          {saved && <span className="state-ok">本机状态已保存</span>}
        </footer>
      </div>
    </div>
  )
}

export default App
