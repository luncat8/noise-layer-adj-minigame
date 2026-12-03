import { useEffect, useRef, useState } from 'react'
import { SPAN, TILE, type Gen } from '../engine/noise'
import { addLayer, HUES, MAX_LAYERS, paint, randomWord, type Layer, type World } from '../engine/world'
import { Btn, Field, Group, Pick, Seg, Slider, Swatch } from './ui'

interface Brush {
  tool: 'paint' | 'erase'
  color: string
  alpha: number
  size: number
  soft: number
}

const NOISE = { white: 0, pink: 1, brown: 2, blue: -1, violet: -2 } as const
type NoiseName = keyof typeof NOISE | 'custom'
const NOISES = [...Object.keys(NOISE), 'custom'] as NoiseName[]

/**
 * The layer's own tile, mounted for painting. A stroke is built in a scratch
 * buffer and laid over a snapshot at the brush opacity, so overlapping dabs
 * never stack past the chosen transparency. Dabs repeat across the tile edges,
 * which keeps anything drawn here seamless.
 */
function Paint({ layer, brush }: { layer: Layer; brush: Brush }) {
  const host = useRef<HTMLDivElement>(null)
  const live = useRef(brush)
  live.current = brush

  useEffect(() => {
    const c = layer.canvas
    const scratch = () => {
      const k = document.createElement('canvas')
      k.width = k.height = TILE
      return k
    }
    const base = scratch()
    const ink = scratch()
    const cx = c.getContext('2d')!
    const bx = base.getContext('2d')!
    const ix = ink.getContext('2d')!
    let down = false
    let lx = 0
    let ly = 0

    const at = (e: PointerEvent) => {
      const r = c.getBoundingClientRect()
      return [((e.clientX - r.left) * TILE) / r.width, ((e.clientY - r.top) * TILE) / r.height]
    }
    const wrap = (v: number) => ((v % TILE) + TILE) % TILE

    const dab = (x: number, y: number) => {
      const b = live.current
      const r = (b.size / 2) * (TILE / SPAN)
      for (let oy = -TILE; oy <= TILE; oy += TILE) {
        for (let ox = -TILE; ox <= TILE; ox += TILE) {
          const px = wrap(x) + ox
          const py = wrap(y) + oy
          if (px < -r || py < -r || px > TILE + r || py > TILE + r) continue
          if (b.soft > 0.02) {
            const g = ix.createRadialGradient(px, py, r * (1 - b.soft), px, py, r)
            g.addColorStop(0, b.color)
            g.addColorStop(1, b.color + '00')
            ix.fillStyle = g
          } else ix.fillStyle = b.color
          ix.beginPath()
          ix.arc(px, py, r, 0, 6.2832)
          ix.fill()
        }
      }
    }

    const flush = () => {
      const b = live.current
      cx.globalAlpha = 1
      cx.globalCompositeOperation = 'copy'
      cx.drawImage(base, 0, 0)
      cx.globalAlpha = b.alpha
      cx.globalCompositeOperation = b.tool === 'erase' ? 'destination-out' : 'source-over'
      cx.drawImage(ink, 0, 0)
      cx.globalAlpha = 1
      cx.globalCompositeOperation = 'source-over'
      layer.dirty = true
    }

    const onDown = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId)
      down = true
      bx.globalCompositeOperation = 'copy'
      bx.drawImage(c, 0, 0)
      ix.clearRect(0, 0, TILE, TILE)
      ;[lx, ly] = at(e)
      dab(lx, ly)
      flush()
    }
    const onMove = (e: PointerEvent) => {
      if (!down) return
      const [x, y] = at(e)
      const d = Math.hypot(x - lx, y - ly)
      const gap = Math.max(1, live.current.size * 0.12 * (TILE / SPAN))
      if (d < gap) return
      const n = Math.ceil(d / gap)
      for (let k = 1; k <= n; k++) dab(lx + ((x - lx) * k) / n, ly + ((y - ly) * k) / n)
      lx = x
      ly = y
      flush()
    }
    const onUp = () => {
      down = false
    }

    c.className = 'block h-auto w-full cursor-crosshair touch-none'
    host.current!.appendChild(c)
    c.addEventListener('pointerdown', onDown)
    c.addEventListener('pointermove', onMove)
    c.addEventListener('pointerup', onUp)
    c.addEventListener('pointercancel', onUp)
    return () => {
      c.removeEventListener('pointerdown', onDown)
      c.removeEventListener('pointermove', onMove)
      c.removeEventListener('pointerup', onUp)
      c.removeEventListener('pointercancel', onUp)
      c.remove()
    }
  }, [layer])

  return <div ref={host} className="checker overflow-hidden rounded-md" />
}

export function Panel(p: { world: World; sel: number; setSel: (i: number) => void; bump: () => void; close: () => void }) {
  const { world, sel, setSel, bump } = p
  const layer = world.layers[sel]
  const g = layer.gen
  const [brush, setBrush] = useState<Brush>({ tool: 'paint', color: '#ffffff', alpha: 0.6, size: 56, soft: 0.5 })
  const job = useRef(0)

  const set = <T extends object>(o: T, patch: Partial<T>) => {
    Object.assign(o, patch)
    bump()
  }
  // Coalesce regeneration to one per frame while a slider is being dragged.
  const gen = (patch: Partial<Gen>) => {
    set(g, patch)
    cancelAnimationFrame(job.current)
    job.current = requestAnimationFrame(() => paint(layer))
  }
  const draw = (fn: (c: CanvasRenderingContext2D) => void) => {
    const c = layer.canvas.getContext('2d')!
    c.save()
    fn(c)
    c.restore()
    layer.dirty = true
  }
  const stop = (fn: () => void) => (e: { stopPropagation: () => void }) => {
    e.stopPropagation()
    fn()
  }

  const noise: NoiseName = (Object.keys(NOISE) as (keyof typeof NOISE)[]).find((k) => NOISE[k] === g.slope) ?? 'custom'
  const spectralHoles = g.holes === 'blobs' || g.holes === 'veins' || g.holes === 'bands'
  const mini = 'w-4 shrink-0 text-white/50 hover:text-white disabled:opacity-20'

  return (
    <aside className="thin absolute bottom-3 right-3 top-3 w-[304px] max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-white/10 bg-black/60 px-3 pb-2 pt-2 text-[11px] text-white backdrop-blur-xl">
      <div className="flex items-center justify-between pb-1.5 text-[10px] uppercase tracking-[0.25em] text-white/70">
        Editor
        <button className="px-1 text-base leading-none text-white/50 hover:text-white" onClick={p.close} title="Close">
          ×
        </button>
      </div>

      <Group title="Layers · top to deep">
        <div className="flex gap-1.5 pl-[50px] pr-[42px] text-[9px] uppercase tracking-widest text-white/30">
          <span className="flex-1">opacity</span>
          <span className="flex-1">scale</span>
        </div>
        {world.layers.map((l, i) => (
          <div
            key={l.id}
            onClick={() => setSel(i)}
            className={`flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 ${i === sel ? 'bg-white/10' : 'hover:bg-white/5'}`}
          >
            <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[9px] font-bold text-black" style={{ background: HUES[l.id] }}>
              {i + 1}
            </span>
            <button className={mini} title="Show / hide" onClick={stop(() => set(l, { visible: !l.visible }))}>
              {l.visible ? '●' : '○'}
            </button>
            <input type="range" className="min-w-0 flex-1" min={0} max={1} step={0.01} value={l.opacity} onChange={(e) => set(l, { opacity: +e.target.value })} />
            <input type="range" className="min-w-0 flex-1" min={0.3} max={3} step={0.01} value={l.scale} onChange={(e) => set(l, { scale: +e.target.value })} />
            <button
              className={mini}
              title="Move up"
              disabled={!i}
              onClick={stop(() => {
                world.layers.splice(i - 1, 2, l, world.layers[i - 1])
                setSel(i - 1)
                bump()
              })}
            >
              ↑
            </button>
            <button
              className={mini}
              title="Remove"
              disabled={world.layers.length < 2}
              onClick={stop(() => {
                world.layers.splice(i, 1)
                setSel(Math.max(0, Math.min(i < sel ? sel - 1 : sel, world.layers.length - 1)))
                bump()
              })}
            >
              ×
            </button>
          </div>
        ))}
        {world.layers.length < MAX_LAYERS && (
          <button
            className="w-full rounded-md py-1 text-white/40 hover:bg-white/5 hover:text-white"
            onClick={() => {
              addLayer(world)
              setSel(world.layers.length - 1)
              bump()
            }}
          >
            + add layer
          </button>
        )}
      </Group>

      <Group title={`Brush · layer ${sel + 1}`}>
        <Paint layer={layer} brush={brush} />
        <div className="flex items-center gap-1.5 pt-1">
          <Seg value={brush.tool} options={['paint', 'erase'] as const} onChange={(tool) => setBrush({ ...brush, tool })} />
          <Swatch title="Brush colour" value={brush.color} onChange={(color) => setBrush({ ...brush, color, tool: 'paint' })} />
          <Btn title="Make the whole tile transparent" onClick={() => draw((c) => c.clearRect(0, 0, TILE, TILE))}>
            Clear
          </Btn>
          <Btn
            title="Flood with the brush colour at the brush opacity"
            onClick={() =>
              draw((c) => {
                c.globalAlpha = brush.alpha
                c.fillStyle = brush.color
                c.fillRect(0, 0, TILE, TILE)
              })
            }
          >
            Fill
          </Btn>
        </div>
        <Slider label="Opacity" value={brush.alpha} min={0.02} onChange={(alpha) => setBrush({ ...brush, alpha })} />
        <Slider label="Size" value={brush.size} min={2} max={240} step={1} onChange={(size) => setBrush({ ...brush, size })} />
        <Slider label="Softness" value={brush.soft} onChange={(soft) => setBrush({ ...brush, soft })} />
      </Group>

      <Group title="Generator">
        <div className="flex items-center gap-1.5 pb-0.5">
          <Seg value={g.mode} options={['grey', 'rgb', 'duo'] as const} onChange={(mode) => gen({ mode })} />
          {g.mode === 'duo' && (
            <>
              <Swatch title="Colour A" value={g.a} onChange={(a) => gen({ a })} />
              <Swatch title="Colour B" value={g.b} onChange={(b) => gen({ b })} />
            </>
          )}
          <Btn title="New random seed" onClick={() => gen({ seed: (Math.random() * 1e9) | 0 })}>
            Reseed
          </Btn>
        </div>
        <Pick label="Noise" value={noise} options={NOISES} onChange={(k) => k !== 'custom' && gen({ slope: NOISE[k] })} />
        <Slider label="Slope" value={g.slope} min={-2} max={4} step={0.05} onChange={(slope) => gen({ slope })} />
        <Slider label="Smooth" value={g.smooth} onChange={(smooth) => gen({ smooth })} />
        <Pick label="Distribution" value={g.dist} options={['gauss', 'uniform', 'bimodal', 'ridged', 'terrace'] as const} onChange={(dist) => gen({ dist })} />
        <Slider label="Contrast" value={g.contrast} max={2.5} onChange={(contrast) => gen({ contrast })} />
        <div className="h-1" />
        <Pick label="Holes" value={g.holes} options={['none', 'blobs', 'veins', 'bands', 'cells', 'dots'] as const} onChange={(holes) => gen({ holes })} />
        {g.holes !== 'none' && (
          <>
            <Slider label="Hole amount" value={g.amount} onChange={(amount) => gen({ amount })} />
            <Slider label="Hole size" value={g.hsize} onChange={(hsize) => gen({ hsize })} />
            {spectralHoles && <Slider label="Hole slope" value={g.hslope} max={4} step={0.05} onChange={(hslope) => gen({ hslope })} />}
            <Slider label="Feather" value={g.edge} max={24} step={0.5} show={g.edge.toFixed(1)} onChange={(edge) => gen({ edge })} />
            <Slider label="Edge shade" value={g.rim} min={-1} onChange={(rim) => gen({ rim })} />
          </>
        )}
      </Group>

      <Group title="Scene">
        <Slider label="Depth fade" value={world.fade} onChange={(fade) => set(world, { fade })} />
        <Slider label="Shadow" value={world.shadow} max={0.9} onChange={(shadow) => set(world, { shadow })} />
        <Slider label="Flow" value={world.rate} max={3} onChange={(rate) => set(world, { rate })} />
        <Field label="Colours">
          <Swatch title="Background / fade colour" value={world.bg} onChange={(bg) => set(world, { bg })} />
          <span className="text-white/35">back</span>
          <Swatch title="Text colour" value={world.ink} onChange={(ink) => set(world, { ink })} />
          <span className="text-white/35">text</span>
        </Field>
        <Field label="Hidden text">
          <input
            type="text"
            maxLength={22}
            placeholder="random — type your own"
            className="min-w-0 flex-1 rounded bg-white/10 px-1.5 py-0.5 uppercase text-white outline-none placeholder:normal-case placeholder:text-white/25"
            value={world.custom ? world.text : ''}
            onChange={(e) =>
              set(world, e.target.value.trim() ? { text: e.target.value, custom: true } : { text: randomWord(), custom: false })
            }
          />
        </Field>
        <Slider label="Tolerance" value={world.tol} min={2} max={25} step={1} show={`${world.tol}°`} onChange={(tol) => set(world, { tol })} />
      </Group>
    </aside>
  )
}
