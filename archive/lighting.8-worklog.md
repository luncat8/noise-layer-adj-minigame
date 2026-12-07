# lighting.8 worklog

## Directional rim and demo scenes
- plan: lighting.8 — radial source-facing rim plus background-only and cursor-only scene recipes
- changed: `surface-lighting.js` (feature) — eight-tap radial coverage probe, gradient scratch, bounded source-facing shape; rim 0 and front-side output stay neutral.
- changed: `renderer-wgpu-surface.js`, `renderer-wgpu-bounce.js` (feature) — shared WGSL radial probe and directional shape threaded through compose and direct-diffuse bounce; plane stride unchanged.
- changed: `presets.js`, `light-presets.js` (feature) — two three-layer rim scenes, material recipes, cursor defaults and cursor baseline restoration when preset worlds change.
- changed: `ui/panel.js` (copy) — Rim tooltip describes source-facing contours.
- changed: `tests/surface-lighting.test.js`, `tests/surface-frame.test.js`, `tests/webgpu.test.js`, `tests/light-presets.test.js`, `tests/boot.test.js` (coverage): bounds, direction, CPU fixture, shader contract, isolated sources, materials and override restoration.
- validation: `node --check` on every touched JS; `node --test tests/*.test.js` 129/129 pass; final palette-metadata check `tests/light-presets.test.js` + `tests/scene.test.js` 9/9 pass.
- evidence: striped-sheet edge gain `1.225136` matches the radial probe plus lateral light direction; CPU and WebGPU browser screenshots for both presets render with zero page/console errors.
- decisions: eight ring taps remove cross-probe speckle without a centre read; facing varies only from `0.65..1`, preserving a far-side rim and the existing `3x` / `3/pi` energy bound. Large veins/blobs/bands read better than dense cellular holes because contours stay legible.
- decisions: amber glass uses only the background emitter; cursor veil uses only the under-stack cursor with ambient, background, carrier and static lights off. Cursor defaults remain session state, outside the v5 scene schema.
- pitfalls: loading a new preset while a light override is selected must refresh the saved cursor baseline, otherwise `scene` restores the previous world's cursor state.
- next: implement `text-layers.4-plan.md`, or prototype the separately deferred shadow-filling bounce candidate (`arch.1-deferred-plan.md`, lighting.7).
