# renderer-webgpu.1 — WebGPU composition and native HDR presentation

## Goal and rendering contracts

Add an optional WebGPU renderer over the [shared core](archive/arch.1-core-plan.md), with automatic
CPU fallback. No WebGL renderer is required. Preserve scene geometry, alpha holes, layer
order and controls, rather than promising identical colors from two different blend spaces.

There are three distinct outputs:

- **WebGPU HDR playground:** linear-light `rgba16float` composition and an extended-range
  float canvas. Highlights above reference white survive presentation on a capable display.
- **WebGPU SDR playground:** the same HDR intermediate, highlight-compressed to an ordinary
  SDR canvas. This is HDR rendering with SDR presentation, not native display HDR.
- **Correlation match:** encoded-sRGB byte arithmetic, independent of playground exposure,
  lighting and tone mapping. Its exact cancellation is part of the puzzle mechanic.

WebGPU image export is out of scope for these stages: see the
[SDR PNG plan](archive/png-export.1-plan.md) and
[deferred Ultra HDR JPEG plan](hdr-export.1-plan.md). HDR JPEG captures owned linear scene
radiance before display mapping, not the SDR preview or a guessed gain from screenshots.

CPU remains the geometry/coverage reference and a usable SDR fallback. It does not define
linear-HDR playground colors. WebGPU is not uniquely capable of float rendering; native
extended-range canvas presentation is the relevant benefit here.

## Reference and corrections

Reference: [galaxy WebGPU example](https://github.com/luncat8/galaxy-star-movement-demo/blob/dec55eff2a1c24f8032a18c72678232ef69a7b84/simple/simple-friction-field-webGPU.html),
revision `dec55eff2a1c24f8032a18c72678232ef69a7b84`.

Useful reference decisions: separate float scene and presentation passes; canvas format
`rgba16float`, `colorSpace: 'srgb'`, `toneMapping: { mode: 'extended' }`, opaque output;
exposure before presentation; peak-based RGB scaling to preserve highlight chromaticity.
Its high-dynamic-range media query chooses a default, not a measured display headroom.
The reference's direct linear output is not the canvas transfer contract: an `srgb` canvas
expects encoded sRGB values even with `rgba16float` storage. Apply the output transfer once.

The design must not confuse a float intermediate with HDR output, encode gamma twice,
apply per-channel ACES clipping to colored emitters, or treat successful `configure()` as
proof that the display is physically showing HDR. Ordinary screen blending also cannot
create energy above 1 from bounded inputs; additive emission is the explicit HDR source.

## Owners and interface

- `renderer-wgpu.js`: device, shaders, textures, upload cache, composition, presentation,
  resize, disposal, device-loss notification. It does not change scene data.
- `renderer.js`: CPU reference. Share the existing mask rasterizer through a named owner
  `text-mask.js` (pure move first), rather than duplicating word layout.
- `text-mask.js`: Canvas2D glyph rasterization, shared by both renderers and later layer text.
- `main.js`: asynchronous selection/boot and wiring; no shader or simulation logic.
- `app.js`: one active renderer, loop suspension during replacement, refresh after a swap.
- `ui/scene-file.js`: imports scenes independently of the renderer; CPU/WebGPU PNG export follows
  the separate [SDR snapshot contract](archive/png-export.1-plan.md).
- `index.html`: local script order; mask helper before renderers, WebGPU after CPU.

`async createWgpuRenderer(canvas, onLost)` returns a renderer or null.
Keep `{ render, renderMatch, refreshMatch, wordMask }`; add `dispose()` and read-only
presentation state (`hdr`, `sdr`, or CPU equivalent) for diagnostics. GPU exposes
`canSnapshot: true` and an asynchronous `snapshot()` returning an SDR Canvas2D source. `refreshMatch` retains
the existing call contract. Unavailable WebGPU is normal, not a fatal boot error.

## Device, surface and fallback lifecycle

1. Honor `?renderer=cpu` without probing WebGPU. Otherwise request adapter/device only in a
   secure/trustworthy context where `navigator.gpu` is available. Keep file-friendly CPU boot.
2. Prepare WebGPU on a fresh unattached canvas. Compile pipelines asynchronously and use
   validation error scopes; asynchronous validation failures do not reliably throw from
   `configure()`. Check configuration where supported as well as error scopes.
3. Try an `rgba16float` extended canvas. If unsupported, use
   `navigator.gpu.getPreferredCanvasFormat()` with standard SDR presentation. The intermediate
   remains `rgba16float` in either case. If WebGPU setup fails, dispose partial resources and
   select CPU on an untouched/fresh canvas.
4. Attach the selected canvas before wiring hosts, scene-file export and the frame loop.
   Carry over id, class, dimensions and accessibility attributes. A canvas that acquired a
   WebGPU context cannot subsequently acquire a 2D context; returning null alone is not a
   sufficient fallback strategy.
5. On `device.lost`, suspend GPU frames, dispose idempotently, replace the canvas and select
   CPU once. Keep scene, pause state and offsets; refresh match resources and export target.
   Do not restart the app, add a second loop, or re-register UI listeners.

`?renderer=wgpu` requests WebGPU but still falls back with visible status when unavailable.
Show GPU presentation mode separately from display capability. `(dynamic-range: high)` is
only a capability hint; default requested headroom H to 4 with that hint and 1 otherwise,
with a 1–4 user override. Re-evaluate the hint on display changes unless overridden. Do not
advertise an exact measured headroom or guarantee physical brightness from this query.

## Color, alpha and textures

Use WebGPU format names: `rgba8unorm`, `rgba8unorm-srgb`, `rgba16float`.
Layer `pix` is straight-alpha encoded sRGB; alpha is linear coverage, never gamma-decoded.
At upload, convert RGB to linear, premultiply by alpha, and cache it in a float texture.
Generate mip levels explicitly (WebGPU has no automatic mipmap generation) by averaging
linear premultiplied RGBA. Filter premultiplied values with repeat addressing; holes must
not acquire dark/colored fringes. Dirty tiles alone regenerate uploads and mips. A conversion
render pass can sample `rgba8unorm-srgb` for automatic RGB decode, then write linear
premultiplied `rgba16float`; do not also decode manually. No float32 filtering feature is needed.

Blend a premultiplied sample S with effective alpha a over the opaque scene D:

- Normal: `S + D * (1 - a)`.
- Add: `D + S` (emission may exceed 1).
- Screen: use bounded straight source color C and coverage a,
  `D + a * C * (1 - clamp(D, 0, 1))`. This explicitly extends SDR screen without
  subtracting existing HDR energy when D > 1; it is artistic, not physical transport.

Opacity multiplies both premultiplied RGB and alpha. Depth fade mixes the accumulated
non-emissive scene toward linear `world.bg` between visible layers, matching CPU order.
Shadow uses the same alpha silhouette and screen offset (7, 11 CSS px), only for normal
layers. Vignette applies once after composition. Lighting adds an emission path specified
in [phase 3](lighting.3-plan.md); it is not implicitly created by normal/screen blending.

## Pass layout and resources

Use full-screen triangles and two reusable `rgba16float` ping-pong targets. For each visible
layer, read the previous scene and layer texture, then write the next scene. Never sample a
texture while using the same subresource as a render attachment. A single pipeline can
implement normal/add/screen and shifted alpha shadows with a blend-mode uniform; it still
requires successive draws, not one magic draw for every layer. Bind groups target both
ping-pong directions and are rebuilt only when resources change.

Transforms use CSS pixels with DPR-capped backing dimensions (cap 2). Tile sampling must
match `SPAN * scale`, offset sign, Y direction and repeating seams in `renderer.js`.
Recreate size-dependent targets only when backing size changes, destroy stale textures on
layer removal/scene swap, release all resources on disposal. Budget all full-resolution
float targets, mips and later emission buffers; do not allocate per layer per frame.
Reuse uniform arrays, upload staging and bind groups. Command encoders, render-pass encoders,
current canvas views and command buffers are necessarily created/acquired each GPU frame;
"no per-frame allocation" means no avoidable application-side heap churn, not zero WebGPU objects.

## Presentation

Apply exposure once: `C = max(sceneRGB * 2^EV, 0)`.
Use a chromaticity-preserving shoulder, as in the reference:

`p = max(C.r, C.g, C.b)`

`mappedPeak = p / sqrt(1 + (p / H)^2)`

`out = C * mappedPeak / max(p, epsilon)` (black remains black).

H is requested HDR headroom on extended output and exactly 1 on SDR. The mapping is
near-linear for small signals and asymptotically bounded by H, without independently
whitening RGB channels. Exposure/headroom are presentation settings, not puzzle state.

- Extended `rgba16float` output with canvas `colorSpace: 'srgb'`: encode linear RGB with
  the sRGB OETF exactly once, including values above 1, alpha 1. Float storage does not
  select a linear transfer function. Never clamp to 1 before extended presentation.
- Preferred SDR unorm output: apply the exact piecewise sRGB OETF once after the H=1
  shoulder; if an sRGB render-target view performs encoding, do not encode again in WGSL.
- GPU PNG screenshots/readback have their own [independent export contract](archive/png-export.1-plan.md).
  Ordinary rendering does not allocate snapshot-only targets or mapping buffers.
- Actual HDR image saving uses [Ultra HDR JPEG plus gain map](hdr-export.1-plan.md),
  derived from renderer-owned linear scene data; no swapchain interception is required.

## Correlation match is a separate path

`upperFromLower` inverts encoded bytes. Decoding the tiles to linear before a 50% blend
breaks cancellation: the mean of linear black/white is not encoded middle grey.

Upload match greyscale as `r8unorm` without sRGB conversion; sample with the same repeating
interpolation/coordinates as CPU, then compute `m = 0.5 * lower + 0.5 * upper` in encoded
space. Bypass playground exposure, shoulder, lighting, depth fade and vignette.
Decode m once into the linear intermediate, then encode once at presentation for either
non-sRGB SDR or extended float canvas output. The displayed result remains SDR/reference-white
on an HDR canvas. An sRGB target view performs its encoding automatically.
Use the same rasterized mask and seam margins on both renderers. No word alpha, contrast
or position may be driven by the drift/readout score.

## Implementation stages

- **Stage 0 — device and presentation:** async setup, validation scopes, float intermediate,
  extended/SDR outputs, resize/dispose and safe CPU fallback.
- **Stage 1 — playground:** linear premultiplied uploads/mips, ping-pong composition,
  screen/add policy, transforms, shadow, fade, vignette and presentation controls.
- **Stage 2 — match and integration:** encoded-byte match, shared mask owner, async boot,
  device-loss replacement and renderer overrides. GPU PNG export follows its separate contract.
- **Phase 3:** [light sources](lighting.3-plan.md).
- **Phase 4:** [solid-layer text](text-layers.4-plan.md).

## Validation and manual pass

- Node tests: color-transfer endpoints/round trips, premultiplied alpha edges, blend
  equations including D > 1, shoulder hue ratios and H bounds, encoded match cancellation.
- Boot smoke: missing API, adapter/device/pipeline/configuration failure, SDR-only WebGPU,
  forced CPU, and device loss after successful rendering. Assert one canvas/loop, preserved
  scene/pause state, usable import on GPU, and CPU save/open after every fallback.
- Browser GPU tests: validation errors fail the run; inspect float readback to prove values
  above 1 survive before presentation. HDR screenshots alone cannot prove physical HDR.
- Compare CPU/GPU geometry with fixed transforms, opacity and holes, not arbitrary tight
  per-channel parity for linear vs encoded blending. Match screenshots do require close
  SDR parity, flat outside-word grey at lock and identical alignment/desync behavior.
- Manually compare extended output on a real HDR display with SDR H=1 output; saturated
  additive highlights stay colored and brighter than reference white. On SDR displays,
  explicitly label SDR presentation and retain smooth highlight rolloff.
- Exercise DPR/resize/display changes, layer removal, transparent painted edges, repeat
  seams, presets, both match variants, PNG import and runtime device loss; check CPU
  save/open after fallback. GPU export acceptance belongs to its separate plan.
- Run `node --check` on touched JS, targeted smoke per stage, and the full existing suite
  for shared mask moves or boot/load-order changes. Record actual GPU/browser/display
  coverage; software/no-GPU tests do not count as HDR validation.
