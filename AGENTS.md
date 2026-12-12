# AGENTS.md

these are not strict rules, use best.

## style

- use a single tab indentation. LF end.
const $ = id => document.getElementById(id);
- avoid deep nesting of braces { } and long if-else; flatten with early returns, helper functions, or flat data tables.
- avoid duplication of code.
- avoid allocations in the hot path (per-frame loop, sim, render): no new {}, [], object literals, closures, or string concat in the frame loop; reuse preallocated buffers / typed arrays / scratch objects; allocate once at setup, mutate in place per frame.
- comments say why and decisions only. what-code-does belongs in names.
- 0-2 comments per function is normal. 3+ usually means names or structure are wrong — rename or restructure, don't comment.
- no banners, no commented-out code, no TODOs in code — that goes to plan or findings instead.

good:
	// 2x step: halves samples, still >60fps (plan 0.3, log 11-02)
not good:
	// increment i
	// loop over items

- no legacy support, no old versions, no outdated browsers, no leftovers and no over protecting from unreal edge cases. we need clean architecture.

good:
obj.action(obj.data)
obj.data.action()

not good:
getObj().data().action()

## runtime

- file:// friendly, classic <script> tags, no modules, no build.
- guard module.exports so files also run under node.
- no internet links: vendor any lib as a local js file.

## architecture

- index.html defines script load order. plain top-level globals, no per-file IIFE, no modules.
- one composer file owns root, $, shared objects and the boot tail. it implements nothing.
- feature files own their state and DOM refs. never reach into another file's internals.
- shared code gets a named owner. no junk drawers: no state.js, utils.js, misc.js, common.js.
- no definition-time cross-file reads: other files' code is called from inside functions only.
- top-level names must not collide with index.html ids (window[id] binding). check before adding any global. on collision: rename the newer binding; collision patterns -> findings.

## files

- every source file starts with a 1-2 line header:
	// owns: input handling and rebinding
	// edit for: key maps, bind changes
- relevance is decided from head -12. never read a full file just to learn what it is.

- keep this map updated when ownership changes:
	main.js — owns boot/wiring only. edit for load order, boot, wiring.
	ui.js — owns <ui concern>. edit for <ui changes>.
- new code goes to its owner, never appended "because the file is already there". no owner exists -> new file + header + map entry.
- Keep files under ~600 lines where practical. Go beyond that only with a reason
- moves are pure moves: contiguous ranges, snap to enclosing declarations, no behavior change.
- refactor or dedup mixed into a move = defect. separate plan, record the idea as a finding.

- findings-pitfalls-skills.md — notes and pitfalls for LLM agents. write here if found a good way to do something.
- archive/ — implemented plans, worklogs.

## plans

- plan*.md is NOT the implementation log. final plan = standalone design artifact, written as if implemented today: no references to chat, to what was tried, or to what was done. usable for a fork or reimplementation.
- plan numbers (0.1, gui.1) identify subjects, not version or execution order. ok to continue old numbers by subject and implement in any useful order.
- drafts (0.1.x-draft.md) — human thoughts about goals and design. user prompts may be stored as drafts to keep a reference of the global task.

## worklogs

- worklog = index + evidence, not a diary. it has two future readers: the agent bisecting a regression into this change, and whoever forks or reimplements.
- worklog is named after its plan: archive/0.1.0-plan.md -> archive/0.1.0-worklog.md.
- entry <= 15 lines:
	plan id
	changed: file + nature (move/feature/fix), one line each
	validation: what ran, result, key numbers
	decisions and why — the only part anyone rereads
	pitfalls: one line here, full note in findings
	next step suggestion
- never record: plan restatement, attempt narrative, code walkthrough. git already has the diff.
- placement of process text:
	archive/ — how it was done
	findings — reusable lessons
	README — how to run only, <=10 lines, changes only when run instructions change
	in-game help / tooltips — written as if the product shipped today
- dev-process text anywhere else (README, in-game help, UI, tooltips) = defect.
- "we added a button to sum a and b" never exists outside archive/.

## experiments

- experiments/ — node measurement scripts, never loaded by the page.
- logs are machine format: fixed keys, fixed units, one line per metric.
	fps_pre=58 fps_post=61 step=2x plan=0.3
	a log a human must parse is a defect.
- comparison = a ~15-line node script: diff two logs by key, flag |delta| > 5%. conclusion (1 sentence + numbers) -> findings, raw stays in logs.
- keep only runs that produced a decision. prune the rest when the plan closes.

## validation

- scope = blast radius of the change. never "run everything to be safe".
	L0	node --check on touched files. every edit batch. seconds.
	L1	targeted smoke of the touched area (dom_smoke etc.). after a behavior change or a code move.
	L2	full suite + manual pass list. plan completion, handoff, or shared/boot files touched (index.html, load order, composer).
- leaf file touched -> L1 max. shared/boot touched -> L2.
- previous stage's validation stands until something it covers changes. no reruns to feel safe.
- batch checks at checkpoints, never per file inside one move. full tests after every work = CPU defect.
- manual pass list (what to verify by hand: look, sound, feel) lives in the plan.
- one file per commit (bisectable).

## workflow

- start work with review of the previous task: it was done by another agent and you can find a better way or real issues.
- same review polices compliance — comment budget, worklog format, placement. fix in place, one line in your own worklog. no test reruns: previous stage already validated it, rerun only what your fix itself touches.
- review the next step plan. improve it only with a concrete reason, then implement.
- record steps and validation in `archive/*-worklog.md` per `## worklogs`.
- end the job with a next step suggestion.

## sandbox

- git push returns "Invalid username or token" is ok, no need to investigate or report - i will apply manually

## current workstream

The baseline snapshot, shared CPU core, CPU renderer and fable UI are implemented (historical arch.1 phases 0–3). `arch.1-plan.md` is the subject index; core, CPU rendering, UI, ergonomics, classic and deferred ideas have separate plans. Implementation evidence remains in `archive/arch.1-worklog.md`.

`renderer-webgpu.1-plan.md` stages 0–2 specify optional WebGPU with native extended-range
HDR/SDR presentation, linear premultiplied playground composition and native encoded-byte
match. Implementation evidence is in `archive/renderer-webgpu.1-worklog.md`; real HDR display
checks remain manual. WebGPU SDR PNG export (`archive/png-export.1-plan.md`) and scene files
(`archive/scene-file.1-plan.md`) are implemented: version 3 metadata regenerates procedural
tiles and embeds shared custom/painted textures. Metadata-free PNG/JPEG/WebP images replace
current playground textures; remaining rendering and puzzle candidates are in `arch.1-deferred-plan.md`.
Ultra HDR JPEG gain-map export (`hdr-export.1-plan.md`) remains deferred independently of
lighting and layer text; HDR JPEG is an image export, not editable scene persistence.
Phase 3 sources (`lighting.3-plan.md`) are implemented; evidence and remaining hardware
checks are in `archive/lighting.3-worklog.md`. Dynamic lights and light shadows
(`lighting.4-plan.md`) are implemented; evidence is in `archive/lighting.4-worklog.md`.
Lighting.5 Surface mode (`lighting.5-plan.md`) Gates 1-3 are implemented: reference math and
schema (Gate 1), direct hard-shadow Surface on the CPU reference and WebGPU (Gate 2), and
finite-source soft-shadow diffusion with quality-mapped disk sampling on both renderers
(Gate 3), and reduced-resolution one-bounce diffuse reflection with coverage-aware
upsampling and an energy cap (Gate 4). Browser checks: `tests/surface-browser.cjs`
(CPU/GPU parity, soft-shadow and bounce fixtures) via `tests/chromium-launch.cjs`; software
timings via `experiments/surface-bench.cjs`. Real-adapter checks, benchmark, logs and
screenshots: `python3 run_surface-smoke.py` (`surface-smoke.html`). Lighting.6 backlit rim
(`lighting.6-plan.md`) is implemented: a bounded coverage-edge shape on thin-sheet backlight,
CPU and WebGPU, persisted as material `rim` in the v5 scene schema; evidence is in
`archive/lighting.6-worklog.md`. Lighting.8 (`lighting.8-plan.md`) refines the rim with a
radial coverage probe and source-facing bias, and adds background-only and cursor-only rim
scenes; evidence is in `archive/lighting.8-worklog.md`. Lighting.9 (`lighting.9-plan.md`)
refines the rim to a material-side alpha-edge highlight independent of flat transmission,
mirrored through CPU and WebGPU; evidence is in `archive/lighting.9-worklog.md`. Lighting.10
(`lighting.10-plan.md`) adds a width-controlled bright rim and a quick-access dock with optional
cross-scene light-setting retention; evidence is in `archive/lighting.10-worklog.md`. Lighting.11
(`lighting.11-plan.md`) replaces the rim probe with a border-distance march: a constant-bright
plateau with a hot first pixel at narrow widths, power falloff to the set width beyond it, and a
strong source-facing lobe, mirrored through CPU and WebGPU; evidence is in
`archive/lighting.11-worklog.md`. A shadow-filling
bounce that can lift fully occluded receivers is a candidate in `arch.1-deferred-plan.md` (lighting.7), not
implemented. Geometry.1 (`geometry.1-plan.md`) solid layers are implemented end to end (Stages 1–6; evidence in `archive/geometry.1-worklog.md`): alpha SDF cache, CPU reference bevel shading, WebGPU `r16float` SDF mirror/WGSL bevel BRDF, bounded height-aware solid occlusion + concave hole self-shadowing (`SURFACE_SHADOW_STEPS = 6`), v6 scene persistence (`v3`–`v5` compat), per-layer Editor controls (Thickness, Edge `Flat | < | Rounded`, Bevel, disabled/restored Backlight & Rim, Flat sharp/shadow-only note), Quick-light visible-layer mirroring, top-bar `#btn-solid` toggle, and 4 solid presets under the `Solid` optgroup; manual DPR 1/2 visual checks remain. `geometry.2-plan.md` Stages 1–11 are implemented (evidence in `archive/geometry.2-worklog.md`): perspective camera/extrusion math, cache invalidation, the WebGPU instanced mesh pass rendering into the shared HDR target with depth, optional 4× MSAA, cached mesh buffers, PBR, thin sheets, fog and wireframe, periodic SDF slab shadows with finite-source soft shadows and depth-tested light sprites, the `3D` HUD mode with orbit/pan, Ctrl+wheel zoom, default wheel light-depth control, touch/`R`/click-spawn controls and the Camera panel, v7 scene persistence with a validated camera block, and 4 built-in `3D` presets. Stage 9 fixes rounded flank normals, the Shadows gate and lazy 3D SDF uploads; Stage 10 maps Quality, Bounce, Background light, Deep, Depth fade and Drop shadow into 3D through `renderer-wgpu-3d-frame.js`, with CPU packing, WGSL and SwiftShader pixel coverage. Mesh extraction now meets the 256²/35 ms target in the Node benchmark; the `surface-smoke.js` 3D GPU benchmark, adapter timings and DPR/HDR manual passes remain open. A real NVIDIA adapter surfaced a Stage 4 WGSL `let` reassignment that broke every 3D pipeline and silently booted CPU; fixed, with `tests/wgsl.test.js` validating shader sources and 3D setup isolated from the Surface renderer. Geometry.2 Stage 11 made the SDF the solid receiver/caster surface; geometry.3 (`geometry.3-plan.md`, evidence in `archive/geometry.3-worklog.md`) supersedes its receiver-normal path: rasterized mesh positions remain authoritative, a retained procedural contour field plus blurred painted fallback supplies smooth lateral normals and a normal-only profile distance, true caps use constant normals, and self-shadow rays bias along the metric SDF normal. SwiftShader side/shadow and lighting-control checks pass; hardware DPR/grazing-light checks remain manual. Next is `text-layers.4-plan.md` (phase 4 complementary solid-layer text with Manual and Auto phase variants). WebGL, editor ergonomics and the standalone classic page remain deferred.

Lighting.13 (`lighting.13-plan.md`, `archive/lighting.13-worklog.md`) makes Ctrl hover strictly X=size / Y=brightness, adds emission-mode ambient, contour rim and softness feathering, gathers lights before the CPU Surface early-return, and lets 3D Solid use background, deep and depth-fade slots. Lighting.12 (`lighting.12-plan.md`, `archive/lighting.12-worklog.md`) tunes subtle shadow softness and relative cursor hover. Geometry.4 (`geometry.4-plan.md`, `archive/geometry.4-worklog.md`) shares 40% face bevels and a 20% central wall across Surface/3D, caps narrow features and refits bevel sliders without rebuilding topology. Geometry.5 (`geometry.5-plan.md`, `archive/geometry.5-worklog.md`) renames the quick-light dock to Quick access, adds the edges-only Wireframe view there, and packs 3D tile instances back to back behind a per-update frustum-corner cache with lazily built edge indices. Hardware DPR/grazing-light visual checks remain manual.

Validate runtime changes with `node --test tests/*.test.js`; subject plans own their manual passes.
WGSL sources: `npm i --no-save naga-wasi-cli` then `node --test tests/wgsl.test.js` validates every shader module (skipped when the validator is absent). Documentation-only changes require link/consistency checks rather than runtime reruns.

if something is not clear or you have better idea than draft - ask user with few variants, do not guess what user mean.


## housekeeping

- this file is editable law: a rule that produced a bad outcome gets fixed in place, never worked around.
- prune dead rules when a plan closes.

## source map

- index.html — owns page shell, mount containers and script load order. edit for load order and static markup.
- main.js — owns root refs, renderer selection, event/host wiring and boot tail. edit for wiring, boot order and input bindings.
- app.js — owns session state, mode/UI/pause toggles, busy actions, atomic scene swap and frame loop. edit for action flows and loop order.
- noise.js — owns spectral tile synthesis (FFT noise, cellular + grid-window `squares` holes, shaping, raw pixel output). edit for texture algorithms.
- world.js — owns playground layer model, palettes, recipes, solve sweep and per-frame sim. edit for layer behaviour and tuning.
- lighting.js — owns light-source placement math, dynamic light state (spawn, cursor, staged off, shadow math), carrier selection, emission transmission and bounded lighting settings; see lighting.3-plan.md, lighting.4-plan.md, lighting.5-plan.md. edit for source geometry, occlusion, dynamic lights, lighting settings.
- light-presets.js — owns light-preset overrides, scene-light snapshots, cursor restoration and cross-scene light settings. edit for preset selection and persistent lighting behavior.
- surface-lighting.js — owns DOM-free reference math for Surface lighting: layer/background geometry, distance falloff, thin segment visibility and bounded height-aware solid slab occlusion (`shadowOcclusion`, `SURFACE_SHADOW_STEPS`), diffuse/specular BRDF for a general receiver normal, radiance and coverage helpers, finite-source disk sampling, material-side alpha-edge backlit rim independent of transmission, solid bevel receiver placement, plus the Surface frame (planes, sources, background/carrier) and CPU reference shading. edit for Surface light model, solid receiver shading and slab visibility.
- surface-geometry.js — owns DOM-free metric signed-distance transforms, the per-layer alpha SDF cache, smooth RGBA shading fields (`layer.normalField`: lateral normal, contour-anchored profile distance, narrow-feature cap), bilinear SDF sampling, edge height and solid bevel math; see geometry.1-plan.md, geometry.3-plan.md and geometry.4-plan.md. edit for contour distance, bevel normals, shading fields and cache invalidation.
- camera3d.js — owns DOM-free perspective orbit camera state, WebGPU NDC matrices, ray casting, cached frustum corners, frustum tile bounds and presets; see geometry.2-plan.md.
- mesh-extrude.js — owns DOM-free sub-pixel periodic SDF, Marching Squares contour extraction, quad-merged flat caps, watertight symmetric flat/chamfer/rounded tile meshes, smooth-field vertex normals and in-place bevel refits (`layer.mesh3d`); see geometry.2-plan.md, geometry.3-plan.md and geometry.4-plan.md.
- renderer-wgpu-3d-frame.js — owns CPU packing for 3D frame/light/caster/layer uniforms, quality budgets, visible-layer draw records, carrier selection and paired drop-shadow slots; see geometry.2-plan.md.
- renderer-wgpu-3d.js — owns WebGPU instanced perspective mesh rendering with one packed instance buffer per frame, lazy GPU mesh and wire-index buffers, `depth24plus`/optional MSAA targets, raster-position receivers with smooth field normals, direct PBR, thin sheets, periodic SDF slab shadows with metric-normal self bias, Emission backdrop, light sprites, fog, the edge overlay and the edges-only Wireframe view (`wireOnly`); see geometry.2-plan.md and geometry.3-plan.md.
- ui/camera-controls.js — owns 3D Camera panel (view presets, FOV, fog, mesh detail, MSAA); see geometry.2-plan.md.
- surface-bounce.js — owns reduced-resolution direct-diffuse buffers, bounded one-bounce gather, visibility/cosine weights and coverage-weighted upsampling. edit for bounce resolution, samples and filtering.
- match.js — owns match scene state, correlation tiles, drift/vector math and scene actions. edit for puzzle rules.
- png.js — owns bounded PNG chunk parsing, metadata encoding and CRCs. edit for container format and limits.
- scene.js — owns v7 scene schema (accepts v3–v6), shared lossless texture table and paint codec, validation and atomic preparation. edit for persistence schema.
- presets.js — owns built-in playground/solid/match recipes, rim and solid layer/material scenes, preset cursor defaults and preset picker. edit for presets.
- renderer.js — owns the CPU reference renderer: playground compositing, reduced-resolution Surface reference, tile upload, match drawing; delegates glyph masks to text-mask.js. edit for drawing.
- renderer-wgpu.js — owns WebGPU setup, linear premultiplied playground/mips, core filterable `r16float` metric SDF and `rgba16float` shading-field arrays with lazy synchronization, encoded-space match, HDR/SDR presentation, snapshots and device resources. edit for GPU rendering, field uploads and lifecycle.
- renderer-wgpu-surface.js — owns shared WGSL Surface lighting (rim shape, solid bevel receivers, general-normal BRDF, height-aware solid shadow march), metric SDF/shading-field packing, uniform packing and direct/bounce lit-compose pipelines; mirrors surface-lighting.js. edit for GPU Surface shading and field packing.
- renderer-wgpu-bounce.js — owns WebGPU direct-diffuse and gather passes over reduced-resolution plane arrays. edit for bounce WGSL and per-plane draws.
- surface-smoke.js — owns real-browser Surface parity checks, hardware benchmark, smoke UI and evidence submission. edit for benchmark matrix, fixtures and screenshots.
- surface-smoke.html — owns the real-browser smoke page shell and script load order. edit for smoke controls and layout.
- run_surface-smoke.py — owns the loopback COI/COEP server and automatic log/screenshot sink. edit for real-browser run and evidence persistence.
- text-mask.js — owns shared Canvas2D glyph rasterization for both renderers. edit for word layout and seam margins.
- hdr-export.js — planned DOM-free linear HDR→SDR base/gain-map math and metadata; see hdr-export.1-plan.md.
- ui/hdr-export.js — planned Ultra HDR JPEG save controls/encoding/download; no global WebGPU capture hooks.
- vendor/ultrahdr.js — planned locally vendored pinned UHDR JPEG builder/parser plus MIT provenance; see hdr-export.1-plan.md.
- text-layers.js — planned DOM-free complementary-fragment puzzle construction and phase simulation; see text-layers.4-plan.md.
- ui/text-layer-controls.js — planned layer-text direction/phase controls and Manual/Auto variant settings.
- ui/ui.js — owns widget builders: slider, range, pick, seg, swatch, button, check, group. edit for shared widgets.
- ui/compass.js — owns compass card: layer arrows, drag steering, lock readout. edit for compass layout and steering.
- ui/panel.js — owns editor panel: layer list, seamless tile brush on layer `pix`, generator controls, material group including backlight, rim and solid thickness/edge/bevel controls. edit for editor UX.
- ui/scene-controls.js — owns standalone Scene and Light panels, scene settings and light tools. edit for scene/light controls and panel lifecycle.
- ui/quick-access.js — owns the responsive Quick access dock: the Wireframe view toggle, all-layer rim/backlight controls and visible-layer solid thickness/edge/bevel controls. edit for quick access and dock lifecycle.
- ui/match-controls.js — owns match instrument cards: motion dial, phase scope, log meters, adaptive time. edit for match UI and feel.
- ui/scene-file.js — owns CPU/GPU PNG scene export, raster texture import and image decode checks. edit for file I/O UI.
- ui/parameter-copy.js — owns compact GUI parameter snapshots, checkpoints, diffs and clipboard actions. edit for copied settings and format.
- style.css — owns visual design and responsive layout. edit for styling.
- prototype/ — read-only prototypes and the historical a1-main-247d194 snapshot.
