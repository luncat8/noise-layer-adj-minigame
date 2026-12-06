# scene-file.1 — PNG scene save/load and ordinary image import

**Status: implemented contract.** PNG is an SDR preview plus a self-contained editable scene.
[SDR export](png-export.1-plan.md) supports CPU and WebGPU. [Ultra HDR JPEG gain maps](../hdr-export.1-plan.md)
remain a separate deferred image format, not editable scene persistence.

### Save contract

- Save the current pose as a bounded PNG with one private `nfSc` JSON scene chunk.
  Flush pending brush pixels, capture metadata, render that pose and submit/copy its pixels
  synchronously before any asynchronous encoding/readback can advance the animation.
- `noise-field/scene` version 3 stores both playground and match state, active mode, pause
  and instrument settings. Procedural playground layers store generator parameters and
  `paint: null`, not screenshot pixels. They regenerate deterministically on preparation.
- Custom/painted layers store lossless RGBA streams in `world.textures`; each layer's
  `paint` is a bounded table index. Equal pixel tiles share one asset, even with different
  generator settings. Shared assets use direct RGBA, never a generator-dependent delta;
  unique paint may use the smaller direct/delta representation. Restored buffers are
  independent so editing one layer never edits another.
- Exact match lower/upper/mask bytes remain embedded because word rasterization can differ
  between machines. The preview never replaces valid scene textures or correlation tiles.
- Version 3 is the supported editable schema; older/unknown versions report an error, not
  a partial restore or an automatic image import. Version changes are explicit, not silent
  reinterpretations of a version-2 paint string as a table index.
- Keep the 16 MiB encoded file, 8192px axis and 8 megapixel preview limits. Incompressible
  independent paint can still exceed the file cap: show a clear error, never silently omit it.
  CPU previews are downscaled to fit; oversized GPU viewports ask for a smaller window.

### Open contract

- Inspect file bytes rather than trusting a filename/MIME extension. Accept PNG, JPEG and
  WebP; do not execute SVG, fetch remote image resources or load external texture paths.
- A structurally valid PNG with supported `nfSc` metadata prepares the entire scene before
  changing live state. Validate the preview decode as well, then swap once and refresh UI
  and renderer caches. Import works independently of the current renderer.
- An image **without** scene metadata is a texture import. Decode it, check dimensions,
  resample/stretch the full image to the fixed 1024px square tile, preserve its alpha, and
  replace every playground layer's pixels, including hidden layers. Preserve layer count,
  generator settings, directions, speeds, scale, offsets, blends, opacity and world settings;
  cancel an active solve. Mark every replacement custom/dirty for future persistence.
- When opening an ordinary image in Match, use the existing playground preset and switch
  to Playground; leave the match puzzle and instrument state untouched. Pause is preserved.
  A generator rebuild intentionally replaces imported/painted pixels with procedural ones.
- Malformed metadata, unsupported versions, corrupt image data, excessive dimensions/size
  or decode failures are errors and leave live state intact. Do not silently treat a damaged
  scene file as a request to overwrite all current textures. Missing metadata is distinct
  from malformed metadata (including JSON `null`).
- Lock concurrent file operations; release the lock on success/failure, clear the input so
  the same file can be selected again, close bitmaps and revoke temporary object URLs.

### Ownership

- `png.js`: bounded container/CRC checks; strict extraction plus optional missing-metadata lookup.
- `scene.js`: versioned schema, shared lossless texture table, pure/atomic preparation and
  copy-on-import texture replacement. No DOM or image decoders.
- `ui/scene-file.js`: local raster decode/resample, snapshot encoding/download, file lock/status.
- `app.js`: atomic live scene/world replacement, mode/UI synchronization and redraw.
- `renderer-wgpu.js`: dedicated SDR snapshot presentation and isolated asynchronous readback.
- `main.js`: wire current-canvas lookup and pending-brush flush; no file-format implementation.

### Validation and manual passes

Automated: metadata-only regeneration, six equal high-entropy custom tiles deduplicated
under the file limit, exact independent RGBA restoration, edited alpha, bad references,
corrupt PNG/JSON/null/versions, ordinary PNG/JPEG/WebP routing, decoder/URL cleanup,
CPU save and asynchronous GPU pose/locking/error cleanup. Browser runners cover offline
CPU PNG round trips/imports and GPU SDR numerical/pixel/export checks when Chromium is available.

Manual: save/open each mode paused and running; save painted/custom transparent tiles;
import a nonsquare photo and a transparent image into the current preset; repeat the same
file; import from Match; verify selected editor preview refreshes. Compare GPU SDR previews
on extended/SDR canvases; resize, change presets or lose the device during save. Check
mobile file picking/status and real-hardware output. SDR PNG does not preserve HDR highlights
or renderer-specific display headroom; native HDR display evaluation remains separate.

