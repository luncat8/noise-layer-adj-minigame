# geometry.3 — one surface contract for 3D sides and self-shadows

## Goal

Keep the existing real triangle meshes, but remove the split between the rasterized surface and the SDF surface used for shading. Rounded and chamfered sides must have continuous normals, visible geometry and shadow receivers must occupy the same point, and self-shadow bias must follow the metric surface normal rather than relying on a fixed ray-prefix skip. [Geometry.4](geometry.4-plan.md) extends this contract to shared Surface shading, narrow-feature caps and a central wall.

## Surface ownership

- `mesh-extrude.js` owns visible positions, topology, silhouette and vertex normals.
- `surface-geometry.js` owns the metric alpha EDT used by bevel distances and slab shadows, plus a separate wrapped shading field.
- Procedural layers retain the smooth contour-distance field already produced by `noise.generateWithSDF`. Its gradient supplies lateral normals; its magnitude is not used as a bevel or shadow metric.
- Painted and imported layers derive lateral normals from a gently blurred metric field.
- The shading field stores outward direction in RG and a separable wrapped box-blurred metric distance in B. B is only a continuous bevel-profile parameter, never a width, topology or shadow distance. Geometry.4 adds a narrow-feature cap in A and anchors B to the exact contour.
- `renderer-wgpu.js` uploads metric distance and shading field as separate `r16float` and `rgba16float` arrays. Surface rendering also binds the field for solid bevels and shadows.
- `renderer-wgpu-3d.js` samples the contour-normal field per fragment. It never replaces the rasterized world position with an analytic SDF height.

## Geometry and shading

- Mesh vertex normals are unit normals and are passed through unchanged. The vertex shader must not divide their components by period or thickness.
- When a contour-normal field is available, mesh extrusion samples it for bevel and flat-wall vertex normals, keeping mesh and fragment shading on the same normal source.
- The fragment identifies true caps from rasterized height and assigns them constant front/back normals. This prevents a smoothed band from painting rings onto flat cap triangles.
- On non-flat bevels, the fragment derives the profile angle from the contour-anchored B channel and lateral direction from RG; Geometry.4 caps the band with A on narrow features. It does not differentiate or rebuild a receiver position from the metric EDT.
- Flat walls use the smooth lateral normal. Missing or degenerate normal samples fall back to the mesh normal.
- Colour UVs remain inward-pulled at contours; geometry UVs come from world position as before.

## Shadows

- BRDF and visibility rays start at the actual rasterized receiver position.
- The owning caster offsets the ray origin along the metric SDF's own outward gradient, not the smooth shading normal. The offset is three source texels plus six at grazing angles; using the shading normal left silhouette acne because the two normal sources can disagree by a texel.
- The self-caster retains a short two-source-texel near-self interval and front/back rejection. The normal-oriented metric offset is what removes convex acne; the interval alone does not.
- Other casters, thin sheets, finite-source taps and the existing quality budgets are unchanged.

## Lifecycle

- `world.regen` retains the procedural contour field and clears metric/normal caches.
- Every painted or imported `pix` writer clears the procedural contour field, metric EDT, normal field and mesh cache.
- Scene regeneration recreates the procedural contour field; scene persistence does not serialize derived fields.
- Normal fields are built lazily for 3D and for solid Surface bevels, and cached until the next pixel write.

## Validation

- Node: procedural normal fields are finite, unit length, periodic and smoother than raw-EDT gradients; painted fallback remains finite and outward; mesh normals use the field when present; all existing mesh topology tests pass.
- WebGPU mock: separate shading array uses `rgba16float`, uploads only when the cached field changes, binds to 3D and solid Surface/bounce passes and is disposed with the renderer.
- WGSL: every module validates with `naga-wasi-cli`.
- SwiftShader: low/high mesh detail remains stable, left/right side lighting remains directional, a convex shell has no false self-shadow, concave lips still self-shadow, and lighting-control pixel checks remain unchanged.
- Manual: inspect rounded/chamfered presets at Hero/Side/Back, DPR 1/2, grazing lights, narrow holes and painted strokes.

## Out of scope

Shadow maps, BVH ray tracing, order-independent transparency and a new 3D SDF representation. The existing periodic slab shadow model remains the caster model; this stage makes its receiver and normals agree with the visible mesh.
