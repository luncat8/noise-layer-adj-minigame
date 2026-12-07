# lighting.6 worklog

## Backlit rim

- plan: lighting.6 — bounded coverage-edge rim for thin-sheet transmission
- changed: `surface-lighting.js` (feature) — rim shape constants, wrapped coverage probe, optional edge/rim terms on radiance/diffuse, receiver `rim`/`edge` plane fields.
- changed: `renderer-wgpu-surface.js`, `renderer-wgpu-bounce.js` (feature) — `srf` plane word, `rimShape` WGSL, shape threading through `diffuseBRDF`/`brdf`/`shade`/`lights` and both bounce entries; plane stride 16 → 20 floats.
- changed: `world.js`, `scene.js` (feature) — material `rim` default 0, schema v5 accepting v3/v4, bounded round-trip.
- changed: `ui/panel.js` (feature) — material `Rim` slider.
- changed: `tests/surface-lighting.test.js`, `tests/surface-frame.test.js`, `tests/scene.test.js`, `tests/webgpu.test.js` (coverage): shape bounds, `3/pi` ceiling, front-side neutrality, striped backlit sheet, v4 rim-0 load, v5 version and plane stride.
- validation: `node --test tests/*.test.js` 127/127 pass; `node --check` on every touched source; `wgsl_reflect` parses all four Surface/bounce programs (15/16 functions, fragment entry).
- evidence: CPU fixture in `tests/surface-frame.test.js`: striped backlit sheet interior `1.383726` unchanged, edge `1.270571 -> 1.778799` (gain 1.400 = probe edge 0.2 at the 3x bound).
- decisions: rim is a shape factor on the existing thin-sheet backlight, not added energy — `1 + 2*r*edge` keeps transmission at most `3/pi < 1` of incident for albedo <= 1; interior coverage and rim 0 reproduce the flat model. Probe reach is screen-space (0.006 of the shorter side) so the rim width survives tile scale and viewport changes. Rim is material state (per layer), not a global setting, because artistic backlight varies per sheet.
- pitfalls: the GPU plane struct had no spare word, so the uniform grew a fifth vec4; the header and source block must stay put for the existing packer and tests.
- next: separate unoccluded-budget bounce that can lift fully shadowed receivers (`arch.1-deferred-plan.md`, candidate lighting.7).
