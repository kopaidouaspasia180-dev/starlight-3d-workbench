import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { ObjectId, SceneState } from './lib/sceneTypes'

type Props = { selectedId: ObjectId; sceneState: SceneState; resetToken: number }

export default function SceneCanvas({ selectedId, sceneState, resetToken }: Props) {
  const mountRef = useRef<HTMLDivElement>(null)
  const selectedRef = useRef(selectedId)
  const targetsRef = useRef<Record<ObjectId, THREE.Object3D> | null>(null)
  const selectionRef = useRef<THREE.Mesh | null>(null)

  useEffect(() => { selectedRef.current = selectedId }, [selectedId])

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#17152b')
    scene.fog = new THREE.Fog('#17152b', 14, 32)
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100)
    camera.position.set(0, 6.8, 15.5)
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    mount.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(0, 2.1, 0)
    controls.enableDamping = true
    controls.minDistance = 5
    controls.maxDistance = 32
    controls.update()

    scene.add(new THREE.HemisphereLight('#e8e4ff', '#1c1a36', 1.7))
    const keyLight = new THREE.DirectionalLight('#f4d2a2', 4.5)
    keyLight.position.set(4, 11, 4)
    keyLight.castShadow = true
    keyLight.shadow.mapSize.set(1024, 1024)
    scene.add(keyLight)
    const fillLight = new THREE.PointLight('#8f7bff', 8, 18)
    fillLight.position.set(-6, 4, -5)
    scene.add(fillLight)

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(25, 25), new THREE.MeshStandardMaterial({ color: '#252147', roughness: 0.86, metalness: 0.1 }))
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    scene.add(floor)
    const grid = new THREE.GridHelper(25, 25, '#5b5490', '#3a3566')
    grid.position.y = 0.012
    grid.material.transparent = true
    grid.material.opacity = 0.42
    scene.add(grid)
    const wall = new THREE.Mesh(new THREE.BoxGeometry(18, 7, 0.28), new THREE.MeshStandardMaterial({ color: '#2e2a55', roughness: 0.75 }))
    wall.position.set(0, 3.5, -5.2)
    scene.add(wall)

    const machineMaterial = new THREE.MeshStandardMaterial({ color: '#a7a89d', roughness: 0.38, metalness: 0.32 })
    const machineDark = new THREE.MeshStandardMaterial({ color: '#1b2a34', roughness: 0.25, metalness: 0.6 })
    const machine = new THREE.Group()
    machine.name = 'machine.primary'
    const base = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.9, 3), machineDark)
    base.position.y = 0.55
    base.castShadow = true
    base.receiveShadow = true
    machine.add(base)
    const leftColumn = new THREE.Mesh(new THREE.BoxGeometry(0.75, 5.7, 1.1), machineMaterial)
    leftColumn.position.set(-2.45, 3.25, 0)
    leftColumn.castShadow = true
    machine.add(leftColumn)
    const rightColumn = leftColumn.clone()
    rightColumn.position.x = 2.45
    machine.add(rightColumn)
    const gantry = new THREE.Mesh(new THREE.BoxGeometry(5.7, 0.75, 1.3), machineDark)
    gantry.position.set(0, 6, 0)
    gantry.castShadow = true
    machine.add(gantry)
    const bed = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.26, 2.2), machineMaterial)
    bed.position.set(0, 1.18, 0)
    bed.castShadow = true
    machine.add(bed)
    machine.position.set(...sceneState.nodes['machine.primary'].position)
    scene.add(machine)

    const workerMaterial = new THREE.MeshStandardMaterial({ color: '#263f5e', roughness: 0.72 })
    const skinMaterial = new THREE.MeshStandardMaterial({ color: '#b47651', roughness: 0.8 })
    const helmetMaterial = new THREE.MeshStandardMaterial({ color: '#d59a32', roughness: 0.38, metalness: 0.08 })
    const createWorker = (id: ObjectId, color: string, position: THREE.Vector3) => {
      const group = new THREE.Group()
      group.name = id
      const torsoMaterial = workerMaterial.clone()
      torsoMaterial.color.set(color)
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.78, 1.45, 0.5), torsoMaterial)
      torso.position.y = 2.1
      torso.castShadow = true
      group.add(torso)
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.35, 18, 14), skinMaterial)
      head.position.y = 3.18
      head.castShadow = true
      group.add(head)
      const legGeometry = new THREE.BoxGeometry(0.24, 1.1, 0.27)
      const armGeometry = new THREE.BoxGeometry(0.22, 1.15, 0.25)
      for (const x of [-0.22, 0.22]) {
        const leg = new THREE.Mesh(legGeometry, torsoMaterial)
        leg.position.set(x, 0.85, 0)
        leg.castShadow = true
        group.add(leg)
      }
      for (const x of [-0.55, 0.55]) {
        const arm = new THREE.Mesh(armGeometry, torsoMaterial)
        arm.position.set(x, 2.15, 0)
        arm.rotation.z = x < 0 ? -0.2 : 0.2
        arm.castShadow = true
        group.add(arm)
      }
      group.position.copy(position)
      return group
    }
    const worker = createWorker('worker.main', '#315f8a', new THREE.Vector3(...sceneState.nodes['worker.main'].position))
    const colleague = createWorker('worker.colleague', '#6f5b62', new THREE.Vector3(...sceneState.nodes['worker.colleague'].position))
    scene.add(worker, colleague)
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.47, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.54), helmetMaterial)
    helmet.name = 'helmet.main'
    helmet.position.set(...sceneState.nodes['helmet.main'].position)
    helmet.castShadow = true
    scene.add(helmet)

    const selectionBox = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#a996ff', wireframe: true, transparent: true, opacity: 0.9 }))
    scene.add(selectionBox)
    const targets = { 'machine.primary': machine, 'worker.main': worker, 'helmet.main': helmet, 'worker.colleague': colleague }
    targetsRef.current = targets
    selectionRef.current = selectionBox
    const updateSelection = () => {
      const bounds = new THREE.Box3().setFromObject(targets[selectedRef.current])
      selectionBox.position.copy(bounds.getCenter(new THREE.Vector3()))
      const size = bounds.getSize(new THREE.Vector3())
      selectionBox.scale.set(size.x + 0.22, size.y + 0.22, size.z + 0.22)
    }
    updateSelection()

    const resize = () => {
      const width = mount.clientWidth
      const height = mount.clientHeight
      renderer.setSize(width, height, false)
      camera.aspect = width / Math.max(height, 1)
      camera.updateProjectionMatrix()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(mount)
    let frame = 0
    const animate = () => {
      frame = requestAnimationFrame(animate)
      updateSelection()
      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose()
          const materials = Array.isArray(object.material) ? object.material : [object.material]
          materials.forEach((material) => material.dispose())
        }
      })
      renderer.dispose()
      renderer.domElement.remove()
      targetsRef.current = null
      selectionRef.current = null
    }
  }, [sceneState, resetToken])

  return <div className="scene-canvas" ref={mountRef} aria-label="可缩放和旋转的车间三维程序化预览" />
}
