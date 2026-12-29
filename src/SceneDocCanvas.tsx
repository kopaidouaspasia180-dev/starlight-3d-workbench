import {sample} from './lib/shots'
// 数据驱动的三维场景：直接按工作区 scene.json（SceneDoc）渲染物件。
// 智能体写入 scene.json 后，这里随文档更新自动重建，物件即时出现在场景里。
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { sceneAssetUrl, type SceneDoc, type SceneItem } from './lib/sceneDoc'

type Props = {
  onPart?:(v:any)=>void
  part?:any
  filmFrame?:number
  tracks?:any[]
  scene: SceneDoc
  models: string
  workspaceId?: string
  selectedId?: string | null
  onSelect?: (id: string | null) => void
  aspect?: number
  className?: string
}

function buildGeometry(item: SceneItem): THREE.BufferGeometry {
  const [a, b, c] = item.size
  switch (item.type) {
    case 'sphere':
      return new THREE.SphereGeometry(Math.max(a, 0.01) / 2, 28, 20)
    case 'cylinder':
      return new THREE.CylinderGeometry(Math.max(a, 0.01) / 2, Math.max(a, 0.01) / 2, Math.max(b, 0.01), 28)
    case 'cone':
      return new THREE.ConeGeometry(Math.max(a, 0.01) / 2, Math.max(b, 0.01), 28)
    case 'capsule':
      return new THREE.CapsuleGeometry(Math.max(a, 0.01) / 2, Math.max(b - a, 0.01), 8, 16)
    case 'torus': {
      const outer = Math.max(a, 0.01)
      const tube = Math.min(Math.max(b, 0.005), outer / 2)
      const geometry = new THREE.TorusGeometry(Math.max(outer / 2 - tube / 2, 0.005), tube / 2, 14, 44)
      geometry.rotateX(-Math.PI / 2)
      return geometry
    }
    case 'plane': {
      const geometry = new THREE.PlaneGeometry(Math.max(a, 0.01), Math.max(b, 0.01))
      geometry.rotateX(-Math.PI / 2)
      return geometry
    }
    case 'box':
    default:
      return new THREE.BoxGeometry(Math.max(a, 0.01), Math.max(b, 0.01), Math.max(c, 0.01))
  }
}

function buildMaterial(item: SceneItem) {
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(item.color),
    roughness: item.roughness,
    metalness: item.metalness,
    transparent: item.opacity < 1,
    opacity: item.opacity,
  })
  if (item.emissive) {
    material.emissive = new THREE.Color(item.emissive)
    material.emissiveIntensity = 0.7
  }
  // 共面深度偏移：物件贴在地面/网格上时不和底平面互相闪。
  material.polygonOffset = true
  material.polygonOffsetFactor = -1
  material.polygonOffsetUnits = -2
  return material
}

const toRadians = (degrees: number) => (degrees * Math.PI) / 180

type ViewCtx = {
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  content: THREE.Group
}

/** 把相机对准内容并完整框住（窄侧栏/宽场景都按较小视野方向留足距离）。 */
function fitCamera(ctx: ViewCtx) {
  if (ctx.content.children.length === 0) return
  const bounds = new THREE.Box3().setFromObject(ctx.content)
  if (bounds.isEmpty()) return
  const size = bounds.getSize(new THREE.Vector3())
  const center = bounds.getCenter(new THREE.Vector3())
  const radius = Math.max(size.length(), 0.6) * 0.52
  const vFov = (ctx.camera.fov * Math.PI) / 180
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(ctx.camera.aspect, 0.1))
  const fitFov = Math.min(vFov, hFov)
  const distance = (radius / Math.max(Math.sin(fitFov / 2), 0.05)) * 1.1
  const dir = new THREE.Vector3(0.5, 0.42, 1).normalize()
  ctx.camera.position.copy(center).addScaledVector(dir, distance)
  ctx.camera.far = Math.max(500, distance * 12)
  ctx.camera.near = Math.max(0.02, distance / 800)
  ctx.camera.updateProjectionMatrix()
  ctx.controls.target.copy(center)
  ctx.controls.minDistance = Math.min(1, distance * 0.15)
  ctx.controls.maxDistance = Math.max(120, distance * 3)
  ctx.controls.update()
}


function disposeObject(root: THREE.Object3D) {
  root.traverse(child => {
    if (!(child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points)) return
    child.geometry.dispose()
    const materials = Array.isArray(child.material) ? child.material : [child.material]
    for (const material of materials) {
      for (const property of Object.values(material)) if (property instanceof THREE.Texture) property.dispose()
      material.dispose()
    }
  })
}

// glTF 的外部贴图和缓冲文件从同一工作区按目录解析，禁止通过模型请求外部网址。
function modelLoader(workspace: string, src: string) {
  const manager = new THREE.LoadingManager()
  const url = sceneAssetUrl(workspace, src)
  const prefix = 'local-model/'
  manager.setURLModifier(value => {
    if (value === url || /^(blob:|data:)/.test(value)) return value
    if (!value.startsWith(prefix)) throw Error('仅允许工作区内的模型资源')
    const paths = src.split('/').slice(0, -1)
    for (const part of decodeURIComponent(value.slice(prefix.length)).split('/')) {
      if (part === '.') continue
      if (part === '..') {
        if (!paths.length) throw Error('模型资源越界')
        paths.pop()
      } else paths.push(part)
    }
    return sceneAssetUrl(workspace, paths.join('/'))
  })
  return new GLTFLoader(manager).setResourcePath(prefix)
}

export default function SceneDocCanvas({ onPart,part,filmFrame,tracks,scene, workspaceId, models, selectedId, onSelect, className, aspect=16/9 }: Props) {
  const [gpuError, setGpuError] = useState('')
  const [problem, setProblem] = useState('')
  const mountRef = useRef<HTMLDivElement>(null)
  const stateRef = useRef<{
    scene: THREE.Scene
    camera: THREE.PerspectiveCamera
    controls: OrbitControls
    content: THREE.Group
    raycaster: THREE.Raycaster
    picked: THREE.Object3D | null
    loaded: SceneItem[]
    helper: THREE.Box3Helper | null
  } | null>(null)
  const partRef=useRef(onPart)
  partRef.current=onPart
  const selectRef = useRef(onSelect)
  const selectedRef = useRef(selectedId ?? null)
  useEffect(() => { selectRef.current = onSelect }, [onSelect])
  useEffect(() => { selectedRef.current = selectedId ?? null }, [selectedId])

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    const three = new THREE.Scene()
    three.background = new THREE.Color('#17152b')

    const camera = new THREE.PerspectiveCamera(42, aspect, 0.05, 500)
    camera.position.set(6, 6, 11)
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true }) }
    catch { queueMicrotask(() => setGpuError('当前环境无法启用 WebGL，仍可用检查器编辑场景。')); return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    renderer.domElement.style.touchAction = 'none'
    mount.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(0, 1.2, 0)
    controls.enableDamping = true
    controls.minDistance = .1
    controls.maxDistance = 2000
    controls.maxPolarAngle = Math.PI
    controls.update()

    three.add(new THREE.HemisphereLight('#e8e4ff', '#1c1a36', 1.6))
    const keyLight = new THREE.DirectionalLight('#fff3e0', 3.2)
    keyLight.position.set(6, 12, 6)
    keyLight.castShadow = true
    keyLight.shadow.mapSize.set(1024, 1024)
    keyLight.shadow.camera.left = -24
    keyLight.shadow.camera.right = 24
    keyLight.shadow.camera.top = 24
    keyLight.shadow.camera.bottom = -24
    keyLight.shadow.bias = -0.0005
    keyLight.shadow.normalBias = 0.045
    three.add(keyLight)
    const fillLight = new THREE.PointLight('#8f7bff', 5, 60)
    fillLight.position.set(-7, 5, -6)
    three.add(fillLight)

    // 底平面放在 y=0 以下：项目里的"地面"模型通常正好落在 y=0，共面会一直闪。
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60),
      new THREE.MeshStandardMaterial({
        color: '#232045', roughness: 0.9, metalness: 0.05,
        polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2,
      }),
    )
    floor.position.y = -0.03
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    three.add(floor)
    const grid = new THREE.GridHelper(60, 60, '#5b5490', '#363160')
    grid.position.y = -0.02
    const gridMaterial = grid.material as THREE.Material
    gridMaterial.transparent = true
    gridMaterial.opacity = 0.3
    gridMaterial.depthWrite = false
    three.add(grid)

    const content = new THREE.Group()
    content.name = 'scene-doc-content'
    three.add(content)

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let downX = 0
    let downY = 0
    const onPointerDown = (event: PointerEvent) => { downX = event.clientX; downY = event.clientY }
    const onPointerUp = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - downX, event.clientY - downY) > 4) return
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(content.children, true)
      let picked: THREE.Object3D | null = null
      for (const hit of hits) {
        let node: THREE.Object3D | null = hit.object
        while (node && node.parent !== content) node = node.parent
        if (node?.userData?.sceneItemId) { picked = node; break }
      }
      const hit=hits[0]?.object
      const index=hit?.userData.slPart
      selectRef.current?.(picked ? (picked.userData.sceneItemId as string) : null)
      if(picked&&hit&&index!==undefined){
        partRef.current?.({node:index,name:hit.name,position:hit.position.toArray(),rotation:[hit.rotation.x,hit.rotation.y,hit.rotation.z].map(n=>n*180/Math.PI),scale:hit.scale.toArray()})
      }
    }
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointerup', onPointerUp)

    stateRef.current = { scene: three, camera, controls, content, raycaster, picked: null, loaded: [], helper: null }

    const remember=()=>{
      const ids=content.userData.fitSignature || ''
      sessionStorage.setItem('view:'+workspaceId, JSON.stringify({ids,position:camera.position.toArray(),target:controls.target.toArray(),far:camera.far,near:camera.near}))
      content.userData.manual=true
    }
    controls.addEventListener('end',remember)
    const resize = () => {
      const width=Math.max(1,Math.min(mount.clientWidth,mount.clientHeight*aspect))
      const height=width/aspect
      renderer.setSize(width,height,false)
      Object.assign(renderer.domElement.style,{width:width+'px',height:height+'px'})
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(mount)
    let frame = 0
    const animate = () => {
      frame = requestAnimationFrame(animate)
      controls.update()
      renderer.render(three, camera)
    }
    animate()

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      controls.removeEventListener('end',remember)
      controls.dispose()
      disposeObject(three)
      keyLight.shadow.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      stateRef.current = null
    }
  }, [workspaceId,aspect])

  // 文档变化 → 重建内容组（物件数量有限，整体重建比逐项 diff 更不容易出错）。
  useEffect(() => {
    const ctx = stateRef.current
    if (!ctx) return
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) setProblem('') })
    ctx.helper?.removeFromParent()
    ctx.helper?.dispose()
    ctx.helper = null
    disposeObject(ctx.content)
    ctx.content.clear()
    let previousIds = ''
    for (const item of scene.items) {
      if (item.visible === false) continue
      previousIds += item.id + '|'
      if (item.type === 'model') {
        if (!item.src || !workspaceId) continue
        const holder = new THREE.Group()
        holder.name = item.id
        holder.userData.sceneItemId = item.id
        holder.position.set(...item.position)
        holder.rotation.set(toRadians(item.rotation[0]), toRadians(item.rotation[1]), toRadians(item.rotation[2]))
        holder.scale.set(...item.scale)
        ctx.content.add(holder)
        const loader = modelLoader(workspaceId, item.src)
        loader.load(sceneAssetUrl(workspaceId, item.src), (gltf) => {
          if (cancelled || ctx.content !== stateRef.current?.content) {
            disposeObject(gltf.scene)
            return
          }
          gltf.scene.traverse((object) => {
            if (object instanceof THREE.Mesh) {
              const idx=gltf.parser.associations.get(object)?.nodes
              if(!item.grounded&&gltf.scene.children.length>1&&object.parent===gltf.scene&&idx!==undefined){
                object.userData.slPart=idx
                object.userData.slRest=object.matrix.clone()
              }
              object.castShadow = true
              object.receiveShadow = true
              const materials = Array.isArray(object.material) ? object.material : [object.material]
              for (const material of materials) {
                if (!material) continue
                material.polygonOffset = true
                material.polygonOffsetFactor = -1
                material.polygonOffsetUnits = -2
                material.needsUpdate = true
              }
            }
          })
          if (item.grounded) {
            const bounds = new THREE.Box3().setFromObject(gltf.scene)
            if (!bounds.isEmpty()) {
              const center = bounds.getCenter(new THREE.Vector3())
              gltf.scene.position.sub(new THREE.Vector3(center.x, bounds.min.y, center.z))
            }
          }
          holder.add(gltf.scene)
          if (selectedRef.current === item.id) {
            ctx.helper?.removeFromParent()
            ctx.helper?.dispose()
            ctx.helper = new THREE.Box3Helper(new THREE.Box3().setFromObject(holder), new THREE.Color('#a996ff'))
            ctx.scene.add(ctx.helper)
          }
          if (!cancelled && !ctx.content.userData.manual && ctx.content.children.length > 0) fitCamera(ctx)
        }, undefined, () => {
          if (!cancelled) setProblem('模型加载失败：' + item.src + '，请检查文件和贴图。')
        })
        continue
      }
      const geometry = buildGeometry(item)
      const mesh = new THREE.Mesh(geometry, buildMaterial(item))
      mesh.name = item.id
      mesh.userData.sceneItemId = item.id
      mesh.position.set(...item.position)
      mesh.rotation.set(toRadians(item.rotation[0]), toRadians(item.rotation[1]), toRadians(item.rotation[2]))
      mesh.scale.set(...item.scale)
      mesh.castShadow = item.opacity >= 0.9
      mesh.receiveShadow = true
      ctx.content.add(mesh)
    }

    // 选中高亮
    if (selectedRef.current) {
      const target = ctx.content.children.find((child) => child.userData.sceneItemId === selectedRef.current)
      if (target) {
        const box = new THREE.Box3().setFromObject(target)
        if (!box.isEmpty()) {
          const helper = new THREE.Box3Helper(box, new THREE.Color('#a996ff'))
          const helperMaterial = helper.material as THREE.Material
          helperMaterial.transparent = true
          helperMaterial.opacity = 0.9
          ctx.scene.add(helper)
          ctx.helper = helper
        }
      }
    }

    // 物件集合变化时自动取景；同一组物件只调位置时保持用户视角。
    const signature = previousIds+JSON.stringify(scene.camera??null)
    const lastFit = (ctx.content.userData.fitSignature as string | undefined) ?? ''
    if(signature!==lastFit || !ctx.content.userData.initialized){
      ctx.content.userData.initialized=true
      ctx.content.userData.manual=false
      if(scene.camera){
        ctx.camera.position.fromArray(scene.camera.position)
        ctx.controls.target.fromArray(scene.camera.target)
        ctx.camera.fov=scene.camera.fov
        ctx.camera.near=.02;ctx.camera.far=2000
        ctx.camera.updateProjectionMatrix()
        ctx.controls.update()
        ctx.content.userData.manual=true
      }else if(ctx.content.children.length){ctx.camera.fov=42;fitCamera(ctx)}
      const saved=JSON.parse(sessionStorage.getItem('view:'+workspaceId)||'null')
      if(saved?.ids===signature){
        ctx.camera.position.fromArray(saved.position)
        ctx.controls.target.fromArray(saved.target)
        ctx.camera.far=saved.far;ctx.camera.near=saved.near
        ctx.camera.updateProjectionMatrix()
        ctx.controls.update()
        ctx.content.userData.manual=true
      }
    }
    ctx.content.userData.fitSignature = signature
    return () => { cancelled = true }
  }, [scene, workspaceId, models,aspect])

  // 选中项变化 → 只刷新高亮框
  useEffect(() => {
    const ctx = stateRef.current
    if (!ctx) return
    ctx.helper?.removeFromParent()
    ctx.helper?.dispose()
    ctx.helper = null
    if (!selectedId) return
    const target = ctx.content.children.find((child) => child.userData.sceneItemId === selectedId)
    if (!target) return
    const box = new THREE.Box3().setFromObject(target)
    if (box.isEmpty()) return
    const helper = new THREE.Box3Helper(box, new THREE.Color('#a996ff'))
    const helperMaterial = helper.material as THREE.Material
    helperMaterial.transparent = true
    helperMaterial.opacity = 0.9
    ctx.scene.add(helper)
    ctx.helper = helper
  }, [selectedId])

  useEffect(()=>{
    const ctx=stateRef.current
    if(!ctx||filmFrame===undefined||!tracks)return
    for(const o of ctx.content.children){
      if(o.userData.sceneItemId===selectedId||o.userData.hadPart){
        o.userData.hadPart=!!part&&o.userData.sceneItemId===selectedId
        o.traverse(node=>{
          if(!node.userData.slRest)return
          if(o.userData.hadPart&&node.userData.slPart===part.node){
            node.position.fromArray(part.position)
            node.rotation.set(toRadians(part.rotation[0]),toRadians(part.rotation[1]),toRadians(part.rotation[2]))
            node.scale.fromArray(part.scale)
          }else node.userData.slRest.decompose(node.position,node.quaternion,node.scale)
        })
      }
      const k=sample(tracks,o.userData.sceneItemId,filmFrame)??scene.items.find(i=>i.id===o.userData.sceneItemId)
      if(k){
        o.position.fromArray(k.position)
        o.rotation.set(toRadians(k.rotation[0]),toRadians(k.rotation[1]),toRadians(k.rotation[2]))
        o.scale.fromArray(k.scale)
      }
    }
    const selected=ctx.content.children.find(o=>o.userData.sceneItemId===selectedId)
    if(ctx.helper&&selected){
      const node=part?selected.getObjectByProperty('name',part.name):selected
      if(node)ctx.helper.box.setFromObject(node)
    }
    const c=sample(tracks,'@camera',filmFrame)
    if(c){
      ctx.content.userData.manual=true
      ctx.controls.target.fromArray(c.target)
      ctx.camera.position.fromArray(c.position)
      ctx.camera.fov=c.fov
      ctx.camera.updateProjectionMatrix()
      ctx.controls.update()
    }
  },[filmFrame,tracks,scene,part,selectedId])
  return <div className={'scene-canvas scene-doc-canvas ' + (className ?? '')} ref={mountRef} aria-label="工作台三维场景（实时同步自 scene.json）">
    {(gpuError || problem) && <div role="alert" className="scene-load-error">{gpuError || problem}</div>}
  </div>
}
