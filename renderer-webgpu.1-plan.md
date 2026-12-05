# renderer-webgpu.1 — WebGPU HDR renderer over the shared world

## Goal

Add a WebGPU renderer over the same shared core as the CPU reference renderer, with HDR
compositing. It is the planned GPU path: the deferred WebGL renderer (`renderer-gl.js`) is
not built, and WebGPU lands first. The renderer is an optional layer over the DOM-free world
model, selected at boot with automatic CPU fallback, and exposes the same interface as
`renderer.js` so `app.js` and the frame loop are renderer-agnostic.

HDR is the point of choosing WebGPU: compositing happens in half-float linear light, so the
additive and screen glow layers can exceed 1.0 before a single tone-map pass maps the frame
to display sRGB. The 8-bit CPU renderer clips those highlights to white; the HDR path keeps
them bright and rolling off, which is exactly the glow-preset look the CPU renderer cannot
fully reproduce.

## Scope

In scope:

- `renderer-wgpu.js` — WebGPU renderer owning HDR compositing of playground layers and match
  tiles, with the same `{ render, renderMatch, refreshMatch, wordMask }` interface as
  `renderer.js`.
- HDR pipeline: linear-light compositing in an `RGBA16F` framebuffer, tone mapping to sRGB on
  output.
- Renderer selection in `main.js` (`pickRenderer`): try WebGPU first, fall back to CPU;
  `?renderer=cpu|wgpu` override.
- `index.html` load order: add `renderer-wgpu.js` after `renderer.js`.

Out of scope (deferred):

- WebGL renderer (`renderer-gl.js`) — deferred; WebGPU is implemented first.
- Fable shader hidden-word effect, holographic persistent word — deferred (see `arch.1-plan.md`).
- Ergo features (A/B crossfade, editor undo, multi-line hidden text) — deferred (Phase 5).

## Target file map

- renderer-wgpu.js — owns the WebGPU HDR renderer: framebuffer, layer/match textures,
  compositing shader, tone mapping, render/refresh/wordMask. edit for GPU drawing and HDR.
- main.js — owns renderer selection (`pickRenderer`). edit to try WebGPU before CPU.
- index.html — owns script load order. edit to load `renderer-wgpu.js` after `renderer.js`.

`renderer.js` (CPU reference) is unchanged and remains the reference path: every visual
decision is made there first, and the WebGPU renderer must match it within tolerance.

## HDR pipeline

The frame is composited in linear light into an `RGBA16F` target, then tone-mapped and
gamma-encoded to sRGB in the final pass.

- **Linear-light compositing.** Layer `pix` bytes are 8-bit sRGB. They are uploaded as
  `RGBA8U` textures and decoded to linear in the shader (`sRGB -> linear`), then composited
  with the layer's blend op in half-float. Additive (`lighter`) and screen layers can now
  exceed 1.0; the bright crests of glow presets roll off instead of clipping to white.
- **Tone mapping.** One final full-screen pass maps HDR to display sRGB. ACES filmic is the
  default: it preserves bright highlights and gives the glow a filmic rolloff. A Reinhard
  option is kept as a simpler fallback. The tone-map and gamma are a single output shader
  step, not per-layer.
- **Reference.** The CPU renderer composites in 8-bit sRGB and clips. After tone mapping, the
  WebGPU output matches the CPU renderer within a per-channel tolerance on ordinary layers;
  on glow layers the WebGPU path is intentionally brighter where the CPU path clips. The
  hidden-word match is renderer-agnostic and must look identical on both.

## Renderer design

`createWgpuRenderer(canvas)` returns `{ render, renderMatch, refreshMatch, wordMask }`, or
`null` when WebGPU is unavailable (no `navigator.gpu`, or adapter/device request fails).
`main.js` falls back to `createRenderer(canvas)` on null.

- **Boot and device.** Request `navigator.gpu.requestAdapter()` then `requestDevice()`
  asynchronously; return null on any failure. The canvas is an `HTMLCanvasElement`; the
  WebGPU surface is created from it (`canvas.getContext('webgpu')` / `GPUCanvasContext`).
  Resize recreates the surface and framebuffer to the canvas backing size (DPR-capped).
- **Textures.** One texture per layer, uploaded when `l.dirty` (same trigger as the CPU
  renderer's `upload`). `RGBA8U` with repeat wrap and mipmaps (generated after upload) so
  scaled-down layers stay smooth. Stale textures for removed layers are released. Match
  tiles (lower/upper grey canvases) are uploaded as textures on `refreshMatch`.
- **Compositing shader.** One full-screen triangle, one program. Per layer, sample the layer
  texture at the layer's offset/scale, apply opacity and the blend op:
  - `normal` (source-over): standard alpha blend.
  - `screen`: `dst + src * (1 - dst)` in linear HDR.
  - `add` (lighter): `dst + src` in linear HDR (the HDR-relevant case).
  Depth fade, shadow and vignette match the CPU renderer's math, applied in linear space.
  Layers composite deep-to-top, the same order as the CPU renderer.
- **Match render.** The two match tiles drawn as repeating textures translated by the layer
  offsets, upper at 50% alpha — identical math to the CPU renderer, so the word behaves the
  same on both.
- **wordMask.** Rasterizes the hidden word to a `Uint8Array` mask. This is not a GPU concern
  (the mask feeds `match.js`, not the compositor); the WebGPU renderer reuses the same
  canvas2D rasterization as the CPU renderer so the mask is byte-identical.
- **No per-frame allocation.** Buffers, bind groups and scratch are created once at setup and
  mutated in place; the frame loop only updates offsets and draws.

## Renderer selection and boot

`main.js` `pickRenderer(canvas)`:

- Read `?renderer=` query. `cpu` forces the CPU renderer. `wgpu` forces WebGPU (fall back to
  CPU if unavailable, for testing).
- Otherwise try `createWgpuRenderer(canvas)` first; on null, use `createRenderer(canvas)`.
- `app.startLoop(renderer)` is unchanged: the frame loop calls `step(world, dt)` then
  `renderer.render(world)` (or `renderer.renderMatch(s)`), identical for CPU and WebGPU.

## Phased implementation

Phases are ordered for usefulness; each validates before the next starts.

### Phase 0 — WebGPU device and surface

`createWgpuRenderer` boots the adapter/device, creates the canvas surface and an
`RGBA16F` framebuffer sized to the canvas. Returns null on any WebGPU failure. Validation:
L1 — a node/headless smoke that the function returns null without WebGPU and does not throw;
manual pass: page boots and renders via CPU fallback when WebGPU is absent.

### Phase 1 — HDR playground compositing

Upload layer textures (RGBA8U + mipmaps), decode sRGB to linear, composite layers with the
three blend ops in the `RGBA16F` target, tone-map to sRGB on output. Match the CPU renderer's
composition (offset, scale, opacity, depth fade, shadow, vignette). Validation: L1; manual
parity pass: the same playground scene on CPU and WebGPU looks the same on ordinary layers,
and the WebGPU glow layers roll off where CPU clips.

### Phase 2 — match rendering and parity

Match tile textures, the two-tile 50%-alpha render, `refreshMatch` and `wordMask`. Validation:
L1; manual pass: reach LOCKED in both hidden variants on WebGPU, the word appears at alignment
and dissolves on desync exactly as on CPU.

### Phase 3 — selection wiring

`main.js` `pickRenderer` tries WebGPU first with `?renderer=cpu|wgpu` override; `index.html`
loads `renderer-wgpu.js`. Validation: L2 full suite + manual pass list.

## Validation

- L0 `node --check` on every touched file, every edit batch.
- L1 targeted smoke after behavior changes; the renderer is DOM/GPU-bound, so node tests cover
  only the DOM-free core — the WebGPU renderer is validated by the headless browser smoke and
  the manual parity pass.
- L2 full suite (`node --test tests/*.test.js`) when `index.html` load order or `main.js`
  (boot/wiring) is touched.
- One file per commit; moves are pure moves.

## Manual pass list

- WebGPU unavailable: page boots and renders via CPU fallback with no error.
- `?renderer=cpu` forces CPU; `?renderer=wgpu` forces WebGPU (falls back to CPU if absent).
- A playground scene renders on WebGPU with the same composition as CPU on ordinary layers.
- Glow presets (Tide, Kiln, Iris, Lichen) on WebGPU: bright crests roll off in HDR instead of
  clipping to white; the look is at least as good as CPU, not worse.
- Match: reach LOCKED in both hidden variants on WebGPU; the word appears at alignment,
  dissolves on desync, and holds when solved — identical behavior to CPU.
- Resize and DPR changes recreate the surface cleanly (no dropped frames, no stale textures).
- The frame loop stays smooth (no per-frame allocations); no WebGPU validation errors in the
  console.

## Notes

- The WebGL renderer (`renderer-gl.js`) remains deferred. Its design in `arch.1-plan.md` is
  the reference for what a GPU renderer over this world must do; the WebGPU renderer covers
  the same responsibilities in HDR and supersedes it.
- HDR is why WebGPU is chosen over WebGL here: `RGBA16F` framebuffers and linear-light
  compositing are straightforward in WebGPU, and the additive glow look is the main visual
  gain. If a future WebGL path is ever needed, it would be a non-HDR fallback.
- The CPU renderer stays the reference and is not changed to HDR; parity is defined as
  "matches within tolerance on ordinary layers, intentionally better on glow."
