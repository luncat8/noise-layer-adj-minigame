geometry.3



### Root cause
The silhouettes were already real triangle meshes. The problem was the hybrid shading path:

- Binary alpha EDT gradients produced quantized, comb-like normals.
- Cap triangles reused contour vertices, allowing bevel shading to spill across flat faces.
- Self-shadowing relied on a fixed ray-prefix skip and could offset along a different normal from the caster field.

### Changes
- Kept rasterized mesh positions authoritative; removed SDF position reconstruction.
- Retained procedural contour fields through regeneration and scene restore.
- Added a separate smooth shading field:
  - `RG`: lateral normal
  - `B`: blurred metric distance used only for bevel-normal interpolation
- Painted/imported layers use a wrapped blurred-EDT fallback.
- Flat caps now receive constant front/back normals based on raster height.
- Self-shadow rays offset along the metric SDF’s outward gradient.
- Added complete derived-field invalidation across regeneration, painting and imports.
- Updated cache keys, GPU uploads, tests, plans and worklogs.

### Validation
- Full Node suite: **201/201 passed**, including WGSL validation.
- SwiftShader side/shadow test:
  - Stability mean: **0.0801** — limit `<0.1`
  - Maximum stability error: **16**
  - Left/right light advantage: **53.64 / 159.59**
  - Shadow-changed/darkened: **3157 / 3157**
  - Shadow-brightened: **0**
  - Convex self-shadow delta: **0**
  - Concave self-shadow samples: **293**
- Lighting-control browser test passes; Emission-only Surface controls remain exactly quiet.
- New 1024² shading-field build: approximately **64 ms**.

Remaining validation is the manual hardware-adapter pass at DPR 1/2 with grazing lights.