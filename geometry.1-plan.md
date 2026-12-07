# geometry.1 — Extruded sheet geometry: thickness with flat, chamfer and rounded edges

## Goal and boundary

Surface layers are thin sheets: every covered sample shades with `N = V = (0,0,-1)` and the
backlit rim is an additive border-distance term that only fires for sources behind the sheet.
That reads well for backlight, but a front light never lights an edge, a thick edge never
casts or self-shadows, and the rim boost is energy the flat sheet does not conserve.

This plan adds a separate solid geometry mode: each layer extrudes its alpha-0.5 contour
into a solid with thickness, and the edge between front and back surfaces is selectable as
**Flat** (sharp 90° wall), **Chamfer** (`<`, linear bevel) or **Rounded** (smooth fillet).
Thickness `0` is the current thin sheet and is byte-identical to the flat path, rim included.
Thickness above `0` shades the edge band with real normals through the existing BRDF, so front
and back lights both light the wall and the band moves with the light instead of glowing.

The mode is SDF-shaded, not meshed: the same fullscreen fragment shading, the same
front-to-back coverage compositing and the same pipelines render both modes. No mesh,
no contour tracing, no new pass and no new engine are introduced. Full mesh extrusion with
camera tilt or perspective is a separate subject; at the current top-down view a mesh side
wall projects to zero area and buys nothing over the SDF band.

## Model

Each layer carries a signed distance `s` in CSS pixels, positive inside the material, zero
at the alpha-0.5 contour, negative inside a hole. The outward contour normal is
`n = -grad(s) / |grad(s)|` (out of the material, into the hole). Front faces sit at the
plane `z`, back faces at `z + T`; the wall connects the two contours vertically.

- Thickness is per-layer material `thickness` in `0..1`, mapped to a visible band
  `B = thickness * 24` CSS px (the same ceiling as `rimWidth`). The full thickness in world
  units is `T = 2 * B / minDim`, so the band scales with the view like any world-space edge
  and always fits inside the `depthScale` gap between planes. `thickness = 0` selects the
  thin sheet.
- Edge profile is per-layer material `edge` in `flat | chamfer | rounded`. For a covered
  sample with `s >= 0`, let `u = clamp(s / B, 0, 1)` when `B > 0` (`u = 1` is front face,
  `u = 0` is the wall):
  - **Flat**: `u > 0` is front face `N = (0,0,-1)`, `z = planeZ`; the wall at `s = 0` is
    vertical `N = (n.x, n.y, 0)`, `z = planeZ + B / minDim`. The wall is edge-on to the
    top-down view and is invisible except through shadow and self-shadow.
  - **Chamfer** (`<`): `theta = (1 - u) * pi / 2`, `N = n * sin(theta) + (0,0,-1) * cos(theta)`,
    `z = planeZ + (B / minDim) * (1 - u)`. The normal rotates linearly from front to wall
    across the band; the highlight line is hard.
  - **Rounded**: `N = n * sqrt(1 - u*u) + (0,0,-1) * u`, `z = planeZ + (B / minDim) * (1 - u)`.
    The normal follows a half-cylinder of radius `B`; the highlight is smooth with no hard line.
- Only the front half (`s >= 0`) is a receiver. The back half (`s < 0`) is back-facing to the
  top-down view and is culled; it exists only as an occluder and through the existing
  transmission term. Coverage is unchanged: front plus wall composite with the texel alpha,
  exactly as the thin sheet does. Holes stay holes; the back face never shows through them
  as a second surface.
- `s` comes from the generator for noise layers: `noise.js` already computes the signed
  distance to the hole contour while writing alpha, so the exact field is cached alongside
  the tile at no extra synthesis cost. Painted and imported layers have no generator field;
  their `s` is derived from alpha by a separable distance transform at upload time
  (threshold 0.5, texel units, wrapped at the tile seam) and cached per layer until dirty.
  Both paths produce the same unit: CSS px at the layer's current period, so the band width
  is identical on CPU and GPU.

## Shading

`surfaceRadiance` and `surfaceDiffuse` take a full normal `N` instead of the hardcoded
`(0,0,-1)`. `V` stays `(0,0,-1)`. `NdotL`, `NdotH`, Fresnel, GGX and Smith are evaluated
with that `N`; the front face therefore reproduces the thin-sheet radiance exactly, the wall
(`NdotV = 0`) is diffuse-only, and the bevel interpolates between the two. Back-facing
samples (`NdotV <= 0`) are not receivers. The existing two-sided backlight branch applies
only to the thin sheet; a solid receiver is lit from the front by the wall normal and from
behind only through transmission, never through the additive rim term.

- Flat mode (`thickness = 0`) keeps the border-distance rim probe, `rimProfile` and
  `rimShape` unchanged. Solid mode disables the rim term in the shader (`rim` is forced to
  `0` when `thickness > 0`) so the edge is not counted twice; the rim slider is inert in
  solid mode.
- Segment visibility is unchanged for front receivers. A wall or bevel receiver at its
  raised `z` additionally tests its own front face as an occluder (sample `s` at the
  projected point; `s > 0` occludes), so a front light self-shadows the wall it faces.
  Other layers occlude exactly as before; vertical extrusion does not change the silhouette.
- Linear radiance stays in `rgba16float` on WebGPU and the CPU reference keeps its SDR
  shoulder only at byte encoding, so bevel highlights reach extended-range presentation the
  same way the rim first pixel does. No energy cap is added; the wall term is bounded by
  `NdotL <= 1` through the BRDF itself.

## Implementation

One new owner, everything else shared. Load order adds `surface-geometry.js` after
`surface-lighting.js` and before the renderers; `index.html` file map gains the entry.

- `surface-geometry.js` (new) owns SDF derivation and edge profiles: the wrapped distance
  transform for arbitrary alpha, the generator-field cache hook, `EDGE_PROFILES`,
  `edgeNormal(s, B, profile, nX, nY, out)` and `edgeHeight(s, B, profile)`, and the
  `thickness -> B` mapping. Pure and DOM-free, unit-testable under node. No rendering.
- `noise.js` (shared, minimal edit) exposes the signed distance already computed in
  `generate()` via an optional out array (`generateWithSDF`), leaving the RGBA output
  byte-identical. No synthesis change.
- `surface-lighting.js` (shared, extended) generalizes `surfaceRadiance`/`surfaceDiffuse`
  to a full `N`, adds the solid receiver path (sample `s`, gradient normal, profile normal
  and raised `z`, self-shadow test), and carries `thickness`/`edge`/`sdf` on the surface
  frame planes. `rimProfile`/`rimEdge` stay for the flat path.
- `renderer-wgpu-surface.js` (shared, extended) mirrors the same normal math in WGSL and
  samples the SDF array texture per fragment. The plane `srf` vec4 is reused
  (`srf.x` rim, `srf.y` thickness, `srf.z` edge enum) so the uniform layout and
  `surfaceUniformBytes()` are unchanged. `renderer-wgpu-bounce.js` is unchanged; solid
  diffuse feeds the same gather.
- `renderer-wgpu.js` (shared, extended) uploads the SDF as an `r16float` array texture
  alongside the RGBA layer array (clamped to `±32` px, box-filtered mips via the existing
  mip shader). `renderer.js` (CPU reference, shared, extended) samples the cached
  `Float32Array` directly at the reduced-resolution step.
- `world.js` (shared, extended) gains `thickness: 0, edge: 'flat'` in `defaultMaterial()`.
  `scene.js` (shared, extended) moves to schema v6: `prepareMaterial` validates
  `thickness` in `0..1` and `edge` in the enum, `captureMaterial` writes both; missing
  fields default to the thin sheet. `lighting.js` is unchanged; `depthScale` already bounds
  the thickness through the `B` mapping.
- `presets.js` and `light-presets.js` (shared, extended) add solid presets reusing the rim
  light recipes (`Solid · chamfer`, `Solid · rounded`, thickness `0.5`, rim `0`).
  `ui/panel.js` (shared, extended) adds a Thickness slider and an Edge seg
  (`Flat | < | Rounded`) to the material group; `ui/light-dock.js` (shared, extended)
  mirrors them as all-layer quick controls. `ui/scene-controls.js` is unchanged because
  geometry is per-layer.
- `tests/surface-geometry.test.js` (new) covers profiles, SDF derivation and the flat-mode
  identity. `experiments/geometry-sweep.cjs` (new) measures band coverage, facing response
  and CPU frame cost on stripe and circle fixtures, mirroring `rim-sweep`. `surface-smoke`
  gains solid fixtures (stripe at thickness `0 / 0.5 / 1`, all three profiles).

## Validation

- Unit: `s` is positive inside, zero at the contour and negative in holes for both the
  generator field and the derived field; `edgeNormal` returns front at `u = 1`, wall at
  `u = 0`, is unit-length throughout, and is monotone in `theta` for chamfer and rounded;
  `thickness = 0` reproduces the flat thin-sheet radiance exactly on CPU and in WGSL.
- CPU frame: a stripe fixture shows a front-lit bevel on the wall facing the source and a
  dark far wall, the lobe follows the cursor, interiors stay flat, holes stay unlit, and
  `thickness = 0` is byte-identical to the current Surface frame.
- Accuracy and cost: `experiments/geometry-sweep.cjs` reports `cpu_frame_ms` per profile;
  the solid path must stay within the rim probe's budget at equal band width (interiors
  cost one SDF tap, only band samples pay the gradient).
- WebGPU contract: shared WGSL exposes the same profile formulas and constants, the SDF
  texture is sampled at the plane LOD, the `srf` layout assertion still holds, and solid
  receivers stay out of the bounce gather except through diffuse.
- Manual: solid presets at thickness `0.25 / 0.5 / 1` in all three profiles — the chamfer
  shows a hard highlight line, the rounded edge shows a smooth roll-off, the flat edge
  shows no band but casts a self-shadow, and the lobe follows the cursor around a hole.
  Check DPR 1 and 2 and an extended-range display.
