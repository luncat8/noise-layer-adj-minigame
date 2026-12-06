# png-export.1 — WebGPU SDR PNG export

**Status: implemented contract.** CPU and WebGPU save an SDR preview plus the editable
[scene-file payload](scene-file.1-plan.md). Import is renderer-independent.

HDR image saving uses the separate deferred [Ultra HDR JPEG gain-map plan](../hdr-export.1-plan.md).
PNG is not the HDR delivery format.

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
  pipeline and per-save target/readback/uniform resources, bounded allocation and cleanup.
- `ui/scene-file.js`: await the snapshot before reading dimensions; lock concurrent saves,
  handle errors and release the lock without enabling unsupported actions.
- `main.js`: resolve the current renderer at save time, including after device-loss fallback.

Capture metadata and pixels from the same pose: submit the snapshot pass immediately after
rendering that pose, before awaiting GPU mapping. Do not resize or reuse a mapped/in-flight
buffer. Each export owns its resources; resize
and scene replacement after submission are allowed and the captured pose finishes unchanged.
Disposal/device loss destroys pending resources and rejects the export; a later save resolves
the current fallback renderer. Do not silently return a blank or stale CPU canvas after a GPU error.

Encode copies with `GPUCommandEncoder.copyTextureToBuffer`, with 256-byte padded rows in
the destination descriptor. Submit before `mapAsync`, read `getMappedRange()` as bytes,
strip row padding, and unmap in `finally`. Use a dedicated settings buffer, so live
presentation is never modified by export. Allocate
snapshot-only resources lazily, not every frame or resize. Reject concurrent snapshots.
Destroy per-save resources in `finally`; cache only the SDR pipeline. Reject GPU snapshots
over the preview dimension/pixel caps before allocating readback resources.

## Acceptance

- Browser export from both extended and SDR GPU canvases: correct nonblank decoded preview
  and editable metadata, including painted alpha and correlation match at lock/desync.
- GPU preview uses H=1 even on an HDR canvas; compare with an independent SDR reference,
  not just a metadata round trip. No double vignette, gamma or exposure.
- Save while paused/running; repeat saves; resize/scene replacement/device loss during
  mapping; unsupported renderer and map failures produce an actionable status.
- CPU PNG save/open retains its rendering path; export resolves the replacement CPU canvas after
  fallback. Oversized/corrupt files and scene data leave the live scene intact.

Related: [WebGPU rendering](../renderer-webgpu.1-plan.md), [shared persistence](arch.1-core-plan.md),
[page controls](arch.1-ui-plan.md).
