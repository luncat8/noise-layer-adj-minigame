geometry.1
changed: `geometry.1-plan.md` — clarified independent thickness/bevel dimensions and documented tile-texel SDF units and half-texel accuracy.
changed: `surface-geometry.js` — added exact wrapped Euclidean transforms for thresholded alpha plus Flat/Chamfer/Rounded profile math.
changed: `noise.js` — added `generateWithSDF()` using existing contour fields; legacy `generate()` remains byte-identical.
changed: `tests/surface-geometry.test.js` — covered seam wrap, alpha sign, analytic circle error, generator/SDF byte identity and profile gradients.
changed: `AGENTS.md` — updated geometry module ownership.
validation: targeted geometry tests passed (8/8); generated RGBA matched in blob, square and no-hole fixtures; 1024² alpha transform measured 276 ms.
decisions: cache SDF in tile texels and apply layer scale at sampling; alpha-derived distance uses pixel centers minus 0.5 texel, capped at 64.
pitfalls: no SDF texture lifecycle, rendering, shadows, material controls or scene persistence is wired yet.
next: associate SDF with layer dirty/texture lifecycle, then add CPU solid receiver sampling and preserve thickness-zero identity.
