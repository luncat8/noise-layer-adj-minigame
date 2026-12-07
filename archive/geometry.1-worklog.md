geometry.1
changed: `geometry.1-plan.md` — clarified thickness vs. bevel width, profile derivatives, SDF lifecycle, compatibility and staged rollout.
changed: `surface-geometry.js` — added pure Flat/Chamfer/Rounded profile depth and normal helpers.
changed: `tests/surface-geometry.test.js` — covered profile endpoints, unit normals and finite-difference gradients.
changed: `index.html`, `tests/boot.test.js`, `AGENTS.md` — registered module and source ownership.
validation: `node --check` on changed JS; targeted profile tests passed (5/5); full `node --test tests/*.test.js` passed (138/138).
decisions: separate physical depth from projected bevel width; derive normals from depth gradients; Flat reports only its edge-on wall normal.
pitfalls: implementation is stage 1 only; no SDF generation, shading, shadows, UI or persistence is connected yet.
next: implement wrapped signed-distance generation and generator-field exposure, then add analytic circle/seam tests before renderer integration.
