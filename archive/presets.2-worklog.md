# presets.2 worklog

## Kiln bloom gold-tinted rgb, after a1-ergo-1.0 (2026-12-05)
- plan: user prompt — make the Kiln preset look more like `prototype/noise-layers/a1-ergo-1.0`; "set layer 4 to rgb, or something like this". Clarified: ergo's only rgb layer is its additive Bloom (panel Layer 2), gold-tinted.
- changed: `noise.js` — feature: optional rgb `tint` gen field; in `mode:'rgb'` each channel is scaled by one palette colour `(0.22 + v*1.03) * tint[c]` (ergo `generateTexture` math), left raw rainbow when absent (Prism / playground rgb unchanged).
- changed: `presets.js` — Kiln override index 1 (Bloom, `add` blend) now `mode:'rgb', tint:'#fff0af'` (Kiln gold crest), keeping `contrast:1.6, amount:0.5`.
- changed: `scene.js` — `tint` added to `captureGen`/`prepareGen` (optional, scene-safe) so the preset survives a PNG round-trip.
- changed: `ui/panel.js` — feature: rgb-mode tint swatch (`panel.rgbBox`), shown only when mode is rgb; synced in `syncGenerator`.
- changed: `tests/phase1.test.js`, `tests/scene.test.js` — feature: rgb-tint channel scaling + Kiln bloom rgb/tint round-trip coverage.
- validation: L0 `node --check` touched files; L2 `node --test tests/*.test.js` 40/40; numeric check — Kiln bloom (holes off) avg RGB 179/171/128 matches gold `#fff0af` (R≥G≥B), maxR saturates 255; Prism-style rgb without tint still raw rainbow.
- decisions: applied rgb to the additive Bloom layer (panel Layer 2), not the deep Undertow (panel Layer 4) the user first guessed — ergo's rgb sits on its additive Bloom, and gold-tinting (not raw rainbow) reproduces ergo's warm chromatic bloom.
- pitfalls: tone-hole luminance cutoff keeps G-heavy pixels, so the bloom's aggregate avg can read G>R even though per-pixel tint is correct — check with `holes:'none'` when verifying the tint math.
- next: arch.1 plan phases 4–6 (WebGL renderer, ergo features, classic page); presets.1 "next" radial ground glow (ergo bg[1]->bg[0]) in renderer.
