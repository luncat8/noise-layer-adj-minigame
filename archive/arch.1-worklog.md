# arch.1 worklog

plan: arch.1 — fable engine as main, CPU-first core with optional GPU renderer

## 2026-12-05 — phase 1 (shared core) + phase 2 (CPU renderer and boot)

changed:
- noise.js — replaced main's tile generator with the fable spectral engine; `generate()` now returns raw `Uint8ClampedArray` RGBA bytes, no `ImageData`/`document` in the core; `carrier()` dropped (shader hidden-word effect is not ported, per plan Deferred).
- world.js — new file: playground model ported from fable, made DOM-free (`paintLayer` → `regen` writes `pix` bytes + `dirty`; no canvas in `makeLayer`); playground `text`/`custom` fields dropped — the word now belongs to the match scene only (fable's shader reveal is retired).
- match.js — replaced main's mixed math+DOM file with the renderer-agnostic core: pure math ported unchanged, plus `matchScene` state, `generateMatch` (word/seed/puzzle) and `buildSceneTiles`; patterns, `wordMask`, capture/restore moved out to renderer/scene boundaries.
- renderer.js — new CPU reference renderer: fable compositing order (fade-toward-bg before each layer), main's `source-atop` insight reused for the layer shadow shape, tile upload only when `dirty`, cached vignette, main's match render (two patterns, upper 50% alpha), `wordMask` rasterization.
- app.js — new: session state, actions (newScene, solve, mode switch, match generate/solve/realign), frame loop (`step` + render | `advanceMatch` + renderMatch).
- main.js, index.html, style.css — new page shell: minimal HUD (new/solve/mode/hide + match buttons), core load order, fable stylesheet adopted wholesale (compass/panel/widget rules land with phase 3 UI).
- tests/phase1.test.js — rewritten: noise determinism, seamlessness, hole antialiasing, duo channel consistency; world scene/step/coherence/solve tests.
- tests/phase2.test.js — rewritten: full match-math port + `generateMatch`/`buildSceneTiles` coverage; renderer dispatch tests moved to boot smoke.
- tests/motion-controls.test.js — removed: covered the retired main-page match glue; returns with ui/match-controls.js in phase 3.
- tests/boot.test.js — rewritten for the new page: load order, boot, texture-upload caching (8 patterns on first frame, 0 after), match generate/advance/solve flows.

validation:
- L0 `node --check` on every touched file.
- L2 full suite: `node --test tests/*.test.js` — 24/24 pass, ~10s. Snapshot suite still 31/31 (a1-main-247d194 untouched).
- noise: generate() 162ms/tile memoized fields, deterministic; holes blobs amount 0.25 → 255k transparent / 14k partial-alpha / 779k opaque.
- preview served for the manual pass: playground renders 4 drifting layers; Match → Generate shows the word briefly then dissolves; Solve aligns and holds; Re-align re-shows.

decisions and why:
- Review of 45de7b6 found the plan's layer model keeping `canvas` (and match state "patterns") inside the core while also requiring the core to never touch `ImageData`/`document`. Resolved in favor of the stronger constraint: layers carry `pix` bytes + `dirty`; the renderer owns canvases, patterns and the word rasterizer, keyed by layer object with stale-entry dropping. Plan amendment applies to scene.js v2 when it lands (tile bytes, not canvases).
- `generate()` returns bytes instead of ImageData so the whole core (noise/world/match) runs under node with zero stubs — this is what made the phase-1 test port possible.
- Match lower tiles: `makeLower` regenerates main's exact bytes (same LCG, `rand()*255` clamped), so correlation behaviour and the ported test thresholds are unchanged; match.js stays fully self-contained (no noise.js dependency).
- Phase 2 landed in the same session as phase 1 because replacing root noise.js/match.js breaks the old page mid-transition; phase 2 restores a working root page and a green suite. The old GUI lives on in the a1-main-247d194 snapshot until classic/ (phase 6).
- CPU shadow is a hard blackened offset (7, 11)px, not GL's mip-blurred one — noted for the phase-4 parity pass.
- Adaptive time, velocity controls and meters are absent in the minimal HUD (phase 3 scope); the fresh puzzle still demonstrates dissolve since pickPuzzle starts 30-150° off target.

pitfalls: vm `const` globals are lexical (fetched via `runInContext`); solve drift is float-noise — see findings.

next step suggestion: phase 3 — port the fable widget kit and panel (ui/ui.js, ui/panel.js, ui/compass.js) plus main's match instrument panel as ui/match-controls.js (motion dial with follow/polar, phase scope with radar/distance assist, adaptive time, drift/phase meters), then scene.js v2 schema + presets + PNG save/open. Port motion-controls tests against the new module.
