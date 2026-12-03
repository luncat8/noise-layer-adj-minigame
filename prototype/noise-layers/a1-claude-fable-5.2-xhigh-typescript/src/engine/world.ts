import { generate, rng, SPAN, TILE, type Gen, type Holes, type Mode } from './noise'

export const MAX_LAYERS = 6
export const MAX_SPEED = 64
/** Arrow colour per layer id. */
export const HUES = ['#ff9b6a', '#ffd66b', '#5fe0c3', '#72b0ff', '#c79bff', '#ff86c2']

export interface Layer {
  id: number
  /** The tile itself. The editor paints straight onto it. */
  canvas: HTMLCanvasElement
  gen: Gen
  angle: number
  speed: number
  opacity: number
  scale: number
  visible: boolean
  ox: number
  oy: number
  /** Hidden heading this layer has to drift along. */
  secret: number
  /** Phase error: a lagged copy of (heading - secret heading). */
  ex: number
  ey: number
  /** 0..1, how coherently this layer carries the word. */
  coh: number
  /** Beat phase. Advances at a rate proportional to the error. */
  phase: number
  /** Needs a GPU upload. */
  dirty: boolean
}

export interface World {
  layers: Layer[]
  pal: number
  name: string
  bg: string
  ink: string
  fade: number
  shadow: number
  text: string
  custom: boolean
  /** Lock tolerance in degrees. */
  tol: number
  rate: number
  solve: null | { t: number; from: number[] }
  lock: number
}

interface Palette {
  name: string
  bg: string
  ink: string
  light?: boolean
  mode?: Mode
  /** Duotone pairs, top layer first. */
  cols: [string, string][]
}

const PALETTES: Palette[] = [
  {
    name: 'Abyss',
    bg: '#03111c',
    ink: '#ff8552',
    cols: [['#bdeff2', '#6fd3d8'], ['#2aa5b8', '#1c7c99'], ['#15607f', '#0f4466'], ['#0c3350', '#082338']],
  },
  {
    name: 'Ember',
    bg: '#140705',
    ink: '#2ec4b6',
    cols: [['#ffd08a', '#ff9d4d'], ['#f2643a', '#c9402a'], ['#8f2a20', '#5e1a17'], ['#3d1512', '#2a0e0c']],
  },
  {
    name: 'Moss',
    bg: '#07130c',
    ink: '#ff6f91',
    cols: [['#d9f0a3', '#a8d672'], ['#5fae57', '#3d8b4a'], ['#266b45', '#1a4d38'], ['#123a2c', '#0c261e']],
  },
  {
    name: 'Paper',
    bg: '#f3ecdf',
    ink: '#22335c',
    light: true,
    cols: [['#ffffff', '#f1e6d3'], ['#e9c9a0', '#dba878'], ['#c9805a', '#b5654a'], ['#7d8f8a', '#5f7772']],
  },
  {
    name: 'Dusk',
    bg: '#120a24',
    ink: '#2bd4c2',
    cols: [['#ffc7a8', '#ff8fa3'], ['#d65f9c', '#a843a0'], ['#6d3aa0', '#4a2c85'], ['#2c1f5c', '#1d1442']],
  },
  {
    name: 'Glacier',
    bg: '#e6eef2',
    ink: '#ff6b3d',
    light: true,
    cols: [['#ffffff', '#e3f1f7'], ['#b4d8e8', '#8cc0d8'], ['#5f9fc0', '#3f7fa6'], ['#2f5f85', '#234a6b']],
  },
  {
    name: 'Dune',
    bg: '#1c1410',
    ink: '#22b8a7',
    cols: [['#f2ddb6', '#e0bf8a'], ['#c99a62', '#b07f4c'], ['#7f5a3a', '#62442d'], ['#3d2b1f', '#2b1e16']],
  },
  {
    name: 'Ash',
    bg: '#0b0b0d',
    ink: '#ff5a36',
    cols: [['#f2f2f2', '#bdbdbd'], ['#9a9a9a', '#747474'], ['#5a5a5e', '#434347'], ['#2e2e32', '#1f1f23']],
  },
  {
    name: 'Prism',
    bg: '#06060a',
    ink: '#ffffff',
    mode: 'rgb',
    cols: [['#ffffff', '#cccccc'], ['#bbbbbb', '#888888'], ['#777777', '#555555'], ['#444444', '#222222']],
  },
]

const WORDS = ['BREATHE', 'STILL', 'DRIFT', 'HERE', 'NOW', 'LET GO', 'FLOW', 'QUIET', 'OPEN', 'SLOW', 'CALM', 'LISTEN', 'SOFT', 'AWAKE', 'ENOUGH']

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

export const randomWord = () => WORDS[(Math.random() * WORDS.length) | 0]

/** Regenerate a layer's tile from its generator settings. */
export function paint(l: Layer) {
  l.canvas.getContext('2d')!.putImageData(generate(l.gen), 0, 0)
  l.dirty = true
}

/** Generator settings that look good at depth k of n (0 = top). */
function recipe(r: () => number, pal: Palette, k: number, n: number): Gen {
  const f = n > 1 ? k / (n - 1) : 0
  const pick = <T>(a: T[]) => a[(r() * a.length) | 0]
  const col = pal.cols[Math.min(pal.cols.length - 1, Math.round(f * (pal.cols.length - 1)))]
  // Open, lacy shapes on top; calmer, fuller ones underneath.
  const holes: Holes =
    f < 0.2
      ? pick<Holes>(['cells', 'veins', 'bands', 'blobs'])
      : f < 0.8
        ? pick<Holes>(['blobs', 'blobs', 'dots', 'cells', 'bands'])
        : pick<Holes>(['blobs', 'dots', 'blobs'])
  const base = { cells: 0.66, veins: 0.76, bands: 0.52, blobs: 0.58, dots: 0.5, none: 0 }[holes]
  return {
    seed: (r() * 1e9) | 0,
    mode: pal.mode ?? 'duo',
    slope: pal.mode === 'rgb' ? 2 + r() * 0.8 : 1.2 + r() * 1.4,
    smooth: r() * 0.25,
    dist: pal.mode === 'rgb' ? 'uniform' : pick(['uniform', 'uniform', 'ridged', 'gauss', 'terrace']),
    contrast: 0.9 + r() * 0.3,
    a: col[0],
    b: col[1],
    holes,
    amount: base - f * 0.14 + (r() - 0.5) * 0.08,
    hslope: holes === 'blobs' ? r() * 1.6 : 0.6 + r() * 1.2,
    hsize: 0.5 + r() * 0.3,
    edge: 0,
    rim: pal.light ? 0.2 : 0.4,
  }
}

function makeLayer(id: number, gen: Gen, angle: number, speed: number, scale: number, secret: number): Layer {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = TILE
  const l: Layer = {
    id, canvas, gen, angle, speed, scale, secret,
    opacity: 1, visible: true, ox: 0, oy: 0, ex: 1, ey: 1, coh: 0, phase: 0, dirty: true,
  }
  paint(l)
  return l
}

/** A fresh, good-looking scene with a new hidden word and new secret headings. */
export function newScene(prev?: World): World {
  const r = rng((Math.random() * 2 ** 31) | 0)
  let pi = (r() * PALETTES.length) | 0
  if (prev && pi === prev.pal) pi = (pi + 1) % PALETTES.length
  const pal = PALETTES[pi]
  const n = 4
  const heading = r() * 6.2832
  const layers = Array.from({ length: n }, (_, k) => {
    const f = k / (n - 1)
    const angle = heading + (r() - 0.5) * 2.4
    return makeLayer(
      k,
      recipe(r, pal, k, n),
      angle,
      (38 - 28 * f) * (0.8 + r() * 0.45),
      (1.7 - 0.9 * f) * (0.9 + r() * 0.25),
      angle + 0.9 + r() * 4.4, // always starts well away from the answer
    )
  })
  let text = WORDS[(r() * WORDS.length) | 0]
  if (prev && !prev.custom && text === prev.text) text = WORDS[(WORDS.indexOf(text) + 1) % WORDS.length]
  return {
    layers,
    pal: pi,
    name: pal.name,
    bg: pal.bg,
    ink: pal.ink,
    fade: 0.3,
    shadow: pal.light ? 0.22 : 0.4,
    text: prev?.custom ? prev.text : text,
    custom: !!prev?.custom,
    tol: prev?.tol ?? 8,
    rate: prev?.rate || 1,
    solve: null,
    lock: 0,
  }
}

export function addLayer(w: World) {
  if (w.layers.length >= MAX_LAYERS) return
  const r = rng((Math.random() * 2 ** 31) | 0)
  let id = 0
  while (w.layers.some((l) => l.id === id)) id++
  const k = w.layers.length
  const angle = r() * 6.2832
  w.layers.push(makeLayer(id, recipe(r, PALETTES[w.pal], k, k + 1), angle, 8 + r() * 14, 0.6 + r() * 0.3, angle + 0.9 + r() * 4.4))
}

/** Sweep every arrow round to its secret heading, one layer after another. */
export function solve(w: World) {
  w.solve = { t: 0, from: w.layers.map((l) => l.angle) }
}

export function step(w: World, dt: number) {
  if (w.solve) {
    const s = w.solve
    s.t += dt
    let done = true
    w.layers.forEach((l, i) => {
      const u = clamp01((s.t - i * 0.3) / 1.6)
      if (u < 1) done = false
      const e = u * u * (3 - 2 * u)
      const from = s.from[i] ?? l.angle
      l.angle = from + Math.atan2(Math.sin(l.secret - from), Math.cos(l.secret - from)) * e
      l.speed = Math.max(l.speed, 14 * e)
    })
    if (done) w.solve = null
  }

  const tol = (w.tol * Math.PI) / 180
  const k = 1 - Math.exp(-dt / 0.25)
  let sum = 0
  let count = 0
  for (const l of w.layers) {
    const period = SPAN * l.scale
    const v = l.speed * w.rate * dt
    l.ox = (((l.ox + Math.cos(l.angle) * v) % period) + period) % period
    l.oy = (((l.oy + Math.sin(l.angle) * v) % period) + period) % period

    // Phase-locked loop, loosely: the error settles on a value proportional to
    // the heading mismatch and only drains away once the layer is on course.
    l.ex += (Math.cos(l.angle) - Math.cos(l.secret) - l.ex) * k
    l.ey += (Math.sin(l.angle) - Math.sin(l.secret) - l.ey) * k
    const e = Math.hypot(l.ex, l.ey) // ~ mismatch in radians when small
    l.coh = Math.exp(-((e / tol) ** 2)) * clamp01((l.speed - 2) / 8)
    l.phase = (l.phase + e * 40 * dt) % 6.2831853
    if (l.visible) {
      sum += l.coh
      count++
    }
  }
  w.lock = count ? sum / count : 0
}
