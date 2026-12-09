
# user's prompt

3D mode.
investigate is bevel and light create proper geometry and smooth. currently i see some comb vvv pattern especially on 'rounded' sides

# report

## 1. Comb/vvv on rounded sides — root cause found and fixed

`meshProfileVertex` stored flank normals with the **wrong sign**: slope was `+|dh/ds]` while the field gradient points *into* the material, so every rounded/chamfer flank normal pointed inward — but the crest special case was already outward. That made crest and flank disagree ~180° across the ~2px band at every rounded silhouette vertex → the comb teeth. Numerical proof: **1160/1160 flank vertices dot-negative** vs outward radial before the fix.

- Fix: slope is now `dh/ds` (negative) on both chamfer and rounded; crest untouched.
- Regression test: every non-cap vertex of a rounded/chamfer disk must have an outward radial normal (15/15 pass).
- Browser before/after shots show the previously black (inward-normal, unlit) rounded edges rendering properly lit.

## 2. Shadows wire-off — wired, plus a deeper bug it uncovered

- `frame[94]` now reads `world.lightShadow === 'off'` (was the nonexistent `lighting.shadow`, so 3D shadows could never be disabled). Tooltips updated: Mode row drops "the Shadows setting" from the Emission-only list; Shadows row notes it also gates the 3D march.
- While verifying pixel-exactly, I found **3D shadows had never actually worked**: `l.sdf` is only computed by the Surface renderer, so `sdfArray` stayed zero in 3D — the bevel band check then skips every tap (rounded/chamfer layers never occlude) and the rim's `distCss` read zeros. `render3D` now ensures `surfaceLayerSdf(l)` before the sync (cached on the layer, invalidated on paint like everything else).
- Verified on SwiftShader: deterministic blob scene — shadows on/off differ on **53,887 px**; default scene — **341,328 px**, luma 53 (both lights fully occluded) → 109 (gate off). Before the SDF fix the same tests were byte-identical.

## 3. Parity plan (awaiting your review)

Written into `geometry.2-plan.md` as a new **“2D lighting feature parity in 3D”** section + Stage 10 — semantic parity on the *existing* controls, no new UI:

| Control | 3D home | Design |
|---|---|---|
| Quality | Solid | shadow-march step budget (3/6/12) + single-tap at low; Camera→Detail stays geometry |
| Bounce | Solid | one virtual mirrored light per light, capped by direct diffuse (same rule as 2D) |
| Background light | Emission | warm backdrop emitter quad behind the stack |
| Deep | Emission | deepest-visible-layer warm glow (`carrierIndex` rule) |
| Depth fade | Emission | per-layer mix toward `world.bg` by stack depth; Solid keeps Camera→Fog |
| Drop shadow | Emission | offset dark copy of the same mesh, one extra draw per layer |
