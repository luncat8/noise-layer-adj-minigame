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

## Stages 4–5: WebGPU mirror and height-aware solid visibility (plan geometry.1)
plan id: geometry.1 (WebGPU mirror, height-aware solid visibility; completes interrupted d0ccca9)
changed: `surface-geometry.js` — fix: removed dead `surfaceSdfExtreme` and unused gradient `slope`, guarded tiny `root` in rounded profile, power-of-two mask in `surfaceSdfSample`.
changed: `surface-lighting.js` — fix/feature: `shadowSlabBlock`/`shadowOcclusion` fix thin-caster `hi<=lo` skip, take max 1-texel hit instead of unclamped average, support `dz=0` slabs, exact `zMax` 1-tap vertical test, 2-texel biased bevel self-shadow (`SURFACE_SHADOW_STEPS=6`), solid `NdotL<=0` early-out; removed duplicate `surfaceShadowLabel` export.
changed: `renderer-wgpu-surface.js` — feature: wired `solidReceiver` and full receiver normal `N` into `diffuseBRDF`/`brdf`/`incident`/`lights`/compose, mirrored `shadowSlabBlock`/`shadowOcclusion`, kept `visibility` thin-only for bounce gather parity, switched `surfaceSdfTextureData` to core `r16float` binary16 packing.
changed: `renderer-wgpu-bounce.js` — feature: bounce direct-diffuse pass calls `solidReceiver` and passes `N`.
changed: `renderer-wgpu.js` — fix/feature: replaced invalid `r16snorm` + `sdfStage` with core filterable `r16float` array (`12 MiB`, `6×1024²×2B`) written directly via `syncSdf` post-`buildSurfaceFrame` so lazy thin→solid toggles and rebuilds upload same frame; removed `__wgpuDebug` leftover.
changed: `tests/surface-solid.test.js`, `tests/webgpu.test.js`, `tests/surface-browser.cjs`, `experiments/solid-cost.cjs` — fixed inverted-z/order tests in `d0ccca9`; added slab, bevel-height, hole self-shadow, convex no-false-self-shadow, mixed thin+solid, `r16float`/lazy-sync and 18 headless WebGPU parity checks plus stripe cost fixture.
validation: targeted suite 77/77 pass; thin identity hash unchanged (`14a2539f…`); `surface-browser.cjs` pass on SwiftShader WebGPU (`worst_rel_err=0.0618`, `sdf_array_bytes=12582912`, `sdf_first_frame_ms=741`); `projected-shadows-browser.cjs` pass CPU+GPU; 1024² SDF build `305.4 ms`, `r16float` pack `13.4 ms`.
validation: `solid-cost.cjs` (`steps=6`, 400², step 4, 10k samples, vs thin rim probe): circle `ds=1` flat `1.14×`/chamfer `1.14×`/rounded `1.11×`, `ds=0.1` `1.10×`/`1.18×`/`1.15×`; stripe `ds=1` `0.89×`/`0.93×`/`0.88×`, `ds=0.1` `0.92×`/`0.90×`/`0.89×` (all `<1.5×`).
decisions: used core filterable `r16float` holding raw signed source texels (`±64`) directly instead of optional `r16snorm`, giving higher precision near the zero contour without staging texture or extensions. Kept `surface-bounce.js` gather visibility thin-only per plan while feeding solid direct diffuse into bounce.
pitfalls: `surface-lighting.js` is now 768 lines (split candidate before further growth); `d0ccca9` bugs logged in `findings-pitfalls-skills.md`.
next: `geometry.1` Stage 6 (v6 scene persistence + migration, per-layer Thickness/edge/edgeWidth UI with Rim disable/restore, solid presets) — or check `draft.txt` `## real geometry` perspective mode if prioritizing 3D next.

## Stage 6: v6 scene persistence, solid UX and presets (plan geometry.1)
plan id: geometry.1 (Stage 6: schema v6, UI controls, HUD toggle, solid presets)
review: Stages 4–5 checked clean; `index.html` file-map header updated to include `surface-geometry` and `surface-bounce`; `prepareSceneLayer` sets `sdf: null` explicitly.
changed: `world.js` — feature: added `MAX_THICKNESS`/`MAX_EDGE_WIDTH`/`DEFAULT_EDGE_WIDTH`/`EDGE_PROFILES` and extended `defaultMaterial()` with `{ thickness: 0, edge: "flat", edgeWidth: 8 }`.
changed: `scene.js` — feature: bumped `SCENE_VERSION` 5→6 (accepts v3–v5), persisted and bounded solid material fields, defaulted missing legacy fields to thin flat sheets.
changed: `presets.js` — feature: generalized `buildMaterialWorld`, added 4 solid presets (`solid-rounded-ceramic`, `solid-chamfer-slate`, `solid-cursor-relief`, `solid-flat-slabs`) in a dedicated `Solid` optgroup.
changed: `ui/ui.js`, `style.css` — feature: added `makeSlider().setDisabled`, per-option `makeSeg` tooltips, `.row.is-disabled` styling, `40px` `.row-val` width and taller `.light-dock` scroll cap.
changed: `ui/panel.js`, `ui/scene-controls.js` — feature: added per-layer Thickness, Edge (`Flat | < | Rounded`) and Bevel controls, Flat sharp/shadow-only note, disabled Backlight & Rim while solid without mutating saved values.
changed: `ui/light-dock.js` — feature: mirrored Thickness/Edge/Bevel for visible layers only (unanimous highlight for mixed edges, no overwrite on scene load), disabled Rim/Backlight when all visible layers are solid.
changed: `index.html`, `app.js`, `main.js` — feature: added top-panel `#btn-solid` toggle (`app.toggleSolid` with `WeakMap` restore for per-layer geometry and auto-switched Surface lighting + spotlight on unlit scenes).
changed: `tests/scene.test.js`, `tests/surface-lighting.test.js`, `tests/light-presets.test.js`, `tests/boot.test.js` — coverage for v6 round-trip, v3–v5 migration, bounds, solid presets, disable/restore, visible-only dock and HUD toggle.
validation: `node --check` 9/9 pass; full `node --test tests/*.test.js` 160/160 pass (0 fail); `experiments/surface-identity.cjs` unchanged (`14a2539f…`); 280×200 CPU render previews checked all 4 solid presets.
decisions: clicking `#btn-solid` on an unlit Emission scene auto-enables Surface + a warm front spotlight so solids read immediately, restoring Emission on toggle-off; Keep-on-scene-change leaves solid geometry per-scene.
pitfalls: `ui/panel.js` is now 609 lines (split candidate); binary alpha-0.5 EDT shows mild 1-texel normal ripples on curved `rounded` diagonals near `u→0`.
next: draft `geometry.2-plan.md` for standalone WebGPU real-geometry / perspective-camera mode (manual browser DPR 1/2 check remains for `geometry.1`).

## Solid curved-normal comb fix
plan id: geometry.1
changed: `surface-geometry.js`, `renderer-wgpu-surface.js` — fix: use matching ±3 source-texel gradient stencils for bevel normals, leaving contour distance/depth and shadow budgets unchanged.
changed: `tests/surface-geometry.test.js` — regression: binary disk normal-error energy below 15% of the previous stencil.
validation: syntax checks pass; targeted geometry/solid/WebGPU tests 41/41 pass; SwiftShader `surface-browser.cjs` passes (worst relative error 0.0618).
decisions: normal-only filtering is a bounded four-fetch fix for EDT staircase highlights; radius-35 disk RMS normal error falls 0.110 → 0.033. User-scene visual confirmation remains manual.
next: geometry.2 Stages 1–2, standalone camera and periodic extrusion math.

## Shared rim on solid contours
plan id: cross-view rim/falloff
changed: `surface-lighting.js`, `renderer-wgpu-surface.js`, `renderer-wgpu-3d.js`, `renderer-wgpu-3d-frame.js` — add source-facing rim to solid contours using existing shared width falloff and saved per-layer rim strength; preserve thin-sheet transmission separately.
changed: `ui/panel.js`, `ui/light-dock.js`, `geometry.1-plan.md`, `lighting.12-plan.md` — keep Rim active on solid layers and clarify contour meaning and Ctrl-drag dominant-axis behavior.
changed: `tests/surface-solid.test.js`, `tests/surface-browser.cjs`, `tests/webgpu-3d-frame.test.js`, `tests/boot.test.js` — assert solid edge response, zero interior contribution, rim value packing, and Rim-active/Backlight-disabled UI state.
validation: focused Node/frame suite 42/42 pass; full Node suite 217 pass, 1 skip; WGSL validation passed separately via `naga-wasi-cli`; SwiftShader `surface-browser.cjs` passes (worst relative error 0.0618), including solid rim edge/interior behavior. `scene3d-sides-browser.cjs` currently fails its concave-hole self-shadow threshold under the accepted centered tile-culling offsets (`selfShadowChanged=2`); temporarily reverting those offsets makes the fixture pass (`281`), so this remains an unresolved 3D browser fixture/render validation item, not recorded as a pass. `npm i --no-save` dependencies were temporary and no package metadata changed.
decisions: use one Rim strength and width function across 2D Surface, solid Surface, and 3D with view-specific contour implementations. Backlight/transmission remains thin-sheet-only. Browser validation is SwiftShader-based, not a hardware-adapter DPR pass.
next: hardware-adapter DPR 1/2 visual pass and verify width response on outer and hole contours; broader visual/e2e parity remains open.
