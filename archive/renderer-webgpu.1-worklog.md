# renderer-webgpu.1 worklog

## Stage 0 — presentation and safe fallback
- changed: `renderer-wgpu.js` (device, float target, HDR/SDR presentation, CPU scene bridge and cleanup); `renderer.js` (CPU lifecycle and state).
- changed: `main.js`, `app.js`, `index.html`, `ui/scene-file.js` (async selection, status, swap and current SDR snapshot); `AGENTS.md` (owner map).
- changed: `tests/webgpu.test.js`, `tests/boot.test.js` (mapping, setup, fallback and loss smoke).
- decisions: CPU bridge preserves both modes until GPU composition/match are implemented; it cannot produce HDR scene highlights. PNG exports its SDR source.
- decisions: headroom/exposure overrides use URL parameters; display media query is a hint, not measured output.
- validation: Node syntax and full suite; mocked GPU exercises extended/SDR setup and loss. Real browser/GPU/HDR not verified: bundled Chromium could not launch without libnspr4.so.
- next: stage 1 — linear premultiplied texture uploads, GPU composition and browser GPU/HDR validation; stage 2 — native match and SDR presentation export.
