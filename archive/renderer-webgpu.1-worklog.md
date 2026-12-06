# renderer-webgpu.1 worklog

## Stage 0 — presentation and safe fallback
- changed: `renderer-wgpu.js` (device, float target, HDR/SDR presentation, CPU scene bridge and cleanup); `renderer.js` (CPU lifecycle and state).
- changed: `main.js`, `app.js`, `index.html`, `ui/scene-file.js` (async selection, status, swap and current SDR snapshot); `AGENTS.md` (owner map).
- changed: `tests/webgpu.test.js`, `tests/boot.test.js` (mapping, setup, fallback and loss smoke).
- decisions: CPU bridge preserves both modes until GPU composition/match are implemented; it cannot produce HDR scene highlights. PNG exports its SDR source.
- decisions: headroom/exposure overrides use URL parameters; display media query is a hint, not measured output.
- validation: Node syntax and full suite; mocked GPU exercises extended/SDR setup and loss. Real browser/GPU/HDR not verified: bundled Chromium could not launch without libnspr4.so.
- next: stage 1 — linear premultiplied texture uploads, GPU composition and browser GPU/HDR validation; stage 2 — native match and SDR presentation export.

## Stages 1–2 — native composition/match; GPU PNG deferred (2026-12-06)
- changed: `png-export.1-plan.md` (deferred contract); rendering/lighting/text/UI/index plans and `AGENTS.md` (scope, links and owners).
- review: shared `text-mask.js` delegation is sound; unfinished GPU code had duplicate shader bindings, non-existent queue copy APIs, invalid mip/uniform bindings and broken async snapshot/readback.
- changed: `renderer-wgpu.js` (fix isolated shader modules, encoder copies, premultiplied mips, aligned per-draw uniforms; feature native encoded-byte match, no CPU bridge or snapshot-only resources).
- changed: `main.js`, `ui/scene-file.js` (accurate status, GPU save unavailable, CPU save restored on fallback; import stays active).
- changed: `tests/webgpu.test.js`, `tests/boot.test.js`, `tests/webgpu-browser.cjs` (command contracts, cache/lifecycle, float readback, HDR/SDR match parity, GPU import and real device-loss fallback).
- changed: `tests/png-browser.cjs` (force CPU exporter; compare serialized scene values rather than undefined optional properties).
- decisions: GPU PNG is independent deferred work; remove its broken path instead of retaining invalid resource allocation. Native match averages encoded bytes before decoding to the float intermediate.
- correction: encode once for both float `srgb` and unorm canvases (sRGB target views encode automatically); browser evidence corrected the reference plan's direct-linear-output assumption. Details in findings.
- validation: touched-JS syntax; `node --test tests/*.test.js` 49/49; `tests/png-browser.cjs` CPU editable PNG, 4 presets, invalid atomic imports and 400px mobile pass.
- validation: `tests/webgpu-browser.cjs` Chromium 133.0.6943.0/SwiftShader, extended + forced SDR, zero GPU/page errors; blend red=0.749023, HDR peak=2, premultiplied mip red/alpha=0.5, match max error=1 byte; GPU import and CPU loss fallback pass.
- coverage: software GPU only; physical HDR brightness, display changes, broader geometry/input/preset visual passes remain manual. No HDR display claim.
- next: phase 3 lighting state/validation/controls, then CPU source occlusion and GPU emission; run remaining manual rendering passes on real hardware.

## Independent motion comparison with 5cc7f90 (2026-12-06)
- fetched: `5cc7f908f745be1dfa841881abc0389002856079`; no merge/checkout; compared against current uncommitted tree, not branch HEAD.
- finding: fetched `setCompose` rewrites one uniform slot before submitting all draws; earlier layer/shadow transforms become the front layer's settings. Current aligned dynamic slots already avoid this.
- changed: `tests/webgpu-motion-browser.cjs` (patterned independent-layer motion, wrap, DPR, actual running/paused app RAF pixels; optional fetched-renderer substitution).
- changed: `tests/webgpu.test.js` (three-frame cached-layer/shadow transform isolation and no regeneration); comparison report `archive/20261206-webgpu-motion-comparison.md`.
- validation: touched-JS syntax; targeted Node 7/7; Chromium 133/SwiftShader DPR 1/2 passes, zero GPU/page errors; current back-layer red changes 0.498→0, fetched stays 0.498 (expected test failure).
- validation: Classic app animation mean pixel delta 40.654/255 at DPR 1, 55.151/255 at DPR 2; paused delta 0 with held offsets. Physical hardware not covered.
- review: previous static/uniform-color browser tests could not establish independent animation; added spatially varying fixtures rather than another renderer rewrite.
- next: reproduce any remaining current-preview freeze with exact preset/renderer/browser; real-hardware rendering passes before lighting expansion.
