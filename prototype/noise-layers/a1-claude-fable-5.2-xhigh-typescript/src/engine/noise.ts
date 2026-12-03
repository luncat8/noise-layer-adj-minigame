// Seamless texture synthesis.
// Noise is built in the frequency domain, so every field is periodic over the
// tile and wraps with no visible seam. Holes are cut by thresholding a second
// field, with the edge antialiased from a gradient-normalised distance.

/** Tile resolution in texels. */
export const TILE = 1024
/** Noise is synthesised at half that and upsampled before holes are cut. */
const FIELD = TILE / 2
/** Size of one tile on screen, in CSS px, at scale 1. */
export const SPAN = 512

export type Dist = 'gauss' | 'uniform' | 'bimodal' | 'ridged' | 'terrace'
export type Holes = 'none' | 'blobs' | 'veins' | 'bands' | 'cells' | 'dots'
export type Mode = 'grey' | 'rgb' | 'duo'

export interface Gen {
  seed: number
  mode: Mode
  /** Spectral exponent: -2 violet, -1 blue, 0 white, 1 pink, 2 brown. */
  slope: number
  /** 0..1 low-pass. */
  smooth: number
  dist: Dist
  contrast: number
  /** Duotone colours. */
  a: string
  b: string
  holes: Holes
  /** 0..1 fraction of the tile that is transparent. */
  amount: number
  hslope: number
  /** 0..1 feature size of the holes. */
  hsize: number
  /** Extra feather in px on top of the 1px antialiased edge. */
  edge: number
  /** -1..1 shading of the material next to a hole edge. */
  rim: number
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

export const hex = (h: string) => {
  const n = parseInt(h.slice(1), 16) || 0
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** mulberry32 */
export const rng = (seed: number) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------------------------------------------------------------- FFT

let tab: { n: number; rev: Uint32Array; c: Float32Array; s: Float32Array } | null = null

function tables(n: number) {
  if (tab && tab.n === n) return tab
  const bits = Math.log2(n)
  const rev = new Uint32Array(n)
  for (let i = 0; i < n; i++) {
    let r = 0
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
    rev[i] = r
  }
  const c = new Float32Array(n / 2)
  const s = new Float32Array(n / 2)
  for (let i = 0; i < n / 2; i++) {
    c[i] = Math.cos((2 * Math.PI * i) / n)
    s[i] = Math.sin((2 * Math.PI * i) / n)
  }
  return (tab = { n, rev, c, s })
}

function fft(re: Float32Array, im: Float32Array, n: number) {
  const { rev, c, s } = tables(n)
  for (let i = 0; i < n; i++) {
    const j = rev[i]
    if (j > i) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1
    const stride = n / size
    for (let i = 0; i < n; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += stride) {
        const p = i + j
        const q = p + half
        const tr = re[q] * c[k] - im[q] * s[k]
        const ti = re[q] * s[k] + im[q] * c[k]
        re[q] = re[p] - tr
        im[q] = im[p] - ti
        re[p] += tr
        im[p] += ti
      }
    }
  }
}

function fft2(re: Float32Array, im: Float32Array, n: number) {
  for (let y = 0; y < n; y++) fft(re.subarray(y * n, y * n + n), im.subarray(y * n, y * n + n), n)
  const cr = new Float32Array(n)
  const ci = new Float32Array(n)
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      cr[y] = re[y * n + x]
      ci[y] = im[y * n + x]
    }
    fft(cr, ci, n)
    for (let y = 0; y < n; y++) {
      re[y * n + x] = cr[y]
      im[y * n + x] = ci[y]
    }
  }
}

function unit(f: Float32Array) {
  let m = 0
  for (let i = 0; i < f.length; i++) m += f[i]
  m /= f.length
  let v = 0
  for (let i = 0; i < f.length; i++) {
    f[i] -= m
    v += f[i] * f[i]
  }
  const k = 1 / (Math.sqrt(v / f.length) || 1)
  for (let i = 0; i < f.length; i++) f[i] *= k
}

/**
 * 2x periodic Catmull-Rom upsample. Thresholding the upsampled field gives
 * hole contours with twice the edge resolution, so borders stay crisp when a
 * tile is magnified or shown on a high-DPI screen.
 */
function up2(src: Float32Array, n: number): Float32Array {
  const N = n * 2
  const m = n - 1
  const A = -0.0703125
  const B = 0.8671875
  const C = 0.2265625
  const D = -0.0234375
  const wide = new Float32Array(N * n)
  for (let y = 0; y < n; y++) {
    const r = y * n
    const o = y * N
    for (let i = 0; i < n; i++) {
      const a = src[r + ((i - 2) & m)]
      const b = src[r + ((i - 1) & m)]
      const c = src[r + i]
      const d = src[r + ((i + 1) & m)]
      wide[o + 2 * i] = a * D + b * C + c * B + d * A
      wide[o + 2 * i + 1] = b * A + c * B + d * C + src[r + ((i + 2) & m)] * D
    }
  }
  const out = new Float32Array(N * N)
  for (let j = 0; j < n; j++) {
    const a = ((j - 2) & m) * N
    const b = ((j - 1) & m) * N
    const c = j * N
    const d = ((j + 1) & m) * N
    const e = ((j + 2) & m) * N
    const o0 = 2 * j * N
    const o1 = o0 + N
    for (let x = 0; x < N; x++) {
      out[o0 + x] = wide[a + x] * D + wide[b + x] * C + wide[c + x] * B + wide[d + x] * A
      out[o1 + x] = wide[b + x] * A + wide[c + x] * B + wide[d + x] * C + wide[e + x] * D
    }
  }
  return out
}

/**
 * Power-law ("coloured") noise: amplitude ~ f^(-beta/2), optionally low-passed
 * at `cut` cycles per tile. One transform yields two independent fields, each
 * zero-mean, unit-variance and gaussian.
 */
export function spectral(n: number, beta: number, cut: number, rand: () => number): [Float32Array, Float32Array] {
  const re = new Float32Array(n * n)
  const im = new Float32Array(n * n)
  const h = n / 2
  const k = 1 / (2 * cut * cut)
  for (let y = 0; y < n; y++) {
    const fy = y < h ? y : y - n
    for (let x = 0; x < n; x++) {
      const fx = x < h ? x : x - n
      const f2 = fx * fx + fy * fy
      if (!f2) continue
      const amp = Math.pow(f2, -beta / 4) * Math.exp(-f2 * k)
      if (amp < 1e-6) continue
      const r = Math.sqrt(-2 * Math.log(1 - rand())) * amp
      const a = 6.283185307 * rand()
      re[y * n + x] = r * Math.cos(a)
      im[y * n + x] = r * Math.sin(a)
    }
  }
  fft2(re, im, n)
  unit(re)
  unit(im)
  return [re, im]
}

/** Tileable cellular noise on a jittered grid: [F1, F2 - F1]. */
function worley(n: number, g: number, rand: () => number): [Float32Array, Float32Array] {
  const px = new Float32Array(g * g)
  const py = new Float32Array(g * g)
  const cell = n / g
  for (let i = 0; i < g * g; i++) {
    px[i] = ((i % g) + 0.5 + (rand() - 0.5) * 0.9) * cell
    py[i] = (((i / g) | 0) + 0.5 + (rand() - 0.5) * 0.9) * cell
  }
  const f1 = new Float32Array(n * n)
  const f21 = new Float32Array(n * n)
  for (let y = 0; y < n; y++) {
    const cy = (y / cell) | 0
    for (let x = 0; x < n; x++) {
      const cx = (x / cell) | 0
      let a = 1e12
      let b = 1e12
      for (let j = -2; j <= 2; j++) {
        const gy = cy + j
        const wy = ((gy % g) + g) % g
        for (let i = -2; i <= 2; i++) {
          const gx = cx + i
          const wx = ((gx % g) + g) % g
          const q = wy * g + wx
          const dx = px[q] + (gx - wx) * cell - x
          const dy = py[q] + (gy - wy) * cell - y
          const d = dx * dx + dy * dy
          if (d < a) {
            b = a
            a = d
          } else if (d < b) b = d
        }
      }
      f1[y * n + x] = Math.sqrt(a)
      f21[y * n + x] = Math.sqrt(b) - Math.sqrt(a)
    }
  }
  return [f1, f21]
}

// ---------------------------------------------------------------- shaping

const cdf = (v: number) => 1 / (1 + Math.exp(-1.702 * v))

/** Map a unit gaussian sample to 0..1 with the chosen value distribution. */
function shape(v: number, dist: Dist, contrast: number) {
  let o: number
  if (dist === 'gauss') o = 0.5 + v * 0.2
  else if (dist === 'uniform') o = cdf(v)
  else if (dist === 'bimodal') o = cdf(v * 6)
  else if (dist === 'ridged') {
    o = 1 - Math.min(1, Math.abs(v) / 1.5)
    o *= o
  } else {
    const q = cdf(v) * 5
    const f = Math.floor(q)
    const s = clamp01((q - f - 0.5) / 0.12 + 0.5)
    o = (f + s * s * (3 - 2 * s)) / 5
  }
  return clamp01(0.5 + (o - 0.5) * contrast)
}

function quantile(f: Float32Array, q: number) {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < f.length; i++) {
    const v = f[i]
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  const bins = 4096
  const hist = new Uint32Array(bins)
  const k = (bins - 1e-3) / (hi - lo || 1)
  for (let i = 0; i < f.length; i++) hist[((f[i] - lo) * k) | 0]++
  const target = q * f.length
  let acc = 0
  for (let b = 0; b < bins; b++) {
    if (acc + hist[b] >= target) return lo + (b + (target - acc) / (hist[b] || 1)) / k
    acc += hist[b]
  }
  return hi
}

// Raw fields are the expensive part; keep the last few so that dragging a
// slider that only reshapes them stays responsive.
const cache = new Map<string, Float32Array[]>()

function memo(key: string, make: () => Float32Array[]) {
  let v = cache.get(key)
  if (v) {
    cache.delete(key)
    cache.set(key, v)
    return v
  }
  v = make()
  cache.set(key, v)
  if (cache.size > 10) cache.delete(cache.keys().next().value as string)
  return v
}

/** Scalar field whose high values become holes, at full tile resolution. */
function holeField(g: Gen): Float32Array | null {
  if (g.holes === 'none' || g.amount <= 0.001) return null
  const cellular = g.holes === 'cells' || g.holes === 'dots'
  const key = `h|${g.seed}|${g.holes}|${g.hsize}|${cellular ? '' : g.hslope}`
  return memo(key, () => {
    const rand = rng(g.seed * 7919 + 13)
    if (cellular) {
      const [f1, f21] = worley(FIELD, Math.round(14 - 11 * g.hsize), rand)
      if (g.holes === 'cells') return [up2(f21, FIELD)]
      for (let i = 0; i < f1.length; i++) f1[i] = -f1[i]
      return [up2(f1, FIELD)]
    }
    const [f] = spectral(FIELD, g.hslope, Math.pow(2, 6 - 5 * g.hsize), rand)
    if (g.holes === 'veins') for (let i = 0; i < f.length; i++) f[i] = Math.abs(f[i])
    if (g.holes === 'bands') for (let i = 0; i < f.length; i++) f[i] = Math.cos(f[i] * 5)
    return [up2(f, FIELD)]
  })[0]
}

export function generate(g: Gen): ImageData {
  const n = TILE
  const px = TILE / SPAN // texels per screen px at scale 1
  const need = g.mode === 'rgb' ? 3 : 1
  const cut = g.smooth > 0.001 ? (FIELD / 2) * Math.pow(2, -7 * g.smooth) : 1e9
  const C = memo(`c|${g.seed}|${g.slope}|${g.smooth}|${need}`, () => {
    const rand = rng(g.seed)
    const raw: Float32Array[] = []
    while (raw.length < need) raw.push(...spectral(FIELD, g.slope, cut, rand))
    return raw.slice(0, need).map((f) => {
      const u = up2(f, FIELD)
      unit(u)
      return u
    })
  })
  const H = holeField(g)
  const img = new ImageData(n, n)
  const d = img.data
  const A = hex(g.a)
  const B = hex(g.b)
  const m = n - 1
  const t = H ? quantile(H, 1 - g.amount) : 0
  const w = 0.75 + g.edge * px

  for (let y = 0, i = 0; y < n; y++) {
    for (let x = 0; x < n; x++, i++) {
      let alpha = 1
      let shade = 1
      if (H) {
        // (field - threshold) / |gradient| ~ signed distance to the edge in px,
        // which gives an even, clean antialiased border whatever the field.
        const gx = H[y * n + ((x + 1) & m)] - H[y * n + ((x - 1) & m)]
        const gy = H[((y + 1) & m) * n + x] - H[((y - 1) & m) * n + x]
        const dist = (H[i] - t) / Math.max(1e-6, 0.5 * Math.sqrt(gx * gx + gy * gy))
        const c = clamp01(dist / (2 * w) + 0.5)
        alpha = 1 - c * c * (3 - 2 * c)
        if (alpha <= 0) continue
        if (g.rim) {
          const e = clamp01(1 + dist / (14 * px))
          shade = 1 - g.rim * 0.6 * e * e
        }
      }
      const o = i * 4
      const v = shape(C[0][i], g.dist, g.contrast)
      if (g.mode === 'duo') {
        d[o] = (A[0] + (B[0] - A[0]) * v) * shade
        d[o + 1] = (A[1] + (B[1] - A[1]) * v) * shade
        d[o + 2] = (A[2] + (B[2] - A[2]) * v) * shade
      } else if (g.mode === 'rgb') {
        d[o] = v * 255 * shade
        d[o + 1] = shape(C[1][i], g.dist, g.contrast) * 255 * shade
        d[o + 2] = shape(C[2][i], g.dist, g.contrast) * 255 * shade
      } else {
        d[o] = d[o + 1] = d[o + 2] = v * 255 * shade
      }
      d[o + 3] = alpha * 255
    }
  }
  return img
}

/** Four-channel smooth noise the renderer uses to scramble the hidden text. */
export function carrier(n = 256): Uint8Array {
  const rand = rng(90210)
  const f = [...spectral(n, 1.5, 14, rand), ...spectral(n, 1.5, 14, rand)]
  const out = new Uint8Array(n * n * 4)
  for (let i = 0; i < n * n; i++) for (let c = 0; c < 4; c++) out[i * 4 + c] = cdf(f[c][i]) * 255
  return out
}
