# lighting.3 — source compositing (2026-12-06)
- changed: `world.js`, `lighting.js` (feature): independent all-off defaults, normalized solid anchors, source placement, carrier selection and transmission helpers.
- changed: `scene.js` (feature): optional v3 lighting/anchor fields, validation and atomic preparation; captured settings do not alias the live world.
- changed: `ui/panel.js`, `index.html` (feature): Lighting controls work while paused; shared helper load order.
- changed: `renderer.js` (feature): cached SDR emission, transformed alpha masks, repeating clipped carrier patch; ambient/fade/shadows/vignette affect surfaces only.
- changed: `renderer-wgpu.js` (feature): separate float emission ping-pong, matching alpha LOD, peak-4 linear radiance, single HDR/SDR presentation; SDR snapshots include dim and emission; match bypasses lighting and tone mapping.
- changed: `presets.js` (feature): deterministic Open window demo; existing presets remain all-off and preserve untouched mode/pause.
- changed: Node tests, `tests/png-browser.cjs`, `experiments/lighting-smoke.cjs` (coverage): persistence, malformed atomic imports, numeric RGBA transmission, controls, transforms and exports.
- review: fixed wrong Canvas target, wrong GPU accumulator binding, uniform size/layout, nonrepeating sources and surface-only snapshot during render integration; real pixels supplement command mocks.
- decisions: anchors choose the nearest nonzero-alpha texel deterministically when the default lies in a hole; cache preparation occurs at upload or scene preparation, not each motion frame.
- validation: touched-JS syntax and diff whitespace pass; full Node suite 70/70; final presentation-only correction targeted WebGPU suite 10/10.
- validation: Chromium 158.0.8127.0/SwiftShader CPU + forced-native-SDR GPU pixel checks pass at DPR 1/2: 18 alpha/opacity/blend cases and 8 toggle combinations per backend, multi-layer products, fade/dim exclusion, brush edits, clipping, reattachment, repeat/motion/scale, match white and snapshots.
- validation: offline CPU PNG save/open retains lighting, anchors and pixels; malformed lighting import stays atomic; custom image round-trip and 400px mobile smoke pass, zero page errors. Open-window CPU screenshot reviewed.
- coverage: hardware HDR brightness/color, display changes and broad interactive motion/brush feel remain manual; software SDR evidence is not native HDR-display validation.
- next: perform the plan's hardware HDR/manual pass, then `text-layers.4-plan.md` without implicitly applying playground lighting to its contrast palette.

# dynamic point lights (2026-12-06)
- changed: `lighting.js` (feature): `world.lights` + `world.cursorLight` model — `layerDepth`, `zBand`, `addRandomLights`, `spawnLightAt`, `toggleSceneLightOff` (ambient first, then sources), `setCursorLight`, `collectLights`, `prepareLights`/`prepareCursorLight` for v3 persistence.
- changed: `world.js`, `scene.js` (feature): seed empty `lights` + default cursor light; capture/prepare both atomically so scenes round-trip.
- changed: `renderer.js`, `renderer-wgpu.js` (feature): composite each light into emission with per-layer shadows — front layers carve the glow by a depth-scaled coverage offset, glow injected at the deepest front layer, above-all lights added untouched; WebGPU folds the loop into `emitStep` (uniform light array, no new passes).
- changed: `ui/panel.js`, `app.js`, `main.js` (feature): Lighting group gains Scene-light-off, Add-lights (depth picker) and Cursor-light toggle; canvas pointer spawns a light, wheel moves cursor-light Z, Shift+wheel its intensity.
- decisions: CPU shadow uses a constant coverage offset away from the light (per-pixel too slow in Canvas2D); GPU uses true per-pixel radial shadow in `emitStep`. 'off' band replaced by 'full random'; cursor checkbox owns off. Wheel = cursor-light Z, Shift+wheel = intensity.
- validation: `node --test tests/*.test.js` 78/78; added dynamic-light unit tests; CPU render path smoke-tested with a stub canvas (lights + cursor + lights-only + clear).
- pitfalls: WGSL dynamic path not pixel-verified offline (no shader compile here); cross-context CanvasPattern reuse from `emiCtx` onto `emiDynCtx` relies on spec.
- next: hardware HDR brightness/color, real WebGPU shadow pixels and interactive feel remain manual.
