# lighting.11 worklog

## Border-distance rim probe
- plan: lighting.11 — constant-bright narrow band with hot first pixel, border-distance falloff for wide rims, strong source-facing lobe.
- changed: `surface-lighting.js` (feature) — `rimProfile`/`rimTint`/additive `rimShape`, texel-space trigger + single-ray march + gradient refinement in `rimEdge`, centre alpha passed in, stale edge fields cleared; ring offsets, constant-width threshold and 0.7 directional factor removed.
- changed: `renderer-wgpu-surface.js`, `renderer-wgpu-bounce.js` (feature) — WGSL mirror: coarse-mip band trigger, deficit-weighted direction, march to the alpha-0.5 crossing, same profile/facing; premultiplied centre alpha passed into `rimProbe`.
- changed: `tests/surface-lighting.test.js`, `tests/surface-frame.test.js`, `tests/webgpu.test.js` (coverage) — profile/facing contracts, first-pixel and falloff fixtures, facing-side and narrow-stripe fixtures, WGSL probe contract.
- changed: `experiments/rim-sweep.cjs` (tooling) — hole-fixture contour/facing/cost sweep plus both rim presets; log at `archive/logs/lighting.11-rim-sweep.log`.
- changed: `lighting.11-plan.md` (new); `AGENTS.md`, `findings-pitfalls-skills.md` (docs).
- validation: `node --check` on touched JS; `node --test tests/*.test.js` 133/133; `tests/surface-browser.cjs` passes on SwiftShader WebGPU (rim edge 10.6 linear vs 0 flat, CPU/GPU within tolerance).
- evidence: hole fixture first-pixel edge 0 → 1.55 at widths 1–2; facing across/under 20.5/1.06 at 0° (was ~0.55 inverted at width 1, 3.4x at width 4); CPU frame hole width 4: 62 → 10 ms, rim-amber width 4: 202 → 70 ms, width 24: 198 → 86 ms (rim-off 46–57 ms); hole-interior mask hits at width 24: 15 → 0.
- decisions: distance is to the alpha-0.5 contour, marched along one estimated normal instead of eight rays to a ring — interiors cost one coarse tap on GPU, only band samples march; profile is flat to 2px with a 0.55·exp(-D/0.9px) core, so narrow widths stay constant-bright and the first pixel is hottest at every width; rim radiance is additive and tint-lifted, independent of transmission and sheet cosine, facing floor 0.06.
- pitfalls: a ring at exactly the set width overshoots holes narrower than the width (full note in findings); per-plane edge scratch must clear on uncovered samples or masks leak across samples.
- next: manual DPR 1/2 pass on both rim presets (first-pixel heat on an extended-range display), then `text-layers.4-plan.md`.
