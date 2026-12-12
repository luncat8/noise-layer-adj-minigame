# geometry.1 — SDF-driven solid layers with controllable edge profiles

[Geometry.4](geometry.4-plan.md) supersedes the one-sided/full-depth profile below with matching 40% face bevels and a 20% central wall; the remaining solid ownership and material controls still apply.

## Goal

Give each alpha layer an optional solid-material mode. Thin sheets retain their current look and rendering path. A solid layer has a front face, a back face, thickness into scene depth, and one of three contour treatments: **Flat** (sharp edge), **Chamfer** (`<`, straight bevel), or **Rounded** (elliptic quarter-round). Holes are contours too: bevel and wall normals face into the hole. The surface lighting should reveal front-lit bevels, cast/self-shadow, and keep the thin-sheet rim behavior intact when solids are disabled.

This is a top-down, orthographic, SDF-shaded solid approximation for the existing 2D layer stack, not a general-purpose mesh editor. It shares the app's layer textures, lighting, compositing, and renderers. It does not add a scene-wide 3D camera or replace the existing rendering engine. A later camera/perspective feature can reuse the solid representation, but is outside this plan.

## Existing architecture and shared ownership

Keep the present source of truth: each layer's tile alpha defines its silhouette, `surface-lighting.js` owns CPU reference lighting and frame assembly, `renderer-wgpu-surface.js` mirrors that lighting in WGSL, and the scene schema persists per-layer material. CPU and WebGPU must consume the same alpha/SDF semantics and profile equations.

Add one DOM-free owner, `surface-geometry.js`, loaded after `surface-lighting.js` and before the renderers. It owns signed-distance generation, edge-profile math, and CPU-side profile helpers. Do not create a parallel renderer or fork shared lighting logic. Do not make rendering code own texture/SDF derivation. The WebGPU upload/lifecycle remains in `renderer-wgpu.js`; WGSL and its packed material inputs remain in `renderer-wgpu-surface.js`.

The implementation will touch the existing shared files only at their natural boundaries:

- `noise.js`: expose the generator's contour distance without changing generated RGBA bytes.
- `surface-geometry.js` (new): reusable analytic/profile math, wrapped alpha distance transform, and tests' pure API.
- `surface-lighting.js`: solid receiver normals/positions, lighting, visibility and CPU reference path; preserve thin-sheet functions and behavior.
- `renderer.js`: CPU SDF sampling and solid material shading through the reference implementation.
- `renderer-wgpu.js`: cache and upload the SDF representation with the matching tile; maintain it through dirty uploads and device loss.
- `renderer-wgpu-surface.js`: same profile and shading equations in WGSL, extending uniforms/textures deliberately rather than relying on spare fields without an asserted layout.
- `world.js`, `scene.js`: per-layer material defaults, validation, capture and schema migration.
- `ui/panel.js`, `ui/light-dock.js`: editable controls and their all-layer quick-control behavior; `presets.js` and `light-presets.js`: optional solid examples.
- `index.html`: ordered script load, and `AGENTS.md`: source map.
- `tests/surface-geometry.test.js` and targeted CPU/WebGPU fixtures: validate distance, geometry, compatibility and parity.

No changes are needed in `surface-bounce.js` initially: solid diffuse may enter the existing gather through its established diffuse input, but solid specular/emission must not be added to bounce. `lighting.js` remains the owner of lights and layer placement, not material geometry.

## Material and coordinates

Store two distinct dimensions; do not conflate visible bevel width with physical thickness:

- `thickness`: depth extent, normalized to the layer-plane spacing and clamped below one plane gap (initial UI range `0..0.8`). `0` means the current thin sheet. A positive value maps to `T = thickness * depthScale`, where `depthScale` is already the spacing between layer planes.
- `edgeWidth`: in-plane bevel width in CSS pixels, initially `0..24`. It is independent of `T`. It determines how far the bevel recedes from the alpha contour. Flat edges do not use it. Zero width with positive thickness is a sharp vertical wall.
- `edge`: `flat | chamfer | rounded`; default `flat`.

Use the tile's alpha-0.5 contour as the solid boundary. The cached signed distance `sTile` is in source texels, positive in material, zero on the contour, and negative outside/in a hole. Convert at sample time to CSS pixels with `sCss = sTile * SPAN * layer.scale / TILE`, then to world xy with `sWorld = sCss / minDim`. This keeps cached fields independent of layer scale and viewport size. `nOut` is the normalized outward xy normal (into a hole for a hole boundary). The view vector and front face convention remain `V = (0,0,-1)`; world `+z` is away from the viewer. A layer's front plane is at its existing `z`; its back face is at `z + T`. Its volume occupies the alpha silhouette between those planes.

Let `B = edgeWidth / minDim` in world xy units, with `minDim` explicitly defined as the smaller drawable dimension in CSS pixels (the same normalization used by layer/world coordinates). For a non-flat bevel and `0 < s < edgeWidth`, define `u = s / edgeWidth`, where `u=0` is the contour and `u=1` meets the unchanged front face. Let `q(s)` be depth from the front plane toward the back, in world-z units. Define the profile first, then derive its normal from its gradient:

- Flat: the front face remains at `q=0`; a sharp side wall is at the contour and spans `q=0..T`. It has a horizontal normal and projects to zero width at exact top-down view. Its visible effects are shadow/occlusion, not a fabricated shaded band.
- Chamfer: `q(u) = T * (1-u)`. The profile is a planar bevel from the back-depth side of the contour to the front face at `s=edgeWidth`.
- Rounded: `q(u) = T * (1 - sqrt(max(0, 1 - (1-u)^2)))`. This is an elliptic quarter-round with independent horizontal radius `edgeWidth` and depth radius `T`, meeting the vertical wall tangentially at the contour and the front face tangentially at the inner edge.

The profile's xy-depth surface normal is obtained by differentiating `q(sWorld)` and normalizing the surface normal that faces the viewer: `N = normalize((-q'(sWorld) * nOut.x, -q'(sWorld) * nOut.y, -1))`. This sign follows the declared outward-normal and +z-away conventions. Clamp the rounded derivative only at the endpoint singularity; test the limiting normals. The profile's front endpoint is exactly `(0,0,-1)`. The contour endpoint tends to a horizontal outward normal. Do not interpolate a normal independently of height.

At the contour, retain the alpha coverage ramp from the original tile so the silhouette remains antialiased and both renderers composite coverage identically. The SDF defines geometric locations and normals; it does not replace the color/coverage texture. The bevel is only evaluated inside the covered material. Holes use the same profile with their own outward-to-hole gradient. The hidden back face is an occluder, not a second top-down receiver.

## SDF lifecycle

- Every tile, procedural or painted/imported, uses one field: the wrapped alpha-0.5 Euclidean transform described above, computed on first solid use and cached on the layer. The generator's internal level-set value shares the zero contour but is not a metric (its magnitude can differ from the Euclidean distance by tens of texels near holes), so bevel widths never read it. Thin-sheet layers never compute the field.
- Pixel writers (generator regeneration, paint commits, scene import, test or smoke writers) clear the cached field with the pixels, so the next solid frame rebuilds it from alpha.
- Cache the field on the layer; rebuild it when alpha changes (paint, import, generator changes, texture replacement). Layer scale/period and position/angle do not invalidate the tile-space field; convert texels to CSS/world distance at sampling time with the layer's current scale.
- Clamp to `±64` source texels, enough for the 24 CSS px maximum bevel and bounded local queries across the layer-scale range. Do not box-filter signed distances into ordinary mip levels: averaging moves the zero contour. First implementation samples SDF at LOD 0 with wrapped coordinates; if aliasing/cost requires mip support later, it must be a distance-aware representation validated not to move the zero contour beyond 0.5 source texel.

## Lighting and shadows

Generalize the CPU reference's direct BRDF inputs to a full receiver normal while preserving the exact existing thin-sheet defaults. `V` stays `(0,0,-1)`. For front-facing receivers (`NdotV < 0` is back-facing under the existing convention; exact grazing `NdotV == 0` is valid for diffuse but not specular), use the same diffuse, Fresnel, GGX and Smith terms. Avoid dividing by zero in grazing specular; it should tend continuously to zero. Emission remains material emission. A solid's wall/bevel is lit by its derived normal and may receive a source-facing contour highlight using the shared rim strength and width controls.

Transmission remains a thin-sheet property; do not invent a volume-transmission model. The existing rim strength and width controls apply to both thin-sheet backlit edges and solid contours. On solids, use the derived contour normal and a bounded distance profile so the highlight follows the source and falls off over the shared width; it must not brighten solid interiors. Keep Backlight disabled at positive thickness, but leave Rim active and make the distinction explicit in the UI.

At the solid surface point, visibility must account for the actual receiver depth and occluder volume. The front/back plane silhouette stays the same; the SDF volume fills between the planes. Implement a bounded height-aware visibility query against intervening solid layers, and use the existing segment visibility for thin sheets. Establish a small fixed sample budget, report it, and test a thin-sheet-only scene against the prior path. If the bounded march cannot meet CPU cost, solids may initially use hard silhouette visibility, but must not claim bevel self-shadow accuracy; record that limitation and keep the lighting interface ready for the march.

Do not reuse a one-point alpha test as a height-aware self-shadow. Do not count the same bevel as both a solid receiver and an additive rim. Do not add solid specular or emission to the one-bounce diffuse gather.

## Scene, UI and compatibility

Bump scene schema from v5 to v6 when material geometry fields are introduced. Validate `thickness` as finite in `0..0.8`, `edgeWidth` in `0..24`, and `edge` in the three-value enum. Missing fields in older scenes default to `thickness: 0`, `edgeWidth: 8`, `edge: 'flat'`; this is a strict visual compatibility default because the solid path is inactive. Persist and capture all fields. Import preparation stays atomic.

Expose a per-layer Thickness slider, edge profile segmented selector (`Flat | < | Rounded`), and bevel-width slider that is disabled for Flat or zero thickness. Use an explicit label or help text that Flat is a sharp, shadow-only edge at this camera angle. Keep Rim available at every thickness; disable only Backlight for solids. Rim strength remains per-layer and Rim width is shared across thin and solid contours. The light dock mirrors the controls only if its all-layer semantics are unambiguous; if mirroring, clearly apply to all visible layers and do not silently overwrite per-layer values on scene load.

A thickness-zero material must take the old path, including rim, and remain byte-identical on the CPU renderer. GPU must preserve the existing shared shader contract and uniform alignment; add an asserted layout change if adding material fields or a texture binding. Scene files generated before v6 remain readable and appearance-identical.

## Implementation order

1. **Geometry math first:** implement the analytic profile equations, derived normals, endpoint limits and pure tests. Require unit normals and finite values throughout, and compare normals with a finite-difference profile gradient within 0.5 degrees except at the explicitly tested rounded endpoint limit.
2. **Distance field:** expose generator distance while proving generated RGBA byte identity; implement wrapped alpha distance transform and analytic circle/stripe fixtures. Verify sign, contour and distance accuracy before renderer integration.
3. **CPU-only solid receiver:** add material dimensions/normal/depth to the reference path, with thickness-zero identity test and textured CPU fixtures for hole and outer contours. Measure cost against the existing rim probe at the same pixel width.
4. **WebGPU mirror:** add SDF cache/upload and WGSL profiles, verify layout assertions, parity fixtures and device lifecycle. Keep thin-sheet rendering on the established path.
5. **Visibility/shadows:** add depth-aware solid occlusion/self-shadowing after direct CPU/GPU geometry is correct; measure fixed sample costs. If deferred, label exact scope in the UI/plan rather than implying physically correct shadows.
6. **Persistence and UX:** v6 migration, controls and presets last. Test round-trip, v5 defaults, control disabling/restoration, and all-layer quick-control semantics.

## Validation and acceptance

- **Profile math:** finite `q`, finite unit `N` (`abs(|N|-1) < 1e-5`) for band samples; numerical normal/profile-gradient angular error `< 0.5°` away from endpoint singularities; exact front-face normal at the inner endpoint and the expected horizontal limit at the contour.
- **Distance:** positive inside, negative outside/holes, zero at the alpha-0.5 boundary; wrapped seam fixture agrees from either side; pixel-center alpha-derived circle error `<= 0.5 source texel` over the bevel band (equivalent to `0.25 CSS px` at scale 1).
- **Compatibility:** procedural RGBA output unchanged for existing seeds; scene v5 loads to thin material defaults; thickness zero yields exact CPU pixel equality with the pre-solid reference for representative no-rim and rim scenes. WGSL parity is within the existing Surface smoke tolerance.
- **Shading:** bevel normals face the expected side around both outer and hole contours; front lights move highlights as expected; solid rim follows outer/hole contours and fades by shared width without lighting interiors; holes remain transparent; thickness zero retains existing rim and transmission.
- **Shadowing:** only assert depth-aware self-shadow if the bounded march is implemented. Compare solid and thin fixtures; no receiver may shadow itself through the front-facing segment. Record sample count and CPU frame cost.
- **Performance:** report CPU frame milliseconds separately for Flat, Chamfer and Rounded on stripe and circle fixtures at equal dimensions. Solid CPU path target: no more than 1.5x existing rim-probe cost on the same fixture; if exceeded, optimize or keep the feature opt-in and state the cost. GPU checks include texture memory and upload/rebuild timing.
- **Manual pass:** flat, chamfer and rounded outer contours and holes at thickness `0 / 0.25 / 0.5 / 0.8`; inspect at DPR 1 and 2, with front, side and behind lights; ensure old scenes look unchanged, controls disable/restore correctly, and imports/paint update the SDF.

## Out of scope

Perspective or camera orbit; general mesh export; arbitrary multi-material solids; physically based volume transmission; dynamic topology/mesh generation; geometry-dependent refraction. The SDF solid stays integrated with the current layer stack and top-down lighting model.