# arch.1 — Fable engine as main: CPU-first core with optional GPU renderer

## Goal

Promote the fable prototype to the main implementation. A shared engine core runs on CPU
and is the reference path: new features are developed and landed on the CPU renderer first,
and the WebGL renderer is an optional layer over the same core, selected at boot with
automatic CPU fallback. Main's current GUI becomes a separate standalone HTML page. Main's
generators and presets, plus selected ergo features, move into the fable engine. The
hidden-word match uses main's correlation-tiles mechanic: it is renderer-agnostic, so the
word looks and behaves identically on CPU and GPU.

## Scope

In scope:

- Shared CPU core at the repository root: spectral tile generation, playground world model,
  correlation match scene, scene persistence, presets.
- CPU Canvas2D renderer as the reference renderer.
- WebGL renderer as an optional layer over the same world model.
- Main page UI on the fable widget kit, including main's match instrument controls.
- Main's GUI as a standalone `classic/` page.
- Historical snapshot of the current main under `prototype/noise-layers/a1-main-247d194/`.

Out of scope (deferred, see Deferred):

- Fable's shader hidden-word effect.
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
- renderer-gl.js — owns WebGL compositing of the same world (optional renderer)
- ui/ui.js — owns panel widget builders: slider, pick, seg, swatch, button, group
- ui/panel.js — owns editor panel: layer list, brush, generator and scene controls
- ui/compass.js — owns compass card: one arrow per layer, drag to steer, lock readout
- ui/match-controls.js — owns match instrument panel: motion dial, phase scope, meters, adaptive time
- app.js — owns session state, actions, frame loop
- main.js — owns root refs, renderer selection, event wiring, boot tail
- classic/ — standalone page: current main GUI, self-contained, unchanged behavior

## Shared CPU core

### noise.js — spectral tile synthesis

Adapted from the fable engine. Keeps the power-law spectral noise (amplitude ~ f^(-beta/2)
with optional low-pass), tileable Worley/cellular fields, 2x periodic Catmull-Rom upsample,
the five shaping distributions (gauss, uniform, bimodal, ridged, terrace), antialiased hole
borders from signed-distance fields, rim shading, and the memoized raw-field cache.

- `generate(gen)` returns raw pixel bytes (`Uint8ClampedArray`) at `TILE` resolution. The
  core never touches `ImageData` or `document`: DOM construction stays at the renderer and
  UI boundary, so the generator runs under node tests with no stubs.
- `TILE` stays 1024, `SPAN` 512 (tile is 2x its on-screen size at scale 1).
- Determinism: same `gen` seed and parameters always yield the same bytes. The field cache
  is keyed on seed + noise parameters, so dragging shape/contrast sliders reuses raw fields.

### world.js — playground model

Adapted from the fable engine: `MAX_LAYERS` 6, `MAX_SPEED` 64 px/s, hue-per-layer arrows,
named palettes (Abyss, Ember, Moss, Paper, Dusk, Glacier, Dune, Ash, Prism), the depth-aware
`recipe()` that auto-picks good-looking generator parameters per layer depth, `makeLayer`,
`newScene`, `addLayer`, `solve` sweep, and the per-frame `step` with the phase-locked-loop
coherence/phase-error model.

Layer model: `{ id, canvas, gen, angle, speed, scale, opacity, visible, ox, oy, ex, ey, coh,
phase, dirty, a, b, fade }`. The `a`/`b`/`fade` fields support the ergo-style crossfade
transition (see Ergo features). `step` advances offsets, coherence and phase; it allocates
nothing per frame.

### match.js — correlation-tiles match

Main's mechanic, renderer-agnostic. Ported unchanged in math:

- `seededRandom`, `upperFromLower`, `makeLower`, `makeMask`, `buildMatchTiles`,
  `correlationScore`, `wrap`, `signedWrap`, `relativeOffset`, `driftSpeed`, `advanceMatch`,
  `pickPuzzle`, `MATCH_SPEED`, `applyVelocity/Solve/Realign/Nudge`.
- Two tiles of equal power-of-two size (128/256/512). Lower is opaque; upper copies the
  lower inside the word mask and inverts it outside. Upper is drawn at 50% alpha. Aligned,
  the outside averages to uniform grey while the word keeps noise contrast; any displacement
  breaks the correlation and dissolves the word.
- Match state: size, hidden variant (direction / direction + speed), word, seed, target
  velocity, upper velocity, layer offsets, lower/upper/mask pixel arrays and patterns.
- Actions: generate, solve (velocity = target, displacement reset), realign (displacement
  reset, velocity kept), nudge. Readout: drift from velocities (reacts same-frame), wrapped
  phase distance.
- The word mask needs a margin so the word never clips across the tile seam.

Rendering the match is just two repeating patterns translated by the layer offsets, upper
at 50% alpha — the same compositing on CPU and GPU, which is what makes the mechanic
renderer-agnostic.

### scene.js — persistence

Main's versioned scene format moves to the core. Format `noise-field/scene`, version 2:

- version 2 covers the new layer model: gen parameters, opacity, scale, angles, speeds,
  `a`/`b` tile bytes, fade, palette, plus match scene and instrument control state.
- version 1 (the classic four-layer schema) stays readable by the classic page only; the new
  main page does not restore v1 scenes.
- `captureScene` / `prepareScene` / `restoreScene` keep main's atomic-replacement pattern:
  preparation validates and allocates everything without changing live state, then the
  restore swaps it in.

### png.js and presets.js

`png.js` moves unchanged (bounded chunk parsing, `nfSc` metadata chunk, CRCs, limits).
`presets.js` moves with the recipe set re-expressed through the fable generator API:

- All nine main presets keep their ids, names and descriptions. Playground presets map
  distribution/color/holeSize/vectors/depth onto fable gen parameter sets (white -> slope 0,
  brown -> slope 2, gray -> grey mode, rgb -> rgb mode; discrete hole sizes map to fable
  hole type + amount + size defaults). Match presets map to match scene recipes
  (size, hidden variant, word, assist).
- Preset loading restores the full scene (layers, match, controls) through `restoreScene`.

## Renderers

### renderer.js — CPU reference renderer

Canvas2D compositing of the world model:

- Playground: per-layer translate + pattern fill over the viewport, depth fade, soft shadow,
  vignette. Reuses main's `source-atop` depth-dimming insight and fable's compositing order.
- Match: `matchRender` — lower pattern at (lx, ly), upper pattern at 50% alpha at (ux, uy).
- Textures upload from layer canvases only when `dirty`; per-frame work is allocation-free.
- This renderer is the reference: every visual decision is made here first.

### renderer-gl.js — optional GPU renderer

WebGL compositing of the same world model. One program, one full-screen triangle:

- Layer textures with repeat wrap and mipmaps, premultiplied upload (hole borders blend
  coverage, not colour).
- The same compositing as the CPU renderer: per-layer offset, scale, opacity, depth fade,
  shadow, vignette; match renders the two tiles at 50% alpha.
- The fable shader's `carried()` hidden-word effect is deliberately not ported — the
  correlation-tiles mechanic needs no shader effect, and CPU/GPU parity is the goal.
- `createGlRenderer(canvas)` returns null when WebGL is unavailable.

### Selection and boot

`main.js` creates the GL renderer first; on null it falls back to the CPU renderer. A
`?renderer=cpu|gl` query override forces a renderer for testing and debugging. The frame
loop is identical for both: `step(world, dt)` then `renderer.render(world)`.

## Ergo features

Ported for the workflow value, not the noise math (the spectral engine supersedes ergo's
fbm):

- **A/B crossfade transitions**: a layer carries `a` and `b` textures plus `fade` (0..1).
  A "next texture" action generates a new B from the current gen parameters with a fresh
  seed and sets `fade` to 1; the renderer blends a and b by fade through a cached composite
  invalidated when a, b or fade change (same pattern as ergo's `tileFor`). Crossfade is a
  change-time blend, not a per-frame animation.
- **Editor undo**: the panel brush keeps a history stack (up to 14 ImageData states per
  slot), an Undo button and Ctrl+Z.
- **Multi-line hidden text**: the word input accepts newlines; `wordMask` renders centered
  lines with a margin.

Skipped from ergo: its noise kinds and fbm math (superseded), the card/resonance GUI, the
modal editor structure, the blend-mode stack, and the gaussian `layerMatch`/`sceneSignal`
model (the PLL coherence model is cleaner).

## CPU performance strategy

Measured on the sandbox CPU, fable-style generation at 1024 texels costs 57-330ms per tile
(memoized repeats ~57ms; rgb + cells worst ~330ms; first call per unique field ~200ms+).
A four-layer new scene is therefore 250ms-1.3s. Mitigations:

- Keep the raw-field memo cache: shape/contrast/hole-amount drags reuse expensive fields.
- Coalesce regeneration to one per frame while a slider is dragged.
- Run scene generation, reseed and preset loads off the frame with a busy indicator; the
  frame loop keeps rendering the current scene meanwhile.
- Offer a tile-size setting (512/1024) that scales generation cost; default 1024.
- Match tiles stay at 128-512 (main's sizes) — cheap to generate and correlation-sample.
- The match readout samples at `size/32` step; keep that bound.

## Classic page

`classic/` holds the current main GUI as a fully self-contained page: `classic/index.html`
plus the current feature files (noise, renderer, editor, ui, match, match-controls, scene,
png, scene-file, presets, style.css), copied from the historical snapshot and unchanged in
behavior. It shares nothing with the new core at first — it is the standalone CPU reference
and the fallback for the v1 scene format. README documents both pages.

## Historical snapshot

`prototype/noise-layers/a1-main-247d194/` holds the current main implementation at the base
commit (code, tests, plans, archive) as a read-only historical reference. Done: the snapshot
exists and its suite passes (31/31). The prototypes remain untouched.

## Phased implementation

Phases are ordered for usefulness; each phase validates before the next starts.

### Phase 0 — snapshot (done)

Copy current main to `prototype/noise-layers/a1-main-247d194/`. Validation: tree matches the
base commit; `node --test tests/*.test.js` passes on the copy.

### Phase 1 — shared core

Land `noise.js`, `world.js`, `match.js`, `scene.js`, `png.js`, `presets.js` at the root as
module-guarded classic scripts. `generate` returns raw bytes; no DOM in the core.
Validation: L0 `node --check`; unit tests for noise determinism, tile seamlessness, hole
antialiasing, and the full match math (port tests/phase1 + phase2 match tests).

### Phase 2 — CPU renderer and boot

`renderer.js` (Canvas2D compositing + match render), `app.js`, `main.js` with renderer
selection, minimal HUD (new scene, solve, editor toggle). Validation: L1 dom smoke; manual
pass: a scene renders, the word appears at alignment and dissolves on desync.

### Phase 3 — main page UI

`ui/ui.js` widget kit, `ui/panel.js` (layer list, brush, generator, scene controls),
`ui/compass.js`, `ui/match-controls.js` (motion dial with follow/polar modes, phase scope
with radar/distance assist, drift/phase meters, adaptive time, fine x0.1), preset bar, PNG
save/open. Validation: L2 full suite + the manual pass list below.

### Phase 4 — GPU renderer

`renderer-gl.js` over the same world; forced-renderer switching for parity checks.
Validation: L1; manual parity pass: same scene on CPU and GL looks identical (composition,
depth fade, word behavior).

### Phase 5 — ergo features

A/B crossfade next-texture, editor undo, multi-line hidden text. Validation: L1; manual pass
on each feature.

### Phase 6 — classic page

Create `classic/` from the snapshot, update README with both pages, update the AGENTS.md
source map for all new owners. Validation: L2 on the classic page (unchanged behavior);
manual pass: classic loads and plays as before.

## Validation

- L0 `node --check` on every touched file, every edit batch.
- L1 targeted smoke after behavior changes and code moves; the match math and noise engine
  keep dedicated unit tests.
- L2 full suite (`node --test tests/*.test.js`) plus the manual pass list at plan completion,
  when shared/boot files (index.html, load order, app.js, main.js) are touched.
- One file per commit; moves are pure moves.

## Manual pass list

- New scene generates within ~1.5s with a visible busy state; all four layers render.
- Match: reach LOCKED in both hidden variants with default settings (direct follow, auto
  precision off, adaptive time on) using Shift / Fine x0.1, and after switching to polar
  drag, without Solve.
- The word is visible at alignment, dissolves on velocity mismatch, and holds when solved;
  realign and nudge behave as specified.
- Adaptive time keeps the radar mark at an even visual pace across the 16/4/1 px rings;
  unchecking restores full real-time motion.
- All nine presets load and restore the full scene; save PNG and reopen restores the scene.
- Forced CPU fallback (`?renderer=cpu`) renders the same composition as GL.
- Editor: paint, erase, undo, regenerate, and next-texture crossfade all work.
- Classic page loads standalone and behaves exactly as the current main.

## Deferred

### Fable shader hidden-word effect

The `carried()` shader reconstruction is dropped from the main path: the correlation-tiles
mechanic is renderer-agnostic and gives CPU/GPU parity. It remains a possible GPU-only
enhancement later (a coherence-driven scramble of the word through layer phase error), but
it would break CPU/GPU parity and is not needed for the mechanic.

### Holographic persistent word (candidate plan match.2)

Goal: the hidden word should not vanish binary at ~1px of desync. It should persist under
large desync and appear gradually, with the whole word encoded in every part of the tile —
the holographic property that each small part carries the whole image.

Suggested approach — multi-band correlation visibility:

- The spectral engine already produces fields with a known power-law spectrum. Encode the
  word mask across spatial-frequency bands: for each octave band b, the lower and upper
  tiles agree on band-b content inside the word and disagree outside.
- Make word opacity a continuous function of displacement: `opacity(dx, dy) = sum_b w_b *
  corr_b(dx, dy)`, where `corr_b` is the band-b correlation and `w_b` weights low bands
  higher. At large desync only the lowest band correlates, leaving a faint, soft ghost of
  the word; as desync shrinks, higher bands lock in and the word sharpens continuously.
- This reuses the existing correlation math (per-band sums over sampled pixels) and the
  spectral engine's bands. Generation cost is a few extra band-limited mask passes; readout
  is a small weighted sum — negligible on CPU.
- The formal framing is matched-filter reconstruction: the word is recovered by
  cross-correlating the tiles against the mask, which integrates over the whole tile — every
  pixel contributes to the whole reconstruction, which is exactly the holographic property
  that makes it robust to displacement.
- Alternative, if a discrete look is preferred: tile the word mask at several offsets across
  the tile so each region carries a copy of the whole word; the word appears at desync
  positions equal to the copy offsets, with contrast growing with the number of overlapping
  copies. Simpler, but stepwise rather than gradual.
- Recommended path: prototype the multi-band variant first as a node benchmark (band
  correlation cost and the visibility-vs-desync curve), then spec as match.2 with a UI
  toggle comparing it against the binary mechanic.
