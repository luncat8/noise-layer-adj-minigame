## Stage 1: standalone perspective camera
plan id: geometry.2
review: geometry.1 curved-normal comb reduced with matching CPU/WGSL stencils; evidence in `archive/geometry.1-worklog.md`.
changed: `camera3d.js` — feature: bounded orbit state, Hero/Top/Side/Back presets, shortest-path exponential damping, WebGPU matrices/inverses, screen rays, plane hits, clipped frustum/slab tile bounds, strict capture validation.
changed: `tests/camera3d.test.js` — coverage: right-handed orthonormal basis, near/far NDC, inverse round-trip, rear/center rays, screen axes, clamps, grazing bounds, empty slabs and buffer reuse.
validation: syntax checks pass; targeted camera tests 5/5 pass; final handoff suite 180/180 pass.
decisions: camera matrix/ray/frustum updates mutate preallocated buffers; capture/validation may allocate. Frustum/slab intersections include all 12 frustum edges, not only screen-corner ray hits.
next: Stage 2 standalone periodic mesh extraction, then Stage 3 GPU integration (no new page scripts until the renderer consumes them).

## Stage 2: periodic extrusion foundations
plan id: geometry.2
changed: `mesh-extrude.js` — feature: area alpha filter, sub-pixel seeded periodic EDT, asymptotic Marching Squares, merged caps with stitched borders, symmetric normalized flat/chamfer/rounded shells, crease normals, capped downgrade/sheet fallback and lazy cache.
changed: `surface-geometry.js` — shared ownership: export existing squared-distance line transform for reuse; no math change.
changed: `world.js`, `ui/panel.js`, `scene.js` — fix: clear mesh cache on regeneration, in-place paint and scene/image preparation.
changed: `tests/mesh-extrude.test.js`, `tests/scene.test.js` — topology/profile/UV/seam/alias/saddle/budget/cache and classic-script lifecycle coverage.
changed: `geometry.2-plan.md`, `AGENTS.md`, `findings-pitfalls-skills.md` — clarify sample-center origin, UV-slope units, periodic topology, alpha tie bias and implemented owners.
changed: `experiments/mesh-extrude-bench.cjs`, `.jsonl` — reproducible rounded-disk extraction benchmark and decision evidence.
validation: syntax/diff checks pass; full suite 180/180 pass; final boundary-fan change and classic-script assertion pass in targeted mesh tests (14/14).
validation: warm median build at 128/256/512 = 38.736/49.430/167.834 ms; triangles = 5336/15444/47520; 256 mesh = 452976 bytes; full opaque tile = 4 triangles.
decisions: retain medium=256; sandbox measurement exceeds the 35 ms target, so extraction performance acceptance remains open before live slider rebuilding. No page boot, renderer or schema-version changes.
pitfalls: shader must apply `originOffset` to mesh positions and scale UV slopes by `T / period`; periodic seam cuts are welded only across neighboring instances. See findings for float32 alpha ties.
next: Stage 3 WebGPU mesh buffers/depth/MSAA/instancing/PBR and lifecycle tests; profile extraction before interactive integration, then Stage 4 shadows/sprites.

## Stage 3: WebGPU mesh render path
plan id: geometry.2
changed: `renderer-wgpu-3d.js` — feature: indexed 3D meshes, instanced periodic tiles, lazy keyed GPU buffers/eviction, shared `rgba16float` output, `depth24plus`, optional 4× resolve, direct PBR, emissive materials, alpha-tested thin sheets, border-clamped albedo, horizon fog and wire overlay.
changed: `renderer-wgpu.js`, `renderer.js`, `index.html` — integration: GPU `render3D`/`has3D`, CPU `has3D: false`, load camera/mesh/3D owners; existing UI mode remains Stage 5.
changed: `tests/webgpu-3d.test.js`, `tests/webgpu.test.js`, `tests/boot.test.js` — cover pass layout, instancing, MSAA/depth resize, mesh cache replacement/eviction/dispose, thin planes, HDR target delegation and script order.
changed: `AGENTS.md` — owner map and current-stage handoff.
validation: `node --check` on touched JavaScript; `node --test tests/*.test.js` 184/184 pass; targeted WebGPU tests 20/20 pass after the final renderer refinement; `git diff --check` clean.
decisions: 4× pipeline/targets are optional and fall back to single-sample; pass uniforms, tile offsets and descriptors are reused in the frame loop. Layer alpha stays premultiplied through the target blend.
coverage: mocked WebGPU only; Playwright/Chromium was not installed, so no browser adapter verification. Stage 4 owns real-browser pixel checks; hardware timing/display checks remain open.
next: Stage 4 periodic SDF slab shadows and depth-tested point-light sprites, then Stage 5 app mode/camera controls.
