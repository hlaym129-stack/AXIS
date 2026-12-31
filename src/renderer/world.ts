import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { colors } from '../shared/types'

export type Orbiter = {
  key: string
  x: number
  y: number
  color: number
  state: string
  lit: boolean
  size: number
  angle: number
  center?: boolean
  linked?: boolean
}
const tau = Math.PI * 2
function shell(parent: T.Object3D, geom: T.BufferGeometry, material: T.Material, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(geom, material)
  mesh.position.set(x, y, z)
  parent.add(mesh)
  return mesh
}
function standard(color: T.ColorRepresentation, metalness = 0.4, roughness = 0.36) {
  return new T.MeshStandardMaterial({ color, roughness, metalness })
}
function basic(color: T.ColorRepresentation, opacity = 1) {
  return new T.MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 1,
    side: T.DoubleSide,
  })
}
function lightMap() {
  const c = document.createElement('canvas')
  c.width = c.height = 96
  const ctx = c.getContext('2d')!,
    grad = ctx.createRadialGradient(48, 48, 0, 48, 48, 48)
  for (const [pos, val] of [
    [0, 1],
    [0.15, 0.68],
    [0.36, 0.3],
    [0.6, 0.09],
    [1, 0],
  ])
    grad.addColorStop(pos, 'rgba(255,255,255,' + val + ')')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 96, 96)
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  return tex
}
function lamp(
  parent: T.Object3D,
  map: T.Texture,
  color: T.ColorRepresentation,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  power: number,
) {
  const mat = new T.SpriteMaterial({
    map,
    color,
    opacity: power,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  })
  const obj = new T.Sprite(mat)
  obj.scale.set(w, h, 1)
  obj.position.set(x, y, z)
  parent.add(obj)
  return obj
}
function torus(
  parent: T.Object3D,
  r: number,
  h: number,
  thick: number,
  mat: T.Material,
  fraction = 1,
  start = 0,
) {
  const obj = shell(parent, new T.TorusGeometry(r, thick, 6, 96, fraction * tau), mat, 0, h)
  obj.rotation.x = -Math.PI / 2
  obj.rotation.z = start
  return obj
}
function sphere(
  parent: T.Object3D,
  mat: T.Material,
  r: number,
  x: number,
  y: number,
  z: number,
  w = 1,
  h = 1,
  d = 1,
) {
  const obj = shell(parent, new T.SphereGeometry(r, 40, 26), mat, x, y, z)
  obj.scale.set(w, h, d)
  return obj
}
function disk(parent: T.Object3D, top: number, base: number, height: number, y: number, mat: T.Material) {
  return shell(parent, new T.CylinderGeometry(top, base, height, 80), mat, 0, y)
}
function platform(parent: T.Group, c: T.Color, light: T.Texture, core = false) {
  const metal = standard('#293f60', 0.82, 0.29),
    dark = standard('#111c35', 0.69, 0.3)
  const color = basic(c, 0.95)
  const edge = basic(c, 0.38)
  const top = standard(new T.Color('#101e35').lerp(c, 0.055), 0.62, 0.36)
  disk(parent, 62, 48, 11, -10, dark)
  disk(parent, 66, 61, 5, -5, metal)
  disk(parent, 65, 65, 3, -2, dark)
  disk(parent, 65, 63.5, 3, 0, top)
  torus(parent, 64, 1.25, 0.7, edge)
  torus(parent, 65.5, -3.25, 0.95, color)
  torus(parent, 55.5, -12, 0.6, edge)
  torus(parent, 56, 1.8, 0.4, edge)
  torus(parent, 42, 2, 0.58, color)
  torus(parent, 37, 1.88, 0.38, edge)
  const c1 = lamp(parent, light, c, 0, -12, 20, 206, 75, 0.35)
  lamp(parent, light, c, 0, 5, 14, 130, 50, 0.4)
  disk(parent, 41, 41, 0.38, 1.88, basic(c, 0.1))
  const spinner = new T.Group()
  parent.add(spinner)
  for (let i = 0; i < 4; i++) {
    torus(spinner, 60, 2, 0.7, color, 0.113, (tau * i) / 4)
    torus(spinner, 49, 2.15, 1.2, edge, 0.037, (tau * i) / 4 + 0.38)
    const theta = (tau * i) / 4 + 0.24
    const x = 61 * Math.cos(theta),
      z = 61 * Math.sin(theta)
    sphere(spinner, basic(0xe1fffa), 1.35, x, 2.1, z)
    lamp(spinner, light, c, x, 2.8, z, 16, 16, 0.9)
  }
  if (core) {
    torus(parent, 74.5, 1, 0.5, edge)
    torus(parent, 80, 1, 0.35, edge)
    for (let i = 0; i < 3; i++) torus(spinner, 74.3, 1, 0.95, color, 0.07, ((Math.PI * 2) / 3) * i)
  }
  for (let i = 0; i < 3; i++) lamp(parent, light, c, (i - 1) * 26, -3, 64 - i * 1.5, 42, 11, 0.26)
  return { spinner, c1 }
}
const profiles = [
  [1, 1, 0.96],
  [1.09, 0.9, 0.9],
  [0.98, 0.98, 0.92],
  [1, 0.9, 1],
  [1, 1.01, 0.99],
]
function makeRobot(group: T.Group, id: number, c: T.Color, light: T.Texture) {
  const n = id % 5,
    [sx, sy, sz] = profiles[n],
    bot = new T.Group()
  group.add(bot)
  const ceramic = standard(new T.Color('#e8f3ff').lerp(c, 0.2), 0.18, 0.26)
  const detail = standard('#455878', 0.82, 0.24)
  const lacquer = standard(c, 0.37, 0.23)
  const dark = standard('#112137', 0.28, 0.14)
  const white = basic(new T.Color(c).lerp(new T.Color('white'), 0.65))
  const led = basic(c)
  const visor = new T.MeshPhysicalMaterial({
    color: '#061020',
    metalness: 0.16,
    roughness: 0.23,
    clearcoat: 0.87,
    envMapIntensity: 0.32,
  })
  if (n === 0 || n === 2 || n === 4) {
    sphere(bot, ceramic, 30, 0, 0, 0, 1.04, 1, 0.97)
    torus(bot, 29.5, -4, 0.85, detail)
    torus(bot, 29.3, -5, 0.4, led)
  } else {
    shell(bot, new RoundedBoxGeometry(59, 53, 49, 6, n === 1 ? 18 : 12), ceramic)
    shell(bot, new RoundedBoxGeometry(60, 8, 46, 6, 4), detail, 0, 0, -2)
  }
  const face = new T.Group()
  bot.add(face)
  face.rotation.x = -0.18
  if (n === 2) face.rotation.z = -0.06
  // A curved faceplate, thinner inset than the colored surround.
  shell(face, new RoundedBoxGeometry(55.6, 36, 21, 8, 11), detail, 0, 1, 14)
  shell(face, new RoundedBoxGeometry(54.4, 34.2, 21, 8, 10.5), visor, 0, 1.5, 15.2)
  const eyes: T.Mesh[] = []
  for (const side of [-1, 1]) {
    const eye = shell(
      face,
      new RoundedBoxGeometry(n === 4 ? 6 : 5.1, n === 3 ? 9 : 12, 2.2, 5, 1.1),
      led,
      side * 10.5,
      1.4,
      26.9,
    )
    eye.rotation.z = n === 2 ? side * 0.13 : 0
    eyes.push(eye)
    lamp(face, light, c, side * 10.5, 1.7, 28, 21, 24, 0.45)
    sphere(face, white, 0.92, side * 10.5 - 0.55, 4.3, 28.2)
    const mod = new T.Group()
    bot.add(mod)
    mod.position.set(side * 28, -0.5, -1)
    if (n === 2 || n === 1) {
      shell(mod, new RoundedBoxGeometry(9, 21, 15, 5, 4), detail)
      shell(mod, new RoundedBoxGeometry(6, 16, 14, 4, 3), lacquer, side * 3.8, 0, 0)
      shell(mod, new RoundedBoxGeometry(2, 10, 6, 4, 1), led, side * 6.7, 0, 0)
    } else {
      sphere(mod, detail, 8, side, 0, 0, 0.78, 1.34, 1)
      sphere(mod, lacquer, 6, side * 4.8, 0, 0, 0.55, 1.28, 1)
    }
  }
  // Different silhouettes are intentional, the chin light stays consistent.
  if (n === 0 || n === 3) {
    const x = n === 0 ? 8 : -12
    const rod = shell(bot, new T.CylinderGeometry(0.88, 1.5, 12, 10), detail, x, 30, -3)
    rod.rotation.z = x > 0 ? -0.15 : 0.15
    sphere(bot, led, 3.3, x + (x > 0 ? 1 : -1), 36, -3)
    lamp(bot, light, c, x, 36, -3, 21, 21, 0.7)
  } else if (n === 1 || n === 4) {
    for (const k of [-1, 1]) {
      const horn = shell(bot, new RoundedBoxGeometry(8, 16, 9, 4, 4), lacquer, 18 * k, 23, -3)
      horn.rotation.z = k * -0.26
    }
  } else {
    const band = torus(bot, 28.3, 12, 1.4, detail)
    band.rotation.z = 0
    torus(bot, 27.4, 13.6, 0.65, led)
  }
  const chin = shell(bot, new RoundedBoxGeometry(11, 3, 4, 4, 1.45), lacquer, 0, -16, 22)
  chin.rotation.x = 0.24
  shell(bot, new RoundedBoxGeometry(7, 1.3, 3, 4, 0.6), white, 0, -16, 23.2)
  const under = new T.Group()
  bot.add(under)
  under.position.y = -25
  disk(under, 14, 10, 5, -3, dark)
  torus(under, 9, -5.4, 1.2, led)
  lamp(under, light, c, 0, -8, 0, 49, 28, 0.9)
  bot.scale.set(sx, sy, sz)
  return { bot, eyes }
}

export function createWorld(el: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({
    canvas: el,
    alpha: true,
    antialias: true,
    stencil: false,
    powerPreference: 'low-power',
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setClearColor(0x000000, 0)
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 8200)
  const pmrem = new T.PMREMGenerator(renderer),
    room = new RoomEnvironment(),
    env = pmrem.fromScene(room, 0.026)
  scene.environment = env.texture
  scene.environmentIntensity = 0.63
  room.dispose()
  pmrem.dispose()
  const hem = new T.HemisphereLight('#e4f6ff', '#236ab1', 0.76)
  const key = new T.DirectionalLight('#fffaf1', 1.62)
  key.position.set(-3, 7, 4)
  const rim = new T.DirectionalLight('#64e9ff', 2.78)
  rim.position.set(1, 2, -4)
  scene.add(hem, key, rim)
  const pitch = 0.51
  camera.position.set(0, 3400 * Math.sin(pitch), 3400 * Math.cos(pitch))
  camera.lookAt(0, 0, 0)
  const light = lightMap()
  const logo = new T.TextureLoader().load('assets/axis.svg')
  logo.colorSpace = T.SRGBColorSpace
  const icons = new Map<string, ReturnType<typeof generate>>()
  function generate(d: Orbiter) {
    const group = new T.Group()
    scene.add(group)
    const color = new T.Color(colors[d.color % colors.length])
    if (d.state === 'archived' || d.state === 'offline') color.lerp(new T.Color('#43506d'), 0.72)
    const pedestal = platform(group, color, light, d.center)
    const orb = d.center ? null : makeRobot(group, d.color, color, light)
    const badge = d.center
      ? new T.Sprite(new T.SpriteMaterial({ map: logo, transparent: true, depthWrite: false }))
      : undefined
    if (badge) {
      group.add(badge)
      badge.position.set(0, 43, 0)
      badge.scale.set(48, 48, 1)
      lamp(group, light, color, 0, 41, -7, 134, 134, 0.45)
      const wall = new T.Mesh(new T.CylinderGeometry(14, 36, 32, 48, 1, true), basic(color, 0.08))
      wall.position.y = 19
      group.add(wall)
    }
    return { group, orb, badge, ...pedestal, d }
  }
  function dispose(obj: T.Group) {
    scene.remove(obj)
    obj.traverse((o: any) => {
      o.geometry?.dispose()
      o.material?.dispose()
    })
  }
  let frame = 0,
    then = 0,
    tick = 0,
    anim = true,
    destroyed = false,
    need = 0
  function render(now: number) {
    if (destroyed) return
    frame = requestAnimationFrame(render)
    if (document.hidden || (!anim && !need) || (!need && now - then < 42)) return
    tick = anim ? now / 1000 : 0
    then = now
    need = Math.max(0, need - 1)
    for (const { orb, badge, d, spinner, c1 } of icons.values()) {
      const muted = ['offline', 'archived', 'sleeping', 'done'].includes(d.state)
      const cycle = tick * 1.9 + d.color * 2.1
      if (orb) {
        orb.bot.rotation.order = 'YXZ'
        orb.bot.rotation.y = d.angle + (anim && !muted ? 0.07 * Math.sin(cycle * 0.27) : 0)
        orb.bot.rotation.z =
          (muted ? -0.02 : Math.sin(cycle * 0.58) * 0.04) + (d.state === 'meeting' ? 0.12 : 0)
        orb.bot.rotation.x = muted ? 0.04 : -0.24
        orb.bot.position.y = muted ? 49 : 61 + Math.sin(cycle) * 3.1
        const blink = (tick * 1.1 + d.color * 1.42) % 5.22
        for (const eye of orb.eyes)
          eye.scale.y = muted
            ? 0.18
            : anim && blink > 4.98
              ? Math.min(1, 0.14 + Math.abs(blink - 5.1) * 8.5)
              : 1
      }
      if (badge) badge.position.y = 44 + Math.sin(cycle * 0.84) * 2.5
      spinner.rotation.y = muted ? 0 : cycle * 0.12
      c1.material.opacity = (d.lit ? 0.7 : 0.38) + (muted ? -0.25 : Math.sin(cycle) * 0.075)
    }
    renderer.render(scene, camera)
  }
  logo.onUpdate = () => {
    need = 2
  }
  frame = requestAnimationFrame(render)
  return {
    update: (w: number, h: number, items: Orbiter[], motion: boolean) => {
      anim = motion
      if (
        el.width !== Math.floor(w * renderer.getPixelRatio()) ||
        el.height !== Math.floor(h * renderer.getPixelRatio())
      )
        renderer.setSize(w, h, false)
      camera.left = -w / 2
      camera.right = w / 2
      camera.top = h / 2
      camera.bottom = -h / 2
      camera.updateProjectionMatrix()
      const keep = new Set(items.map((d) => d.key))
      for (const [k, val] of icons)
        if (!keep.has(k)) {
          dispose(val.group)
          icons.delete(k)
        }
      for (const d of items) {
        let o = icons.get(d.key)
        if (o && o.d.color !== d.color) {
          dispose(o.group)
          o = undefined
        }
        if (!o) {
          o = generate(d)
          icons.set(d.key, o)
        }
        o.d = d
        o.group.position.set(d.x - w / 2, 0, (d.y - h / 2) / Math.sin(pitch))
        o.group.scale.setScalar(d.size)
      }
      need = 3
    },
    destroy: () => {
      destroyed = true
      cancelAnimationFrame(frame)
      for (const val of icons.values()) dispose(val.group)
      env.dispose()
      light.dispose()
      logo.dispose()
      renderer.dispose()
    },
  }
}
