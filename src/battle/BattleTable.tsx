import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { BattleState, PlacedUnit, Roster, UnitDef } from './types'
import { asset } from '../lib/assets'
import { baseRadiusIn, TABLE_IN, unitDef } from './engine'

export interface AttackAnimSignal {
  unitId: string
  kind: 'melee' | 'ranged'
  nonce: number
}

export interface BattleTableProps {
  roster: Roster
  state: BattleState
  selectedId: string | null
  /** When set, hovering the table draws a measurement line from this unit and reports distance. */
  measureFromId: string | null
  /** Max allowed travel for the measurement line (red when exceeded); null = unlimited. */
  measureMaxIn: number | null
  flip: boolean
  attackAnim: AttackAnimSignal | null
  onSelect: (id: string | null) => void
  onGroundClick: (x: number, z: number) => void
  onMeasure: (distIn: number | null) => void
}

const PLAYER_COLORS = ['#d9b765', '#7cc8ea']

interface Instance {
  group: THREE.Group
  model: THREE.Object3D | null
  focusPips: THREE.Mesh[]
  ring: THREE.Mesh
  unitKey: string
  /** procedural idle phase offset (seconds) */
  phase: number
  /** attack lunge timer; -1 = idle */
  lungeT: number
  lastAttackNonce: number
  /** clone's resting Y inside the group (for idle bob) */
  modelBaseY: number
  baseX: number
  baseZ: number
  facing: number
}

export default function BattleTable(props: BattleTableProps) {
  const mountRef = useRef<HTMLDivElement>(null)
  const apiRef = useRef<{
    sync: () => void
    setFlip: (flip: boolean) => void
  } | null>(null)
  const propsRef = useRef(props)
  propsRef.current = props

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    const roster = propsRef.current.roster
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#14100c')
    scene.fog = new THREE.Fog('#14100c', 90, 180)

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400)
    camera.position.set(0, 34, 56)

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.outputColorSpace = THREE.SRGBColorSpace
    mount.appendChild(renderer.domElement)
    renderer.domElement.style.display = 'block'
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(0, 0, 0)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.maxPolarAngle = Math.PI * 0.46
    controls.minDistance = 8
    controls.maxDistance = 110
    controls.zoomToCursor = true

    scene.add(new THREE.HemisphereLight('#ffe8c0', '#2a1c10', 1.25))
    // Environment reflections: the ripped GLBs carry empty pbrMetallicRoughness
    // (glTF default metalness=1), which renders black without an env map.
    const pmrem = new THREE.PMREMGenerator(renderer)
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.25
    const sun = new THREE.DirectionalLight('#fff2d8', 2.8)
    sun.position.set(28, 52, 20)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.left = -40
    sun.shadow.camera.right = 40
    sun.shadow.camera.top = 40
    sun.shadow.camera.bottom = -40
    sun.shadow.camera.far = 140
    scene.add(sun)
    const rim = new THREE.DirectionalLight('#7cc8ea', 0.5)
    rim.position.set(-30, 20, -30)
    scene.add(rim)

    // Table: 48" x 48", world origin at table centre, +x east, +z south.
    const tableTop = new THREE.Mesh(
      new THREE.BoxGeometry(TABLE_IN, 1, TABLE_IN),
      new THREE.MeshStandardMaterial({ color: '#4a3520', roughness: 0.85, metalness: 0.05 }),
    )
    tableTop.position.y = -0.5
    tableTop.receiveShadow = true
    scene.add(tableTop)
    const grid = new THREE.GridHelper(TABLE_IN, TABLE_IN, new THREE.Color('#8a6f45'), new THREE.Color('#5d4a2f'))
    grid.position.y = 0.02
    ;(grid.material as THREE.Material).transparent = true
    ;(grid.material as THREE.Material).opacity = 0.35
    scene.add(grid)

    // Deployment zones (8" strips along each player's edge).
    const zoneMat = (color: string) =>
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.13, depthWrite: false })
    const southZone = new THREE.Mesh(new THREE.PlaneGeometry(TABLE_IN, 8), zoneMat(PLAYER_COLORS[0]))
    southZone.rotation.x = -Math.PI / 2
    southZone.position.set(0, 0.03, TABLE_IN / 2 - 4)
    scene.add(southZone)
    const northZone = new THREE.Mesh(new THREE.PlaneGeometry(TABLE_IN, 8), zoneMat(PLAYER_COLORS[1]))
    northZone.rotation.x = -Math.PI / 2
    northZone.position.set(0, 0.03, -TABLE_IN / 2 + 4)
    scene.add(northZone)

    // Invisible ground plane for raycasting (table coords 0..48).
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(TABLE_IN, TABLE_IN), new THREE.MeshBasicMaterial({ visible: false }))
    ground.rotation.x = -Math.PI / 2
    ground.name = 'ground'
    scene.add(ground)

    // Selection ring + control-range ring + measurement line.
    const selRing = new THREE.Mesh(
      new THREE.RingGeometry(0.94, 1.06, 48),
      new THREE.MeshBasicMaterial({ color: '#f3dc9a', transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }),
    )
    selRing.rotation.x = -Math.PI / 2
    selRing.position.y = 0.06
    selRing.visible = false
    scene.add(selRing)

    const ctrlRing = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(
        Array.from({ length: 96 }, (_, i) => {
          const a = (i / 96) * Math.PI * 2
          return new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
        }),
      ),
      new THREE.LineBasicMaterial({ color: '#7cc8ea', transparent: true, opacity: 0.55 }),
    )
    ctrlRing.position.y = 0.05
    ctrlRing.visible = false
    scene.add(ctrlRing)

    const measureGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()])
    const measureLine = new THREE.Line(measureGeo, new THREE.LineBasicMaterial({ color: '#f3dc9a' }))
    measureLine.visible = false
    measureLine.position.y = 0.12
    scene.add(measureLine)

    // Model loading (cached per unit key).
    const loader = new GLTFLoader()
    loader.setMeshoptDecoder(MeshoptDecoder)
    const texLoader = new THREE.TextureLoader()
    const modelCache = new Map<string, Promise<{ scene: THREE.Group; scale: number; yOff: number }>>()
    const texCache = new Map<string, THREE.Texture>()

    function loadTexture(url: string | null, srgb: boolean): THREE.Texture | null {
      if (!url) return null
      const key = `${url}|${srgb ? 's' : 'l'}`
      const hit = texCache.get(key)
      if (hit) return hit
      const tex = texLoader.load(asset(url))
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping
      tex.anisotropy = 4
      texCache.set(key, tex)
      return tex
    }

    function loadModel(def: UnitDef) {
      const key = def.key
      const hit = modelCache.get(key)
      if (hit) return hit
      const p = (async () => {
        const gltf = await loader.loadAsync(asset(def.model.glb ?? ''))
        const scene = gltf.scene
        const box = new THREE.Box3().setFromObject(scene)
        const size = new THREE.Vector3()
        box.getSize(size)
        const baseDiam = baseRadiusIn(def) * 2
        const foot = Math.max(size.x, size.z, 0.001)
        const scale = (baseDiam * 0.95) / foot
        return { scene, scale, yOff: -box.min.y * scale }
      })()
      modelCache.set(key, p)
      return p
    }

    const instances = new Map<string, Instance>()

    function makeInstance(u: PlacedUnit, def: UnitDef): Instance {
      const group = new THREE.Group()
      group.userData.unitId = u.id
      const r = baseRadiusIn(def)
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(r, r * 1.04, 0.16, 40),
        new THREE.MeshStandardMaterial({ color: '#17120d', roughness: 0.6, metalness: 0.2 }),
      )
      base.position.y = 0.08
      base.receiveShadow = true
      base.castShadow = true
      group.add(base)
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(r * 0.82, r * 0.97, 40),
        new THREE.MeshBasicMaterial({ color: PLAYER_COLORS[u.player], side: THREE.DoubleSide, depthWrite: false }),
      )
      ring.rotation.x = -Math.PI / 2
      ring.position.y = 0.165
      group.add(ring)
      const pips: THREE.Mesh[] = []
      const pipMat = new THREE.MeshBasicMaterial({ color: '#ffab4d' })
      for (let i = 0; i < 4; i++) {
        const pip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 10), pipMat)
        pip.position.set(-r * 0.55 + i * r * 0.36, 0.3, r * 0.78)
        pip.visible = false
        group.add(pip)
        pips.push(pip)
      }
      const inst: Instance = {
        group, model: null, focusPips: pips, ring, unitKey: def.key,
        phase: Math.random() * Math.PI * 2, lungeT: -1, lastAttackNonce: 0,
        modelBaseY: 0.1, baseX: 0, baseZ: 0, facing: 0,
      }
      loadModel(def)
        .then(({ scene, scale, yOff }) => {
          const clone = SkeletonUtils.clone(scene) as THREE.Group
          clone.scale.setScalar(scale)
          clone.position.y = 0.1 + yOff
          const diffuse = loadTexture(def.model.diffuse, true)
          const normal = loadTexture(def.model.normal, false)
          const emissive = loadTexture(def.model.emissive, true)
          clone.traverse((o) => {
            const mesh = o as THREE.Mesh
            if (!mesh.isMesh) return
            mesh.castShadow = true
            mesh.receiveShadow = false
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
            const mapped = mats.map((m) => {
              const mat = (m as THREE.MeshStandardMaterial).clone()
              if (diffuse) {
                mat.map = diffuse
                mat.color.set('#ffffff')
              } else {
                mat.color.set('#a5947c')
              }
              // Painted-metal tabletop look: override the GLB's default metalness=1.
              mat.metalness = 0.25
              mat.roughness = 0.72
              // GLTFLoader auto-enables vertexColors because these GLBs carry
              // COLOR_0, whose values (from the UE export) multiply the diffuse
              // to black. Force it off: colour comes from the diffuse map.
              mat.vertexColors = false
              // UE->glTF winding/normals come out inverted for three.js front-face
              // lighting (models render black otherwise); DoubleSide flips
              // normals for back faces in the shader and fixes lighting.
              mat.side = THREE.DoubleSide
              if (normal) mat.normalMap = normal
              if (emissive) {
                mat.emissiveMap = emissive
                mat.emissive.set('#ffffff')
                mat.emissiveIntensity = 0.4
              }
              mat.needsUpdate = true
              return mat
            })
            mesh.material = Array.isArray(mesh.material) ? mapped : mapped[0]
          })
          inst.model = clone
          inst.modelBaseY = clone.position.y
          group.add(clone)
          sync()
        })
        .catch((e) => console.warn('model load failed', def.key, e))
      scene.add(group)
      return inst
    }

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    const toTable = (wx: number, wz: number) => ({ x: wx + TABLE_IN / 2, z: wz + TABLE_IN / 2 })

    function castAt(ev: PointerEvent) {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      return raycaster
    }

    function unitFromObject(o: THREE.Object3D | null): string | null {
      let cur: THREE.Object3D | null = o
      while (cur) {
        if (cur.userData.unitId) return cur.userData.unitId as string
        cur = cur.parent
      }
      return null
    }

    function groundPoint(ev: PointerEvent): { x: number; z: number } | null {
      const rc = castAt(ev)
      const hits = rc.intersectObject(ground)
      if (!hits.length) return null
      const t = toTable(hits[0].point.x, hits[0].point.z)
      return { x: Math.round(t.x * 10) / 10, z: Math.round(t.z * 10) / 10 }
    }

    let downPos: { x: number; y: number } | null = null
    const onDown = (ev: PointerEvent) => {
      downPos = { x: ev.clientX, y: ev.clientY }
    }
    const onUp = (ev: PointerEvent) => {
      if (!downPos) return
      const moved = Math.hypot(ev.clientX - downPos.x, ev.clientY - downPos.y)
      downPos = null
      if (moved > 6) return
      const p = propsRef.current
      const rc = castAt(ev)
      const groups = [...instances.values()].map((i) => i.group)
      const hits = rc.intersectObjects(groups, true)
      if (hits.length) {
        const id = unitFromObject(hits[0].object)
        if (id) {
          p.onSelect(id)
          return
        }
      }
      const g = groundPoint(ev)
      if (g) p.onGroundClick(g.x, g.z)
    }
    const onMove = (ev: PointerEvent) => {
      const p = propsRef.current
      if (!p.measureFromId) return
      const u = p.state.units.find((x) => x.id === p.measureFromId)
      const g = groundPoint(ev)
      if (!u || u.x === null || u.z === null || !g) {
        measureLine.visible = false
        p.onMeasure(null)
        return
      }
      const pos = measureGeo.attributes.position as THREE.BufferAttribute
      pos.setXYZ(0, u.x - TABLE_IN / 2, 0, u.z - TABLE_IN / 2)
      pos.setXYZ(1, g.x - TABLE_IN / 2, 0, g.z - TABLE_IN / 2)
      pos.needsUpdate = true
      const d = Math.hypot(g.x - u.x, g.z - u.z)
      const over = p.measureMaxIn !== null && d > p.measureMaxIn + 0.001
      ;(measureLine.material as THREE.LineBasicMaterial).color.set(over ? '#e8742a' : '#f3dc9a')
      measureLine.visible = true
      p.onMeasure(d)
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)
    renderer.domElement.addEventListener('pointermove', onMove)

    function sync() {
      const p = propsRef.current
      const alive = new Set<string>()
      for (const u of p.state.units) {
        if (u.x === null || u.z === null) continue
        alive.add(u.id)
        let inst = instances.get(u.id)
        if (!inst) {
          inst = makeInstance(u, unitDef(roster, u.unitKey))
          instances.set(u.id, inst)
        }
        inst.baseX = u.x - TABLE_IN / 2
        inst.baseZ = u.z - TABLE_IN / 2
        inst.facing = u.facing
        inst.group.position.set(inst.baseX, 0, inst.baseZ)
        inst.group.rotation.set(u.destroyed ? 1.25 : 0, u.facing, 0)
        inst.focusPips.forEach((pip, i) => {
          pip.visible = !u.destroyed && i < u.focus
        })
        // ring scales with base; colour signals spent/destroyed state
        const mat = inst.ring.material as THREE.MeshBasicMaterial
        mat.color.set(u.destroyed ? '#8a2219' : u.spent ? '#6a6157' : PLAYER_COLORS[u.player])
      }
      for (const [id, inst] of [...instances]) {
        if (!alive.has(id)) {
          scene.remove(inst.group)
          instances.delete(id)
        }
      }
      // selection + control rings
      const sel = p.selectedId ? p.state.units.find((x) => x.id === p.selectedId) : undefined
      if (sel && sel.x !== null && sel.z !== null) {
        const def = unitDef(roster, sel.unitKey)
        const r = baseRadiusIn(def)
        selRing.visible = true
        selRing.position.x = sel.x - TABLE_IN / 2
        selRing.position.z = sel.z - TABLE_IN / 2
        selRing.scale.setScalar(r)
        if (def.type === 'warcaster' && def.ctrl) {
          ctrlRing.visible = true
          ctrlRing.position.x = sel.x - TABLE_IN / 2
          ctrlRing.position.z = sel.z - TABLE_IN / 2
          ctrlRing.scale.setScalar(def.ctrl + r)
        } else {
          ctrlRing.visible = false
        }
      } else {
        selRing.visible = false
        ctrlRing.visible = false
      }
    }

    function setFlip(flip: boolean) {
      camera.position.set(0, 34, flip ? -56 : 56)
      controls.target.set(0, 0, 0)
      controls.update()
    }

    apiRef.current = { sync, setFlip }

    const ro = new ResizeObserver(() => {
      const w = mount.clientWidth || 1
      const h = mount.clientHeight || 1
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    })
    ro.observe(mount)
    ro.disconnect()
    ro.observe(mount)

    let raf = 0
    let lastNow = performance.now()
    const tick = () => {
      raf = requestAnimationFrame(tick)
      controls.update()
      const now = performance.now()
      const dt = Math.min(0.05, (now - lastNow) / 1000)
      lastNow = now
      const t = now / 1000
      selRing.material.opacity = 0.75 + Math.sin(t * 3) * 0.2
      // Procedural animation (true skeletal clips could not be retargeted onto
      // these GLB skeletons — see docs/rules/warmachine-mkiv/README.md):
      // gentle idle bob/sway, plus a short attack lunge when an attack resolves.
      const sig = propsRef.current.attackAnim
      for (const [unitId, inst] of instances) {
        if (!inst.model) continue
        if (sig && sig.unitId === unitId && sig.nonce !== inst.lastAttackNonce) {
          inst.lastAttackNonce = sig.nonce
          inst.lungeT = 0
        }
        const destroyed = inst.group.rotation.x > 1
        if (!destroyed) {
          inst.model.position.y = inst.modelBaseY + Math.sin(t * 1.5 + inst.phase) * 0.02
          inst.model.rotation.z = Math.sin(t * 0.8 + inst.phase) * 0.012
          inst.model.rotation.x = Math.sin(t * 1.1 + inst.phase * 1.7) * 0.008
        }
        if (inst.lungeT >= 0) {
          inst.lungeT += dt
          const k = inst.lungeT / 0.5
          if (k >= 1) {
            inst.lungeT = -1
            inst.group.position.set(inst.baseX, 0, inst.baseZ)
            if (!destroyed) inst.model.rotation.x = 0
          } else {
            const s = Math.sin(k * Math.PI)
            const dx = Math.sin(inst.facing)
            const dz = Math.cos(inst.facing)
            inst.group.position.set(inst.baseX + dx * s * 0.35, 0, inst.baseZ + dz * s * 0.35)
            if (!destroyed) inst.model.rotation.x = s * 0.16
          }
        }
      }
      renderer.render(scene, camera)
    }
    tick()
    sync()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('pointermove', onMove)
      controls.dispose()
      renderer.dispose()
      mount.removeChild(renderer.domElement)
      apiRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    apiRef.current?.sync()
  }, [props.state, props.selectedId])

  useEffect(() => {
    apiRef.current?.setFlip(props.flip)
  }, [props.flip])

  return <div ref={mountRef} className="battle-table-mount" />
}
