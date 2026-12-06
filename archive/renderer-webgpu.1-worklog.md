# renderer-webgpu.1 worklog

## Stage 0 — presentation and safe fallback
- changed: `renderer-wgpu.js` (device, float target, HDR/SDR presentation, CPU scene bridge and cleanup); `renderer.js` (CPU lifecycle and state).
- changed: `main.js`, `app.js`, `index.html`, `ui/scene-file.js` (async selection, status, swap and current SDR snapshot); `AGENTS.md` (owner map).
- changed: `tests/webgpu.test.js`, `tests/boot.test.js` (mapping, setup, fallback and loss smoke).
- decisions: CPU bridge preserves both modes until GPU composition/match are implemented; it cannot produce HDR scene highlights. PNG exports its SDR source.
- decisions: headroom/exposure overrides use URL parameters; display media query is a hint, not measured output.
- validation: Node syntax and full suite; mocked GPU exercises extended/SDR setup and loss. Real browser/GPU/HDR not verified: bundled Chromium could not launch without libnspr4.so.
- next: stage 1 — linear premultiplied texture uploads, GPU composition and browser GPU/HDR validation; stage 2 — native match and SDR presentation export.

## Stage 1 — GPU composition for the playground
- changed: `renderer-wgpu.js` — sRGB layer uploads decode to linear premultiplied `rgba16float` level 0; 2×2 box mip chain rendered into a separate `mipStage` then copied per level (no feedback loop); ping-pong compose passes with CPU-matching blends, shadow, depth fade and LOD; one present pass (vignette → exposure → shoulder → OETF); `snapshot()` SDR readback; match still bridged from CPU.
- changed: `tests/webgpu.test.js` (sampler, staging textures); report in `archive/20261206-webGPU-1-report.md`.
- decisions: uploads only when `l.dirty || !layers.has(l)`; mip feedback avoided by rendering into `mipStage`, never into the sampled texture.
- validation: suite 47/47 at Stage 1; presentation constants cross-checked against `renderer.js`.
- next: stage 2 — native match, shared mask owner, async boot/device-loss replacement, SDR PNG export.

## Stage 2 — native GPU match and integration
- changed: `renderer-wgpu.js` — match tiles upload as encoded `r8unorm`; `matchPass` computes `m = 0.5*lower + 0.5*upper` with CPU-identical repeat/offset coordinates; `present` matchMode bypasses exposure/shoulder/lighting and decodes once only for extended output; encoder-based copies; 256-aligned mip uniform; `snapshot()` re-presents with SDR match settings.
- changed: `text-mask.js` (new shared mask owner), `renderer.js` (wordMask moved out; renderMatch = lower + upper at globalAlpha 0.5), `index.html` (script tag), `main.js` (GPU label), `ui/scene-file.js` (await async snapshot), `tests/*` → 51/51.
- decisions: validation adapted — headless Chromium cannot present a WebGPU swapchain (SharedImage factory missing for every format), so GPU coverage = offscreen shader readback + full app run with a faked `getCurrentTexture`; canvas-present and HDR display recorded environment-limited per plan.
- validation: suite 51/51; naga clean; offscreen GPU: match cancellation error 0 (shifted 1.8e-4), add-blend 1.5 survives, mip [3.5,5.5,11.5,13.5], present SDR ≤0.5 byte / extended 5e-5, zero validation errors; app on GPU: boot/frames/resize/match/save all "WebGPU · SDR", CPU↔GPU match parity meanΔ 0.47/255, greyΔ 0.00016.
- pitfalls: copies live on the command encoder; third arg is a bare `GPUExtent3D`, `mipLevel` belongs to the texel-copy info, `copyTextureToBuffer` destination is `{buffer, bytesPerRow}`; `queue.writeTexture` needs no row alignment; `getMappedRange()` returns an ArrayBuffer — wrap it or `unmap()` is skipped and the next submit loses the device; `drawImage(webgpuCanvas)` forces the broken swapchain readback.
- next: manual pass on real hardware (canvas present, HDR display with `?headroom=…&exposure=…`).
