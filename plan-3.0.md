# 3.0 — Shareable scenes, then portable PNGs

## Order and boundaries
1. Versioned scene serialization and URL sharing.
2. PNG export with metadata and safe restoration.
3. Optional visual presets and usability/performance improvements supported by measurements.

Retain offline classic scripts and a build-free application. Do not introduce cloud accounts or storage services for sharing.

## 3.1 — Settings in a URL
A dedicated `scene-codec.js` owns a versioned data schema, validation and round-trip encode/decode. Include tile size, layer order, generator/seed/color/holes, opacity, velocity, phase, scene-wide depth-dimming step and active mode. Puzzle data must include the pair seed, word-generation inputs, target and candidate vectors, and trial phase. Restore without depending on a particular viewport or animation timestamp.

Use a URL fragment so settings are not sent as a server query. Keep generation deterministic. Define URL-size limits and reject over-limit imports before allocating canvases. Provide Copy Link and a plain-text fallback where clipboard access is unavailable under `file://`.

Painted pixels are not reproducible from a generator seed. Share settings-only URLs with an explicit warning when painted edits exist; do not silently claim a complete scene. Full painted restoration belongs in PNG packaging. Define an explicit dirty-paint flag, cleared only by regeneration or successful replacement.

Validation: round trips for every material and mode, invalid/unknown versions, out-of-range numbers, nonfinite values, malformed fragments, oversized data, and pixel-equivalent deterministic restoration. Manual: paste into a new tab, including `file://`, and compare motion from a paused starting phase.

## 3.2 — PNG export and restore
Distinguish two actions:
- Export Artwork: a normal PNG of the visible composition at a chosen resolution and phase.
- Save Editable Scene: a PNG preview plus a versioned metadata payload containing the scene schema and edited tile data.

`png-scene.js` owns PNG chunk parsing/writing, CRC checks and payload framing. Use a documented application-specific ancillary chunk, with a locally vendored and licensed codec only if browser APIs are insufficient. Do not confuse a flattened screenshot with editable layers. Do not rely on image-hosting services preserving ancillary metadata.

Restore through a local file picker. Validate the PNG signature, chunk lengths/CRC, format version, dimensions, maximum decompressed bytes, tile count and exact payload shape before decoding or allocating. Reject malformed/oversized files with a useful message. Preview imports before replacing current work. Ordinary PNGs open as images only when the user explicitly chooses image import; absent metadata must never invent a restored scene.

Pixel data should preserve per-layer RGBA, including brush edits. Float phase/velocity values round-trip through the scene schema. Cache files and large golden-image fixtures stay outside Git.

Validation: edited-tile and settings round trips; unknown metadata ignored by normal PNG viewers; absent/stripped metadata, corrupt CRC, truncation and oversized payload rejection; exported artwork alpha policy; opening a saved scene offline in a fresh tab.

## 3.3 — Subsequent candidates
- Curated art presets and a reset action that confirms discarding paint.
- Undo/redo for brush strokes with a bounded memory budget.
- More distributions only with a concrete visual purpose and documented statistics.
- Better keyboard access to the tile editor, using a visible movable brush cursor.
- Rendering changes only after profiling the cached tile shading and full-screen pattern drawing on slower devices; preserve alpha and wrapping pixel tests.
- Additional game constraints or scoring only after the phase-2 illusion passes human legibility checks.

These are independent choices, not prerequisites for export or a commitment to add a framework.
