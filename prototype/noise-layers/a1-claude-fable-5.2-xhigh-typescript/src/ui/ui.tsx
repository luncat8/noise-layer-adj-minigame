import type { ReactNode } from 'react'

const LABEL = 'w-[72px] shrink-0 text-white/50'

export function Slider(p: {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  show?: string
  onChange: (v: number) => void
}) {
  const step = p.step ?? 0.01
  return (
    <label className="flex h-6 items-center gap-2">
      <span className={LABEL}>{p.label}</span>
      <input
        type="range"
        className="min-w-0 flex-1"
        min={p.min ?? 0}
        max={p.max ?? 1}
        step={step}
        value={p.value}
        onChange={(e) => p.onChange(+e.target.value)}
      />
      <span className="w-8 shrink-0 text-right tabular-nums text-white/40">
        {p.show ?? p.value.toFixed(step >= 1 ? 0 : 2)}
      </span>
    </label>
  )
}

export function Pick<T extends string>(p: { label: string; value: T; options: readonly T[]; onChange: (v: T) => void }) {
  return (
    <label className="flex h-6 items-center gap-2">
      <span className={LABEL}>{p.label}</span>
      <select
        className="min-w-0 flex-1 rounded bg-white/10 px-1.5 py-0.5 text-white outline-none"
        value={p.value}
        onChange={(e) => p.onChange(e.target.value as T)}
      >
        {p.options.map((o) => (
          <option key={o} value={o} className="bg-neutral-900">
            {o}
          </option>
        ))}
      </select>
    </label>
  )
}

export function Field(p: { label: string; children: ReactNode }) {
  return (
    <label className="flex h-6 items-center gap-2">
      <span className={LABEL}>{p.label}</span>
      {p.children}
    </label>
  )
}

export function Seg<T extends string>(p: { value: T; options: readonly T[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-1 overflow-hidden rounded bg-white/5">
      {p.options.map((o) => (
        <button
          key={o}
          onClick={() => p.onChange(o)}
          className={`flex-1 px-2 py-1 capitalize transition-colors ${
            o === p.value ? 'bg-white/90 text-black' : 'text-white/60 hover:text-white'
          }`}
        >
          {o}
        </button>
      ))}
    </div>
  )
}

export function Swatch(p: { value: string; title?: string; onChange: (v: string) => void }) {
  return <input type="color" title={p.title} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
}

export function Btn(p: { children: ReactNode; onClick: () => void; on?: boolean; title?: string }) {
  return (
    <button
      title={p.title}
      onClick={p.onClick}
      className={`rounded-md px-2.5 py-1 transition-colors ${
        p.on ? 'bg-white text-black' : 'bg-white/10 text-white/80 hover:bg-white/20 hover:text-white'
      }`}
    >
      {p.children}
    </button>
  )
}

export function Group(p: { title: string; children: ReactNode }) {
  return (
    <details open className="group border-t border-white/10 py-1.5">
      <summary className="flex cursor-pointer list-none items-center justify-between py-1 text-[10px] uppercase tracking-[0.18em] text-white/45 hover:text-white/80">
        {p.title}
        <span className="transition-transform group-open:rotate-90">›</span>
      </summary>
      <div className="space-y-1 pb-1 pt-1">{p.children}</div>
    </details>
  )
}
