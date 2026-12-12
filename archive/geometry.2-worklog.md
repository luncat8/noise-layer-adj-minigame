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

## Stage 4: periodic slab shadows and light sprites
plan id: geometry.2
changed: `renderer-wgpu-3d.js` — feature: periodic `r16float` SDF slab shadow march with symmetric front/back bevel intervals, thin-sheet alpha casters, 5-tap finite-source soft shadows, depth-tested additive point-light billboards.
changed: `renderer-wgpu.js` — integration: pass shared SDF array/sampler to the 3D pass and `syncSdf` before every 3D frame.
changed: `tests/webgpu-3d.test.js` — coverage: shadow/sprite WGSL contracts, sprite pipeline depth state, one sprite draw per light after mesh draws.
validation: `node --check` on touched files; targeted WebGPU 3D tests 4/4 pass; full suite 187/187 pass after the v7 version fix.
decisions: casters ride in the frame uniform (6 slabs × 12 floats) so one fragment marches every layer; sprites reuse the frame lights with camera right/up packed per frame.
coverage: mocked WebGPU only; no browser adapter pixel checks in this sandbox.
next: Stage 5 HUD switch and camera controls, then Stage 6 scene v7 and presets.

## Stage 5: HUD switch, canvas controls and Camera panel
plan id: geometry.2
changed: `index.html` — feature: `#mode-3d` in the Playground | 3D | Match selector, `#btn-camera` beside Solid, `#camera-panel` aside, `ui/camera-controls.js` script.
changed: `ui/camera-controls.js` — feature: Hero/Top/Side/Back views, FOV, Fog, Detail, 4× MSAA, Wireframe and the orbit/pan/zoom hint.
changed: `app.js` — feature: `scene3d` mode routing, camera state, unlit-emission default lighting snapshot/restore, orbit/pan/dolly/reset helpers, `render3D` frame loop with camera damping.
changed: `main.js` — feature: mode/camera wiring, orbit/pan/dolly/touch/`R`/click-spawn canvas routing, device-loss drop to Playground with `#mode-3d` disabled.
changed: `ui/panel.js` — fix: Flat edge note reads as extruded walls in 3D.
changed: `tests/boot.test.js` — coverage: disabled 3D button on CPU, fallback to Playground, Camera panel lifecycle, 3D preset camera restore.
validation: `node --check` on touched files; boot tests 10/10 pass; full suite 187/187 pass.
decisions: Solid stays live in 3D (thickness drives the mesh); camera orbit stays active while drift is paused.
next: Stage 6 scene v7 persistence, 3D presets and hardware evidence.

## Stage 6: scene v7, 3D presets and evidence
plan id: geometry.2
changed: `scene.js` — feature: `SCENE_VERSION` 7, `mode: 'scene3d'`, validated optional `camera` block with v3–v6 default migration.
changed: `presets.js` — feature: 4 `scene3d` presets (ceramic lattice, chamfer vault, flat canyon, gilded orbit) under a `3D` optgroup; CPU loads them into Playground.
changed: `tests/scene.test.js`, `tests/surface-lighting.test.js`, `tests/light-presets.test.js` — coverage: v7 camera round-trip, malformed camera rejection, v3–v6 compatibility, version assertions.
validation: `node --test tests/*.test.js` 187/187 pass.
decisions: camera block is captured only when a camera exists; older files default via `defaultCamera(world)`.
coverage: no real-adapter benchmark or DPR/HDR manual pass in this sandbox; `surface-smoke.js` 3D fixture remains open.
next: real-hardware pass (orbit/pan/touch, DPR 1/2, HDR, save/reopen v7 PNG) and the `surface-smoke.js` 3D benchmark fixture.

## Stage 6 fix: real-adapter setup (2026-12-08)
plan id: geometry.2
changed: `renderer-wgpu-3d.js` — fix: `shadowSlabBlock` assigned to a `let span`; Tint rejects the module, so every 3D pipeline failed and real adapters booted CPU.
changed: `renderer-wgpu.js` — fix: optional 3D pass setup is isolated (`has3D` from the pass, `onSetupError(error, stage)`), `render3D` no-ops without it; match/bounce sample levels use `0.0`.
changed: `main.js`, `app.js` — fix: the caught setup error reaches the status line, and the disabled 3D button names its cause instead of always claiming `Requires WebGPU`.
changed: `surface-smoke.js` — evidence: setup errors log their real message, `renderer 3d=ok|unavailable` is recorded, and a failing 3D pass fails the run after the Surface checks.
changed: `tests/webgpu.test.js`, `tests/wgsl.test.js` — coverage: 3D-only failure keeps composition, fatal setup reports its stage, every shader module validated by naga when installed.
validation: `node --test tests/*.test.js` 188 pass / 1 skip; with `naga-wasi-cli` 189/189; `node --check` on touched files.
decisions: mocked devices never compile WGSL, so shader-source validation is a separate optional test, not a GPU-harness assertion.
pitfalls: immutable `let`, integer sample level, swallowed optional-pass error; details in findings.
next: rerun `python3 run_surface-smoke.py` on the NVIDIA adapter for the 3D benchmark fixture, then the DPR 1.25 manual pass.

## Stage 7: focused mesh and wheel optimization
plan id: geometry.2
changed: `mesh-extrude.js` — optimization: direct wrapped finite differences for integer grid nodes and omit fully empty cells from the shell partition.
changed: `main.js`, `ui/camera-controls.js` — interaction: Ctrl+wheel zooms in 3D; default wheel adjusts cursor depth and Shift+wheel power.
changed: `tests/boot.test.js`, `experiments/mesh-extrude-bench.cjs`, `experiments/mesh-extrude-bench-pre.jsonl`, `experiments/mesh-extrude-bench-post.jsonl` — coverage/evidence: wheel routing, nine-run median extraction benchmark.
changed: `geometry.2-plan.md`, `AGENTS.md` — update: shipped controls, sparse traversal and current acceptance state.
validation: `node --test tests/*.test.js` 190 pass / 1 optional WGSL validator skip; mesh and boot targeted tests pass; `git diff --check` clean.
performance: nine-run pre/post medians at 128/256/512 were 10.499/38.085/142.580 ms → 9.735/27.241/91.763 ms (−7.3/−28.5/−35.6%); 256² meets the 35 ms target.
decisions: preserve extraction results exactly; 15 profile/shape hashes and all 3 benchmark mesh hashes match the prior output.
coverage: mock boot and Node extraction measurements; no real-adapter 3D frame timings or visual pass in this sandbox.
next: run the camera/light wheel manual pass and the 3D adapter benchmark on hardware.

## Stage 8: post-attempt 3D symptom fixes (2026-12-09)
plan id: geometry.2
changed: `renderer-wgpu-3d.js` — fix: transmission/rim/rimWidth/texel scale now write Layer.pad (base+20..23) and tint (base+12..15) stays white; they had landed in tint, multiplying albedo by (0,0,4) (blue renders) while pad stayed 0 (backlight/rim/transmission dead).
changed: `camera3d.js` — fix: `createCamera3d` records `stackDs` so later depth-scale changes are detected against the camera's stack centre.
changed: `app.js` — fix: `syncCameraStack` re-aims `target[2]` when depth scale moves the stack (called from enterScene3d and the frame loop; restoreCamera records stackDs); `cameraPointer` passes an indexed hit array (the `{x,y,z}` object left hit.x/y at 0, freezing the cursor light at centre); `leaveScene3d` promotes a restored emission state to Surface when Solid is on and remembers it for un-toggling.
validation: per-file `node --test` — 190 pass / 1 optional skip; browser pass (/tmp/verify3d.cjs, /tmp/verify-ds.cjs): entry framing tz=0.4, cursor tracks (0.35,0.60)->(0.85,0.98), 3D avg rgb 116/109/99 (green/red 0.94 vs 0.011 before), transmission +15% avg and rim edge glow visible, ds=0.5 re-aims tz=1 on the next frame, Solid ON in 3D -> Playground keeps Surface and Solid-off restores emission, no page errors.
decisions: sync fires only when depthScale actually changed so saved camera z-pans survive; frame[94] still reads the nonexistent `lighting.shadow` (shadows always on in 3D) — Shadows-seg wiring left for a user decision.
next: user answers on symptom-2 scope, Shadows gate wiring, and greying 2D-only sliders while in 3D.

## Stage 9: comb normals, Shadows gate, SDF ensure and parity plan (2026-12-09)
plan id: geometry.2
changed: `mesh-extrude.js` — fix: bevel flank slope is now `dh/ds` (negative), so rounded/chamfer flank normals point out of the material; the crest special case was already outward, so every rounded silhouette band disagreed ~180° between crest and flank (the comb/vvv artifact on rounded sides).
changed: `tests/mesh-extrude.test.js` — regression: all non-cap vertices of rounded/chamfer disks have outward radial normals; the normalization check reads stored attributes directly.
changed: `renderer-wgpu-3d.js` — fix: `frame[94]` (`shadow.z`, gates `shadowOcclusion`) reads `world.lightShadow === 'off'` instead of the nonexistent `lighting.shadow`, so the Shadows segment turns the 3D march off.
changed: `ui/scene-controls.js` — tooltips: the Mode row drops "the Shadows setting" from the Emission-only list; the Shadows row notes that off also disables the shadow march in 3D.
changed: `renderer-wgpu.js` — fix: `render3D` ensures `surfaceLayerSdf(l)` for visible layers before `syncSdf`; only the Surface renderer ever computed `l.sdf`, so `sdfArray` stayed zero in 3D — beveled layers never occluded (with `texels = 0` the band check skips every interior tap) and the rim `distCss` read zeros.
changed: `tests/webgpu.test.js` — regression: `render3D` sets `l.sdf` without a Surface pass; the mock pass gained `setVertexBuffer`/`setIndexBuffer`/`drawIndexed` stubs.
changed: `geometry.2-plan.md` — Stage 10 design: parity section mapping Quality, Bounce, Background light, Deep, Depth fade and Drop shadow to 3D analogues on the existing controls; stages 8–10 added to the implementation order; parity acceptance and manual-pass lines added to validation.
validation: per-file `node --test` — 21 files, 192 pass / 0 fail. Browser (SwiftShader): deterministic blob scene shadows on vs off differ on 53887 px (mean diff 94); default scene differs on 341328 px, luma 53 (both lights occluded) → 109 (gate off); pre-SDF-fix runs were byte-identical, which is how the missing `l.sdf` was found; gate values confirmed at upload (`gate 1→0`, `casters 4`); both tooltips verified in the DOM; no page errors.
decisions: parity is semantic, not pixel-exact, and reuses the existing controls — no new UI; Depth fade keeps driving Emission while Solid keeps the Camera Fog slider; Drop shadow stays emission-only, matching 2D; SDF ensure runs for all visible layers because the rim profile needs it on thin sheets too.
next: user review of the Stage 10 parity plan before implementation.

## Stage 10: 3D lighting parity and frame-owner extraction (2026-12-09)
plan id: geometry.2
changed: `renderer-wgpu-3d-frame.js` — feature/architecture: owns frame, light, caster and paired layer/shadow uniform packing plus preallocated draw records; maps Quality to 3/6/12 steps and keeps Emission-only flags out of Solid.
changed: `renderer-wgpu-3d.js` — feature: dynamic shadow budget, low single-tap softness, direct-diffuse-capped mirrored bounce, Emission backdrop/carrier/depth-fade shading, offset drop-shadow draws and symmetric front/back self-shadow bias.
changed: `ui/scene-controls.js` — copy: tooltips describe the live 3D meanings of Quality, Bounce, Ambient, Depth scale, Background light and Deep.
changed: `tests/webgpu-3d-frame.test.js`, `tests/webgpu-3d.test.js`, `tests/scene3d-lighting-browser.cjs` — coverage: packing contracts, paired slots, pipeline layout and deterministic SwiftShader control-isolation/side-shadow pixels.
changed: `index.html`, `tests/boot.test.js`, `tests/webgpu.test.js`, `tests/wgsl.test.js`, `geometry.2-plan.md`, `AGENTS.md`, `findings-pitfalls-skills.md` — wiring/design: load the frame owner before the GPU pass and document the shipped parity contract.
validation: `node --test tests/*.test.js` 197/197, including naga validation of every WGSL module; SwiftShader 320×240 pixel pass: shadows 20,738 px, bounce 534 px, quality 410 px, drop shadow 202 px, background 93 px, deep 15,214 px, fade 30,774 px; five out-of-mode toggles changed 0 px; no page or GPU validation errors.
decisions: Quality controls only light sampling while Camera Detail controls geometry; Background uses an exact screen-space radial pass instead of spending a point-light slot; Deep uses the carrier texture slot and world anchor; drop shadows use two aligned slots per layer and never mutate the original.
pitfalls: uniform quality is `f32` until converted to `i32`; shadow flags belong only on the copied slot; mirrored bounce needs a side-lit fixture because its direct-diffuse cap is zero on an unlit top face.
next: run the 3D adapter benchmark and DPR 1/2 manual pass on hardware, then continue with `text-layers.4-plan.md`.

## Stage 11: SDF solid receivers and symmetric shadow profile (2026-12-09)
plan id: geometry.2
changed: `renderer-wgpu-3d.js` — fix/architecture: reconstruct solid receiver position/normal from the periodic SDF, use world-derived geometry UVs, and drive receiver plus caster bevels from one half-thickness symmetric profile.
changed: `mesh-extrude.js` — fix: stored bevel normals now use the same half-thickness slope as the symmetric shell; vertex positions are unchanged.
changed: `tests/mesh-extrude.test.js`, `tests/webgpu-3d.test.js`, `tests/scene3d-sides-browser.cjs` — coverage: slope contract, SDF receiver wiring, low/high detail stability, convex no-self-shadow and concave self-shadow fixtures.
changed: `geometry.2-plan.md`, `AGENTS.md`, `findings-pitfalls-skills.md` — design: document the SDF receiver contract and profile-scale pitfall.
validation: `node --test tests/*.test.js` 199/199 with WGSL validation; SwiftShader side fixture low/high mean delta 0.206 → 0.041, max 7 → 3; convex shadow delta 0, concave lip changes 342 px; lighting-control pixel pass has no GPU/page errors.
decisions: the mesh remains the silhouette/topology source; colour UVs stay inward-pulled for alpha fringe, while geometry UVs come from world position minus drop offset. Shadow bias is unchanged because receiver/caster height agreement, not more bias, fixes the false self-shadow.
pitfalls: a symmetric mesh descending half thickness cannot share the 2D Surface full-thickness shadow profile; keep the 3D scale explicit and test the slope.
next: hardware-adapter DPR 1/2 visual pass on rounded/chamfer presets, especially grazing lights and narrow holes.

## Viewport and lighting follow-up
changed: `renderer-wgpu-3d-frame.js` — fix: culling uses centered layer origins; shared rim strength is packed for solid contours.
changed: `surface-lighting.js`, `app.js` — fix: explicit depth scale passes unchanged into Surface and 3D rendering, including after a view switch.
changed: `tests/webgpu-3d-frame.test.js`, `tests/surface-frame.test.js` — regressions: centered culling, exact `0.05` depth, zero ambient/softness, and shared rim values.
validation: `node --test tests/*.test.js` — 217 pass, 1 skip (WGSL validator absent); later solid-rim parity coverage is recorded in the geometry.1 follow-up.
decisions: geometry and culling share viewport coordinates; user depth scale is authoritative; rim controls are shared across thin and thick contour edges.

## Narrow-stage tile visibility
plan id: geometry.2 — perspective frustum and lighting.
changed: `renderer-wgpu-3d-frame.js` — fix: keep the centred origin and frustum/13×13 budget; do not use Fog as a hard visibility cutoff.
changed: `tests/webgpu-3d-frame.test.js`, `tests/scene3d-sides-browser.cjs` — test the tile under a real projected ray at three fog settings, and read the actual mobile canvas dimensions.
validation: on the 420×199 sticky canvas, Hero ray (0.14,0.12) hits tile (−1,−1). This instance was missing even at Fog 0. SwiftShader concave-shadow changes 2 → 304 pixels, convex delta 0, 3,102 shadowed pixels darkened, none brightened. Detail mean delta 0.0872, max 7. No validation errors.
decision: the shader mixes toward the background by fog strength; a low value cannot justify dropping whole meshes. The failure recorded in `archive/geometry.1-worklog.md` did not require changing shadow bias, reverting centred offsets or reducing the pixel threshold.
next: profile the larger visible instance range at grazing angles on hardware.
