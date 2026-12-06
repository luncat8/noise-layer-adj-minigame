# png-export.1 — Deferred WebGPU SDR PNG export

**Status: deferred.** GPU snapshot/readback does not gate WebGPU composition, lighting or
layer text. Existing CPU PNG save/open and bounded scene metadata remain supported.
PNG import is renderer-independent; saving on WebGPU is unavailable until this contract
is implemented. The Save control identifies the CPU renderer override (`?renderer=cpu`).

HDR image saving uses a separate [Ultra HDR JPEG gain-map plan](hdr-export.1-plan.md),
selected from HDR-gainmap-toys. PNG remains an SDR preview plus editable scene, not the
HDR delivery format. Both GPU export features remain deferred.

## Output contract

- Export an explicitly SDR preview, never claim to preserve native HDR highlights in PNG.
- Present the current linear scene into a separate `rgba8unorm` render target using the
  existing shoulder with H=1, current exposure, one vignette and exactly one sRGB encoding.
- Correlation match bypasses exposure, shoulder, lighting and vignette; preserve encoded
  byte cancellation, decoding/encoding only at the presentation boundary.
- Build a dedicated SDR pipeline regardless of the active canvas format. A pipeline targeting
  `rgba16float` or `bgra8unorm` cannot render into an `rgba8unorm` export attachment.
- Embed the captured editable scene through `png.js` and `scene.js`, retaining the 16 MiB,
  8192px dimension and 8 megapixel limits. Never partly restore an invalid scene.

## Ownership and synchronization

- `renderer-wgpu.js`: asynchronous `snapshot()` returning a Canvas2D source; lazy SDR
  target and readback buffer, bounded allocation, cleanup on resize/dispose/device loss.
- `ui/scene-file.js`: await the snapshot before reading dimensions; lock concurrent saves,
  handle errors and release the lock without enabling unsupported actions.
- `main.js`: resolve the current renderer at save time, including after device-loss fallback.

Capture metadata and pixels from the same pose: submit the snapshot pass immediately after
rendering that pose, before awaiting GPU mapping. Do not resize/reuse/destroy a mapped or
in-flight buffer; define cancellation on resize, scene replacement and device loss. Do not
silently return a blank or stale CPU canvas after a GPU error.

Encode copies with `GPUCommandEncoder.copyTextureToBuffer`, with 256-byte padded rows in
the destination descriptor. Submit before `mapAsync`, read `getMappedRange()` as bytes,
strip row padding, and unmap in `finally`. Restore normal presentation settings independently
of the readback result. Allocate snapshot-only resources lazily, not every frame or resize.

## Acceptance

- Browser export from both extended and SDR GPU canvases: correct nonblank decoded preview
  and editable metadata, including painted alpha and correlation match at lock/desync.
- GPU preview uses H=1 even on an HDR canvas; compare with an independent SDR reference,
  not just a metadata round trip. No double vignette, gamma or exposure.
- Save while paused/running; repeat saves; resize/scene replacement/device loss during
  mapping; unsupported renderer and map failures produce an actionable status.
- CPU PNG save/open continues unchanged; export resolves the replacement CPU canvas after
  fallback. Oversized/corrupt files and scene data leave the live scene intact.

Related: [WebGPU rendering](renderer-webgpu.1-plan.md), [shared persistence](arch.1-core-plan.md),
[page controls](arch.1-ui-plan.md).
