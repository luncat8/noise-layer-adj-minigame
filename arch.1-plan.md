# arch.1 — Fable engine as main: CPU-first core with optional GPU renderer

## Goal

Promote the fable prototype to the main implementation. A shared engine core runs on CPU
and is the reference path: new features are developed and landed on the CPU renderer first,
and a WebGPU renderer is an optional HDR layer over the same core, selected at boot with
automatic CPU fallback. (The earlier WebGL renderer is deferred — WebGPU is implemented
first; see `renderer-webgpu.1-plan.md`.) Main's current GUI becomes a separate standalone
HTML page. Main's generators and presets, plus selected ergo features, move into the fable
engine. The hidden-word match uses main's correlation-tiles mechanic: it is renderer-agnostic,
so correlation cancellation behaves identically on CPU and GPU. Linear-HDR playground color is a separate rendering contract.

## Scope

In scope:

- Shared CPU core at the repository root: spectral tile generation, playground world model,
  correlation match scene, scene persistence, presets.
- CPU Canvas2D renderer as the reference renderer.
- WebGPU HDR renderer as an optional layer over the same world model.
- Main page UI on the fable widget kit, including main's match instrument controls.
- Main's GUI as a standalone `classic/` page.
- Historical snapshot of the current main under `prototype/noise-layers/a1-main-247d194/`.

Out of scope (deferred, see Deferred):

- Direct port of fable's shader hidden-word effect (the new fragment mode has its own design).
- Holographic persistent-word variant.
- Temporal noise animation, split-layer match variants, URL hash sharing (draft).

## Target file map

Root page (`index.html`) becomes the fable-based main page. Load order defines the layering:
core, renderers, UI, session, boot.

- index.html — page shell, script load order, static markup
- noise.js — owns spectral tile synthesis: FFT noise, cellular holes, shaping, pixel output
- world.js — owns playground layer model, palettes, layer recipes, per-frame sim, solve sweep
- match.js — owns match scene state, correlation tiles, drift math, scene actions
- scene.js — owns versioned scene schema, validation, atomic scene replacement
- png.js — owns bounded PNG chunk parsing and scene metadata encoding
- presets.js — owns built-in scene recipes and picker
- renderer.js — owns CPU Canvas2D compositing, depth dimming, match rendering (reference renderer)
- renderer-wgpu.js — owns WebGPU HDR compositing of the same world (optional renderer)
- text-mask.js — owns shared glyph rasterization at the DOM boundary (planned)
- text-layers.js — owns complementary-fragment construction and phase simulation (planned)
- ui/text-layer-controls.js — owns fragment-mode settings and direction/phase input (planned)
- ui/ui.js — owns panel widget builders: slider, pick, seg, swatch, button, check, group
- ui/panel.js — owns editor panel: layer list, brush, generator and scene controls
- ui/compass.js — owns compass card: one arrow per layer, drag to steer, lock readout
- ui/match-controls.js — owns match instrument cards: motion dial, phase scope, meters, adaptive time
- ui/scene-file.js — owns PNG snapshot export, file import and image decode checks
- app.js — owns session state, actions, frame loop
- main.js — owns root refs, renderer selection, event wiring, boot tail
- classic/ — standalone page: current main GUI, self-contained, unchanged behavior

## Subject plans

- [Shared CPU core and generation performance](archive/arch.1-core-plan.md)
- [CPU reference renderer](archive/arch.1-cpu-plan.md)
- [Fable UI, match instruments and PNG controls](archive/arch.1-ui-plan.md)
- [WebGPU rendering, native HDR and SDR presentation](renderer-webgpu.1-plan.md)
- [Phase 3: light sources](lighting.3-plan.md)
- [Surface lighting and one-bounce reflection](lighting.5-plan.md)
- [Backlit rim](lighting.6-plan.md)
- [Directional rim and rim demo scenes](lighting.8-plan.md)
- [Phase 4: text carried by solid layer fragments](text-layers.4-plan.md)
- [Deferred editor ergonomics](arch.1-ergo-plan.md)
- [Standalone classic page and snapshot](arch.1-classic-plan.md)
- [WebGPU SDR PNG export](archive/png-export.1-plan.md)
- [Deferred Ultra HDR JPEG gain-map export](hdr-export.1-plan.md)
- [Scene files and ordinary image import](archive/scene-file.1-plan.md)
- [Other deferred candidates](arch.1-deferred-plan.md)

## Architecture boundaries

The DOM-free core owns scene data and simulation; renderers own device resources and pixels;
UI files own widgets and DOM references; `app.js` owns actions and frame scheduling;
`main.js` wires owners. Load files as local classic scripts, without a build or network dependency.

CPU is the reference for geometry, alpha coverage, layer order and correlation match.
WebGPU uses linear HDR for the playground, so encoded-sRGB CPU blends are not a strict
color reference there. The correlation mode requires its own encoded-byte blend path.

## Delivery order

1. Snapshot and shared core.
2. CPU renderer, fable UI, match instruments, persistence and presets.
3. WebGPU device/compositing, then correlation match and asynchronous selection wiring
   (stages 0–2 in the WebGPU plan).
4. **Phase 3 — light sources**, built over that renderer contract.
5. **Phase 4 — layer-text mode**, with complementary fragments and selectable manual or
   automatic phase locking.

These phase 3/4 labels identify the new rendering roadmap, not the historical arch.1 UI /
WebGL phase numbers. Deferred editor ergonomics and the classic page are independent
subjects. Implementation status and evidence live in `archive/arch.1-worklog.md`.

## Validation

Use `node --check` on touched JavaScript and targeted tests after leaf behavior changes.
Changes to boot, shared contracts or load order require `node --test tests/*.test.js` plus
manual integration checks. Each subject plan owns its manual pass list. Documentation-only
changes require local link and consistency checks, not runtime test reruns.
