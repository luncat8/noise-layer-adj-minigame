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

## Stage 2b: layer SDF lifecycle and CPU solid receiver (plan geometry.1)
plan id: geometry.1 (SDF lifecycle, CPU solid receiver)
changed: `surface-geometry.js` — feature: per-layer alpha SDF cache (`surfaceLayerSdf`), wrapped bilinear sampler, solid bevel surface (depth + normal from the profile gradient).
changed: `surface-lighting.js` — move: BRDF takes a receiver normal (thin default (0,0,-1), same arithmetic); feature: solid receiver placement, solid planes force transmission and rim to 0, self-skip in segment visibility.
changed: `world.js`, `ui/panel.js`, `scene.js`, `surface-smoke.js` — fix: every `pix` writer clears `layer.sdf`; regen stays on `generate()`.
changed: `surface-smoke.html` — load order: `surface-geometry.js` after `surface-lighting.js`.
changed: `tests/surface-solid.test.js` (new, 10 tests), `experiments/solid-cost.cjs`, `experiments/surface-identity.cjs` (new); `geometry.1-plan.md` SDF bullets, `AGENTS.md` source map.
validation: targeted surface/scene/world tests 87/87; solid tests 10/10. Thin identity: rim, backlit, background+carrier+bounce fixtures hash equal to d5b932f (total 14a2539f…, `experiments/surface-identity.cjs`). Cost 400², step 4, 10k samples: rim probe 6.12 ms; solid flat 0.88×, chamfer 1.26×, rounded 0.84×.
decisions: generator field rejected as bevel metric: sign matched alpha on 5 tiles (0 mismatches), magnitude off up to 60 texels near holes (8 texels per CSS px). Every tile uses the alpha Euclidean field, built lazily on first solid use.
decisions: solid material fields are not in `defaultMaterial()`; scene v6 defaults belong to the persistence step (adding them broke round-trip tests). Missing `edgeWidth` reads as 0 (sharp wall) until then.
decisions: flat keeps the front face (sidewall is invisible top-down); chamfer/rounded normals come from the profile gradient, outward normal = -grad(sdf) for outer and hole contours alike.
limitation: no self-shadow on bevels (own layer skipped); other layers occlude by hard silhouette at their front plane. Bounce direct diffuse takes the same receiver path.
pitfalls: a paint commit clears the SDF; the next solid frame rebuilds it (~276 ms per 1024² at 1 px step), so solid painting costs one rebuild per stroke.
pitfalls: `surface-lighting.js` is now 670 lines (was 645); split candidate is the receiver/solid block if it grows.
next: WebGPU mirror (SDF upload with dirty tracking in renderer-wgpu.js, WGSL profile + normal, layout assert, parity fixtures), then height-aware solid visibility.
