import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { HUES, MAX_SPEED, type World } from '../engine/world'

const R = 82

/** One arrow per layer: direction is heading, length is speed. Drag the tips. */
export function Compass({ world, sel, setSel }: { world: World; sel: number; setSel: (i: number) => void }) {
  const [, tick] = useState(0)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef(-1)

  // The arrows also move on their own while solving, so repaint on a slow clock.
  useEffect(() => {
    const id = setInterval(() => tick((t) => t + 1), 66)
    return () => clearInterval(id)
  }, [])

  const aim = (i: number, e: PointerEvent) => {
    const l = world.layers[i]
    if (!l) return
    const r = svg.current!.getBoundingClientRect()
    const k = 200 / r.width
    const x = (e.clientX - r.left) * k - 100
    const y = (e.clientY - r.top) * k - 100
    const d = Math.hypot(x, y)
    if (d > 2) l.angle = Math.atan2(y, x)
    l.speed = Math.min(1, d / R) * MAX_SPEED
    world.solve = null
    tick((t) => t + 1)
  }

  const grab = (i: number) => ({
    onPointerDown: (e: PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = i
      setSel(i)
      aim(i, e)
    },
    onPointerMove: (e: PointerEvent) => {
      if (drag.current === i) aim(i, e)
    },
    onPointerUp: () => {
      drag.current = -1
    },
    onPointerCancel: () => {
      drag.current = -1
    },
  })

  const cur = world.layers[sel]
  const deg = cur ? Math.round(((((cur.angle * 180) / Math.PI) % 360) + 360) % 360) % 360 : 0

  return (
    <div className="absolute bottom-3 left-3 w-48 rounded-2xl border border-white/10 bg-black/40 p-2 text-[10px] backdrop-blur-md">
      <svg ref={svg} viewBox="0 0 200 200" className="block w-full touch-none">
        <circle cx="100" cy="100" r={R} fill="rgba(0,0,0,.25)" stroke="rgba(255,255,255,.2)" {...grab(sel)} />
        <g pointerEvents="none" fill="none">
          <circle cx="100" cy="100" r={R / 2} stroke="rgba(255,255,255,.1)" strokeDasharray="2 4" />
          <path d="M100 18v7M100 175v7M18 100h7M175 100h7" stroke="rgba(255,255,255,.3)" />
        </g>
        {world.layers
          .map((l, i) => ({ l, i }))
          .reverse()
          .map(({ l, i }) => {
            const len = (l.speed / MAX_SPEED) * R
            const dx = Math.cos(l.angle)
            const dy = Math.sin(l.angle)
            const x = 100 + dx * len
            const y = 100 + dy * len
            const c = HUES[l.id]
            return (
              <g key={l.id} opacity={l.visible ? 1 : 0.3}>
                <g pointerEvents="none">
                  <line x1="100" y1="100" x2={x} y2={y} stroke={c} strokeWidth={i === sel ? 2.5 : 1.25} strokeLinecap="round" />
                  <circle cx={x} cy={y} r={6 + 10 * l.coh} fill={c} opacity={l.coh * 0.45} />
                  <path
                    d="M7 0L-5 -5.5L-2 0L-5 5.5Z"
                    fill={c}
                    transform={`translate(${x} ${y}) rotate(${(l.angle * 180) / Math.PI})`}
                  />
                  <text x={x + dx * 16} y={y + dy * 16} fontSize="10" fill="#fff" opacity={i === sel ? 1 : 0.6} textAnchor="middle" dominantBaseline="central">
                    {i + 1}
                  </text>
                </g>
                <circle cx={x} cy={y} r="14" fill="transparent" className="cursor-grab active:cursor-grabbing" {...grab(i)} />
              </g>
            )
          })}
      </svg>

      <div className="px-1 pb-0.5 pt-1">
        <div className="h-px bg-white/15">
          <div className="h-px bg-white" style={{ width: `${world.lock * 100}%` }} />
        </div>
        <div className="mt-1.5 flex justify-between tabular-nums text-white/60">
          <span>{world.lock > 0.9 ? 'phase-locked' : `signal ${Math.round(world.lock * 100)}%`}</span>
          {cur && (
            <span className="text-white/40">
              L{sel + 1} · {deg}° · {Math.round(cur.speed)} px/s
            </span>
          )}
        </div>
        <p className="mt-1.5 leading-snug text-white/35">
          Drag the arrows. Each layer hides a heading — find them all and the word locks into phase.
        </p>
      </div>
    </div>
  )
}
