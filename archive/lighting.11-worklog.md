# lighting.11 worklog

## Border-distance rim probe
- plan: lighting.11 — gradient contour normal, flat one-pixel band, lockstep shell border distance.
- changed: `surface-lighting.js` (feature) — `surfaceAlphaLinear` bilinear wrapped alpha, `rimFlat` band fill, `rimFade` lockstep shell walk with interpolated first crossing, facing fallback for flat gradients, soft-alpha divide-back, cleared edge fields on uncovered samples.
- changed: `renderer-wgpu-surface.js`, `renderer-wgpu-bounce.js` (feature) — mirror of the three probe branches in shared WGSL, stretched constants for device pixels; premultiplied texel alpha passed into `rimProbe`.
- changed: `tests/surface-lighting.test.js`, `tests/surface-frame.test.js`, `tests/webgpu.test.js` (coverage) — eight-ray/step contract, flat band equal to the one-pixel alpha drop, monotone wide falloff ending at the set width, WGSL shell contract.
- changed: `experiments/rim-sweep.cjs`, `experiments/rim-render.cjs` (tooling) — hole fixture and preset sweeps as machine logs; offline PNG evidence without a browser.
- changed: `lighting.11-plan.md` (new); `lighting.6/8/9/10-plan.md` moved into `archive/`; `AGENTS.md`, `arch.1-plan.md` (docs) — standing design and subject index.
- validation: `node --check` on every touched JS; `node --test tests/*.test.js` 132/132 before the shell rewrite and green again after it (targeted rim files 44/44); `experiments/rim-sweep.cjs` log at `archive/logs/lighting.11-rim-sweep.log`.
- evidence: mask band fraction on the circular hole 0.09 / 0.16 / 0.30 / 0.56 % at widths 1 / 4 / 8 / 16 CSS px with 0.00 interior hits; facing an edge across the hole 13.2 / 8.8 radiance against 0.69 / 1.03 on the wall under the source at 0 and 180 degrees.
- decisions: the contour normal is the one-pixel alpha gradient, not a sum of ray crossings — the sum was off by a mean 23 degrees and up to 70 on a circular wall, while the gradient reads the wall normal directly; the flat rim is `|gradient|` so a soft border stays continuous instead of breaking into dashes; eight rays walked in shells beat sixteen rays walked independently (0.19 px vs 0.26 px mean distance error at width 4 with 35 vs 56 taps), which brings the wide branch to 1.6-1.9x the rim-off frame at width 4 (2.1x before).
- decisions: `SURFACE_RIM_BOOST` 4.5 with a 0.06 facing floor; rim radiance is tinted toward white by 0.12 so dark sheets still read as glass while saturated sheets keep their hue.
- pitfalls: a shell that opens below the half-coverage threshold cannot straddle it — the hit must then sit at the previous radius or the crossing estimate runs away.
- next: manual DPR 1/2 pass on both rim presets, then `text-layers.4-plan.md`.
