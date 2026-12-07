# lighting.10 worklog

## Width-controlled rim and quick-light dock
- plan: lighting.10 — bright narrow boundary, width-based falloff, quick controls and optional cross-scene retention.
- changed: `world.js`, `lighting.js`, `surface-lighting.js`, `renderer-wgpu-surface.js` (feature) — persisted CSS-pixel width, constant narrow edge, normalized eight-tap border profile and shared WGSL packing.
- changed: `light-presets.js`, `app.js` (feature) — snapshot/apply world lighting, point lights, cursor configuration, shadow mode and per-layer rim/backlight at scene swaps.
- changed: `ui/light-dock.js`, `ui/scene-controls.js`, `ui/panel.js`, `main.js`, `index.html`, `style.css` (UI) — responsive dock, all-layer sliders, mode/cursor controls and keep toggle.
- changed: `tests/boot.test.js`, `tests/lighting.test.js`, `tests/surface-frame.test.js`, `tests/surface-lighting.test.js`, `tests/webgpu.test.js` (coverage); `AGENTS.md` (ownership map).
- validation: touched-file `node --check` and `git diff --check` clean; `node --test tests/*.test.js` 131/131.
- decisions: width is 0–24 CSS px (default 4); under 2 px the edge mask is constant, wider masks use normalized ring coverage; coefficient bound stays unchanged and linear WebGPU radiance remains extended-range.
- decisions: Keep snapshots both global light settings and each layer's rim/transmission values; new layers reuse the last saved material values by depth order.
- pitfalls: CPU alpha probes use nearest texels while GPU uses mip sampling; confirm edge softness and HDR presentation visually at target scale.
- next: manually compare width 1 px and broad rims on DPR 1/2 plus an extended-range display, then tune profile if the discrete eight-tap fade is visible.
