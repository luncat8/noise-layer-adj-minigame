# lighting.4 — dynamic lamps, cursor light, lamp-ray shadows (2026-12-06)
- changed: `lighting.js`, `world.js` (feature): replaced phase-3 flags with `{on, cursor, points, cx, cy}`,
  seed/cap/prune helpers, depth-ratio math; dropped anchors, carrier and background source helpers.
- changed: `renderer.js`, `renderer-wgpu.js` (feature): per-lamp glow → dual occlusion (same pixel +
  projected crossing) → additive sum; GPU gains `glow`/`occlude`/`accumulate` passes and loses `dim`.
- changed: `ui/panel.js` (removal): Lighting checkbox group gone; layer removal prunes its lamps.
- changed: `index.html`, `main.js`, `app.js` (feature): HUD `Lights` / `+ lights` / `Cursor` buttons,
  pointer tracking, match-mode hiding, button state sync.
- changed: `scene.js`, `presets.js` (schema): capture through `prepareLighting` (pointer not persisted),
  legacy fields ignored, Open window ships three explicit lamps.
- changed: tests and `experiments/lighting-smoke.cjs` (coverage): new state/geometry/round-trip suite,
  GPU pass-structure suite, real-browser pixel checks (transmission, constructed lamp-ray shadow, wrap).
- decisions: lamps are unclipped sources riding tile coordinates (not emissive patches); shadows come
  from projecting occluders about the lamp with `ratio = (lampDepth - occluderDepth) / lampDepth`,
  multiplied with same-pixel transmission; master blackout covers the whole rig.
- validation: full Node suite 68/68; Chromium smoke passes CPU + software WebGPU at DPR 1 and 2,
  zero page errors; Open-window screenshot reviewed (three tinted lamps, HUD states correct).
- pitfalls: sparticuz `--single-process` and duplicate `--enable-features=` silently null the WebGPU
  adapter; byte-assertions against a saturated tone-mapped base need a forward-model expectation
  probed away from the glow peak.
- next: hardware HDR/manual pass for lamp colour and shadow feel, then `text-layers.4-plan.md`.
