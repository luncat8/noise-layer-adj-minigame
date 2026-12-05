# presets.1 worklog

## glow presets after a1-ergo-1.0, review of 815923f (2026-12-05)
- plan: user prompt — mine commit 815923f for preset ideas, recreate the a1-ergo-1.0 layer look as presets.
- changed: noise.js — feature: `tone` holes (darkest shaped values open first, luminance in rgb).
- changed: world.js — feature: `BLENDS` table, layer `blend` default `normal`, four glow palettes (Tide, Kiln, Iris, Lichen) from ergo tints.
- changed: renderer.js — feature: per-layer composite op; drop shadow only under `normal` layers.
- changed: scene.js — feature: `tone` in GEN_HOLES, layer `blend` captured/validated (absent -> `normal`).
- changed: presets.js — feature: GLOW_STACK template + 4 presets (tide, kiln, iris, lichen); `presetLayer` shared builder clamps speed to MAX_SPEED.
- changed: ui/panel.js — feature: blend cycle button per layer row, `tone` hole option (hides Hole size).
- changed: tests/phase1.test.js, tests/scene.test.js — feature: tone-hole and glow-preset/blend round-trip coverage, preset count 13.
- validation: L0 node --check touched files; L2 node --test tests/*.test.js 39/39; headless chromium screenshots of all 4 presets + editor, side by side with ergo seed 417203.
- decisions: 815923f holds the same 9 presets; kept its per-preset palette and MAX_SPEED clamp ideas, rejected its dots/blobs/bands hole mapping (squares match the "Npx windows" descriptions better).
- decisions: ergo's look = one tint per layer (dark->bright duo) + holes cut from the layer's own tone + screen/add blending; Bloom uses gauss by default, ridged only as the Iris override.
- pitfalls: ridged dist + tone holes gives lace; blue-noise tone holes give mazes — see findings.
- next: optional radial ground glow (ergo bg[1]->bg[0]) in renderer; let newScene pick glow recipes for glow palettes.
