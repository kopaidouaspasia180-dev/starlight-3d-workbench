import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'

export type PreviewStats = { triangles: number; size: [number, number, number] }

type Props = {
  url: string
  ext: 'glb' | 'fbx'
  resetToken: number
  onStats?: (stats: PreviewStats) => void
}

/**
 * 资产实时预览：直接把磁盘上的 glb / fbx 读进来渲染，不生成缩略图、不改文件。
 * 加载失败就显示原因，不假装预览成功。
 */
export default function AssetPreview({ url, ext, resetToken, onStats }: Props) {
  const mountRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return

    setState('loading')
    setMessage('')

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100)
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      // 无 WebGL 的环境（远程桌面、无头浏览器）不该让整个资产库白屏。
      queueMicrotask(() => {
        setState('failed')
        setMessage('当前环境不支持 WebGL，无法预览三维模型')
      })
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
    mount.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.enablePan = false

    scene.add(new THREE.HemisphereLight('#ffffff', '#d9d4ff', 1.5))
    const key = new THREE.DirectionalLight('#ffffff', 2.6)
    key.position.set(4, 6, 5)
    scene.add(key)
    const rim = new THREE.DirectionalLight('#b9a8ff', 1.4)
    rim.position.set(-5, 3, -4)
    scene.add(rim)

    let disposed = false

    const fit = (target: THREE.Object3D) => {
      const box = new THREE.Box3().setFromObject(target)
      const size = box.getSize(new THREE.Vector3())
      const center = box.getCenter(new THREE.Vector3())
      target.position.sub(center)
      const radius = Math.max(size.length() / 2, 0.001)
      camera.near = radius / 200
      camera.far = radius * 60
      camera.position.set(radius * 1.5, radius * 1.05, radius * 2.1)
      camera.updateProjectionMatrix()
      controls.target.set(0, 0, 0)
      controls.minDistance = radius * 0.6
      controls.maxDistance = radius * 6
      controls.update()
    }

    const countTriangles = (target: THREE.Object3D) => {
      let triangles = 0
      target.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          const geometry = node.geometry
          triangles += geometry.index ? geometry.index.count / 3 : geometry.attributes.position ? geometry.attributes.position.count / 3 : 0
        }
      })
      return Math.round(triangles)
    }

    const onLoad = (loaded: THREE.Object3D) => {
      if (disposed) return
      scene.add(loaded)
      const box = new THREE.Box3().setFromObject(loaded)
      const size = box.getSize(new THREE.Vector3())
      fit(loaded)
      onStats?.({ triangles: countTriangles(loaded), size: [size.x, size.y, size.z] })
      setState('ready')
    }

    const onError = (problem: unknown) => {
      if (disposed) return
      const detail = problem instanceof Error ? problem.message : String(problem ?? '')
      setState('failed')
      setMessage(detail ? `浏览器读不了这个模型：${detail.slice(0, 160)}` : '浏览器读不了这个模型')
    }

    if (ext === 'glb') {
      new GLTFLoader().load(url, (gltf: GLTF) => onLoad(gltf.scene), undefined, onError)
    } else {
      new FBXLoader().load(url, (group: THREE.Group) => onLoad(group), undefined, onError)
    }

    const resize = () => {
      const width = mount.clientWidth
      const height = mount.clientHeight
      if (width === 0 || height === 0) return
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(mount)

    let frame = 0
    const animate = () => {
      frame = requestAnimationFrame(animate)
      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      scene.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.geometry.dispose()
          const materials = Array.isArray(node.material) ? node.material : [node.material]
          for (const material of materials) {
            for (const value of Object.values(material)) {
              if (value instanceof THREE.Texture) value.dispose()
            }
            material.dispose()
          }
        }
      })
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [url, ext, resetToken, onStats])

  return (
    <div className="asset-preview">
      <div className="asset-preview-canvas" ref={mountRef} />
      {state === 'loading' && <div className="asset-preview-note">正在读取模型…</div>}
      {state === 'failed' && <div className="asset-preview-note is-error">{message}</div>}
      {state === 'ready' && <div className="asset-preview-tip">拖动旋转 · 滚轮缩放</div>}
    </div>
  )
}
