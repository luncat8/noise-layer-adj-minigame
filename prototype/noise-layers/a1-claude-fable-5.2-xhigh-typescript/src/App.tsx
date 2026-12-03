import { useEffect, useReducer, useRef, useState } from 'react'
import { createRenderer } from './engine/renderer'
import { newScene, solve, step } from './engine/world'
import { Compass } from './ui/Compass'
import { Panel } from './ui/Panel'
import { Btn } from './ui/ui'

export default function App() {
  const [world, setWorld] = useState(() => newScene())
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const [sel, setSel] = useState(0)
  const [edit, setEdit] = useState(false)
  const [ui, setUi] = useState(true)
  const [gl, setGl] = useState(true)
  const canvas = useRef<HTMLCanvasElement>(null)
  const live = useRef(world)
  live.current = world
  const at = Math.min(sel, world.layers.length - 1)

  useEffect(() => {
    const r = createRenderer(canvas.current!)
    if (!r) {
      setGl(false)
      return
    }
    let raf = 0
    let last = performance.now()
    const frame = (now: number) => {
      step(live.current, Math.min(0.1, (now - last) / 1000))
      last = now
      r.render(live.current)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLInputElement
      if (t.tagName === 'INPUT' && t.type === 'text') return
      if (e.key === 'h' || e.key === 'H') setUi((v) => !v)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-black text-white">
      <canvas ref={canvas} className="absolute inset-0 block h-full w-full" />

      {!gl && <p className="absolute inset-0 grid place-items-center text-sm text-white/60">This piece needs WebGL to draw.</p>}

      {ui ? (
        <>
          <header className="absolute left-3 top-3 flex max-w-[calc(100vw-1.5rem)] flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-black/40 p-1 text-[11px] backdrop-blur-md">
            <span className="px-2 uppercase tracking-[0.25em] text-white/80">
              Drift <span className="text-white/40">· {world.name}</span>
            </span>
            <Btn
              title="Generate a new scene with a new hidden word"
              onClick={() => {
                setWorld(newScene(world))
                setSel(0)
              }}
            >
              New scene
            </Btn>
            <Btn
              title="Turn every arrow to its hidden heading"
              onClick={() => {
                solve(world)
                bump()
              }}
            >
              Solve
            </Btn>
            <Btn on={edit} title="Layers, brush, noise generator, scene settings" onClick={() => setEdit(!edit)}>
              Editor
            </Btn>
            <Btn title="Hide the interface (H)" onClick={() => setUi(false)}>
              Hide
            </Btn>
          </header>
          <Compass world={world} sel={at} setSel={setSel} />
          {edit && <Panel world={world} sel={at} setSel={setSel} bump={bump} close={() => setEdit(false)} />}
        </>
      ) : (
        <button
          title="Show the interface (H)"
          onClick={() => setUi(true)}
          className="absolute left-3 top-3 h-7 w-7 rounded-full bg-black/30 text-white/50 opacity-30 transition-opacity hover:opacity-100"
        >
          ≡
        </button>
      )}
    </div>
  )
}
