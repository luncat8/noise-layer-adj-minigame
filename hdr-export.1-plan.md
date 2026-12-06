# hdr-export.1 — Deferred Ultra HDR JPEG image export

**Status: deferred; selected HDR save design.** Independent of rendering, lighting and
layer-text delivery. No exporter or vendored dependency is implied by this plan.
[Editable SDR PNG export](archive/png-export.1-plan.md) is a separate implemented contract;
existing CPU PNG save/open and renderer-independent scene import remain supported.

## Selected reference

[HDR-gainmap-toys](https://github.com/luncat8/HDR-gainmap-toys), pinned revision
`61ce827cf632ee6c75ae80cf0a304d083b4b3a2c`:

- [`hdr-gainmap-plugin.js`](https://github.com/luncat8/HDR-gainmap-toys/blob/61ce827cf632ee6c75ae80cf0a304d083b4b3a2c/hdr-gainmap-plugin.js):
  HDR→Save branch, especially `encodeFromHDR`, `hdrRange`, `hdrTonemapScale` and `save`.
  Derive the gain map from actual HDR/SDR luminance ratios, not a luminance-to-boost effect.
- [`src/ultrahdr.js`](https://github.com/luncat8/HDR-gainmap-toys/blob/61ce827cf632ee6c75ae80cf0a304d083b4b3a2c/src/ultrahdr.js):
  reusable `UHDR.buildUltraHDR`, `parseUltraHDR` and `applyGainMap`; JPEG primary image,
  secondary gain-map JPEG, Adobe `hdrgm` XMP and MPF offsets/directory assembly.
- [`examples/hdr-canvas-demo.html`](https://github.com/luncat8/HDR-gainmap-toys/blob/61ce827cf632ee6c75ae80cf0a304d083b4b3a2c/examples/hdr-canvas-demo.html):
  transfer-function calibration, SDR CSS twins and extended-sRGB capture reference.
- [`tests/node/ultrahdr.test.js`](https://github.com/luncat8/HDR-gainmap-toys/blob/61ce827cf632ee6c75ae80cf0a304d083b4b3a2c/tests/node/ultrahdr.test.js):
  container/decode regression reference. Test actual interoperability rather than claiming
  ISO certification solely from the source header.

Vendor the small UHDR library locally, with its MIT license/copyright and pinned provenance;
adapt the needed HDR encode math into a named owner. No runtime CDN, package loader or build.
Do not include both identical root/plugin copies of the drop-in plugin.

## Product and format

- **Save HDR JPEG** downloads an Ultra HDR `.jpg` (`image/jpeg`): a useful SDR base in ordinary
  viewers, with recoverable brighter highlights in gain-map-aware HDR viewers.
- This is a lossy image export, **not an editable scene save**. Do not embed PNG `nfSc` chunks
  in JPEG or pass JPEG through the existing Open PNG handler. Scene persistence stays PNG.
- Availability depends on renderer access to a float scene, not on an HDR monitor. A WebGPU
  renderer presenting SDR can still export its HDR intermediate; CPU offers its existing SDR
  PNG path, not synthetic HDR. A frame with no above-white energy is not advertised as bright HDR.
- Correlation Match remains SDR/reference-white. Initially disable HDR JPEG export there
  with an explanation; do not apply playground exposure or fabricate puzzle highlights.
  Future modes must opt into a declared color contract before using this exporter.
- Do not select browser `canvas.toBlob('image/png')`, ordinary JPEG alone, SDR→HDR curve
  authoring, screenshot-based HDR guessing, or browser AVIF encoding for this feature.
  AVIF/HEIF conversion and a standalone gain editor are out of scope.

## Capture boundary: owned linear scene, not swapchain interception

The generic plugin patches `getContext`, `configure`, `getCurrentTexture` and `queue.submit`,
adds swapchain COPY usages, and captures a fresh presented texture. That is appropriate to
its drop-in use case, but unnecessary here: the renderer already owns the float scene.
Do not import its global hooks, auto-scanner, extra WebGPU device, floating panel or curve UI.
Do not change canvas usage flags or normal animation/presentation to support export.

Capture a single pose from the final playground linear composition before display shoulder
or output encoding. Apply the existing vignette once and exposure once to obtain export
radiance H. This is a scene HDR export preserving authored energy, not a byte-for-byte
screenshot of the display-adapted canvas. Do not cap H at the active display headroom or
at 1, and do not apply the display shoulder a second time. Export content is independent
of the `dynamic-range` hint and active HDR/SDR canvas format.

`rgba16float` scene bytes are already linear: unpack half floats directly; no sRGB EOTF.
If a future capture source is the presented float `srgb` canvas instead, its extended-sRGB
values need exactly one EOTF, as in upstream `captureHDR`. Float storage alone does not
specify transfer function; never apply that canvas decode to this linear-scene capture.

## SDR base and gain derivation

Adapt upstream `encodeFromHDR`, with a fixed H=1 SDR shoulder and a chromaticity-preserving
scalar throughout. Do not copy its user-headroom-dependent per-channel clamp into this path.
For each finite, nonnegative linear HDR RGB pixel H:

1. Let p = max(H.r, H.g, H.b), and s = 1 / sqrt(1 + p²).
2. Base linear RGB B = H * s; encode B with the exact sRGB OETF into the base JPEG source.
   This matches the SDR export shoulder without an extra vignette/exposure application.
3. For nonblack pixels, log gain g = log2(Y(H) / Y(B)), using linear-sRGB luminance
   Y = 0.2126 R + 0.7152 G + 0.0722 B. Because B is a scalar multiple of H,
   one-channel gain restores hue as well as luminance before compression/quantization.
   Fully black pixels use neutral gain. Handle tiny finite values without NaN/Infinity.
4. Find the finite log-gain range; store normalized g in a grayscale gain JPEG. Start at
   full resolution, not downsampled, to protect narrow emitters and hard alpha-hole edges.
   Optional smaller gain maps require measured reconstruction/halo acceptance first.
5. Use `gamma: 1`, zero SDR/HDR offsets and SDR-base semantics. Supply explicit
   `GainMapMin/Max`, `HDRCapacityMin/Max` following the upstream decode-weight convention
   (`capacityMin = max(0, minLog)`, `capacityMax = maxLog`, nondegenerate range).
   Capacity/boost metadata comes from the encoded range, not display capability or a claim
   of measured nits. Flat/all-black scenes need a finite neutral map and safe range handling.
6. Encode base/gain JPEGs with browser encoders, then call the vendored
   `UHDR.buildUltraHDR(baseBytes, gainBytes, metadata)`. Validate MIME, non-null blobs,
   dimensions, ranges, output bounds and MPF/XMP structure before download.

JPEG and gain-map quantization mean reconstruction is approximate; never promise lossless
HDR RGB or exact correlation cancellation in an exported JPEG. Retain the SDR PNG option
for lossless preview pixels and scene metadata once its GPU exporter is implemented.

## Ownership and lifetime

- `renderer-wgpu.js`: planned asynchronous `captureLinearFrame()` for one immutable frame,
  with explicit width/height/color-space/transfer and captured exposure/vignette parameters.
  Use a dedicated on-demand texture or buffer so subsequent frames/resizes cannot overwrite
  data awaiting mapping. No snapshot-only per-frame allocation or shared mutable uniforms.
- `hdr-export.js` (planned): DOM-free linear-frame→SDR/gain math, bounds and metadata;
  receives bytes from the renderer and returns encoder-ready planes/metadata.
- `vendor/ultrahdr.js` + license/provenance (planned): pinned UHDR container implementation.
- `ui/hdr-export.js` (planned): JPEG canvas encoding, Save HDR JPEG action, busy/error state,
  size/quality selection, download and URL cleanup. No scene schema or renderer internals.
- `main.js` / `index.html`: only wiring and local script order; resolve the active renderer
  at action time. Planned names must pass the page's global/HTML-id collision check.

Share bounded readback mechanics with the PNG exporter only when both need them; do not
couple either export's completion to the other. Cap dimensions at 8192px and total pixels
at 8 megapixels before export allocations; define a separate total memory/encoded-file
budget, since PNG's 16 MiB scene-container limit is not an HDR JPEG format rule.
Resample in linear light before deriving either base or gain if reducing resolution.

Submit GPU copies before awaiting mapping, with 256-byte padded destination rows; unpack
`getMappedRange()` bytes, strip padding and unmap/destroy in `finally`. Lock concurrent
exports. Freeze pose/settings at submission, not live animation; cancel cleanly on device
loss, scene replacement or disposal. Resize must not destroy resources still being mapped.
No stale/blank fallback image may be labelled a successful HDR capture. Restore controls
according to the replacement renderer's capabilities after CPU fallback.

## Delivery and acceptance

1. Vendor/review the pinned UHDR builder/parser/decode tests and MIT notice; add pure math
   fixtures for black, flat grey, near-black, reference white, saturated emitters, alpha-hole
   transitions and highlights at linear 2/4/16. No capture/UI until reconstruction passes.
2. Implement explicit renderer-owned immutable readback, on both extended and SDR WebGPU
   presentation. Keep application motion, independent per-draw uniforms and pause untouched.
3. Add JPEG encoding/container assembly and separate Save HDR JPEG UI; keep editable PNG
   controls and scene import unchanged.
4. Validate real files with an independent gain-map decoder/viewer and a physical HDR display.

Automated checks:

- Reconstruct H from uncompressed B + gain via `UHDR.applyGainMap` at full capacity;
  verify luminance, hue ratios and above-white energy. Parse/save container round trips,
  MPF secondary offsets/sizes, XMP ranges, JPEG decoding and ordinary-viewer SDR base.
- Decode the actual lossy base/gain JPEGs and measure reconstruction errors, halos and
  saturated-highlight color; set documented tolerances from fixtures before choosing
  default quality. Parsing metadata alone is not HDR export validation.
- Same captured scene/EV gives the same planes/metadata on SDR vs extended presentation
  and under different display hints/headroom settings. No double OETF/EOTF, shoulder,
  vignette or exposure; linear values >1 survive capture.
- Save paused and running; immediate independent layer-motion regression before/after;
  repeated/concurrent save, resize, scene change, map/encoder failure and device loss.
  No extra animation loop, monkey-patched APIs, disabled controls left behind or leaked buffers.
- Match stays on its encoded SDR contract; CPU PNG/import regression tests continue passing.

Manual: ordinary viewers show the expected SDR base; compatible HDR viewers reconstruct
colored highlights brighter than reference white on capable hardware. Compare with the
source's calibration ladder/CSS twins and a trusted decoder; record browser/viewer/display
coverage. Do not infer physical HDR or universal viewer support from a float readback or
successful JPEG download alone.
