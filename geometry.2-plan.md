# geometry.2 — WebGPU real 3D geometry and perspective camera mode

[Geometry.4](geometry.4-plan.md) supersedes the midpoint knife-edge profile below with matching 40% face bevels and a 20% central wall; the mesh, camera and renderer architecture remain unchanged.

## Goal

Add a third top-level mode, **3D** (`scene3d`), alongside **Playground** and **Match**. Layers render as real extruded 3D triangle meshes viewed through an interactive perspective camera on **WebGPU only** — no CPU render fallback and no WebGL backend.

Every layer shares the existing procedural noise generators, seamless tile brush, palettes, dynamic lights, cursor light, PBR materials (`roughness`, `metallic`, `emissive`, `emissiveStrength`), and solid dimensions (`thickness`, `edge: flat | chamfer | rounded`, `edgeWidth`). Where `geometry.1` shades orthographic top-down SDF bevels (keeping vertical `flat` walls invisible), `geometry.2` exposes real vertical walls, true perspective parallax through stacked holes, grazing views into chamfered (`<`) and rounded bevel channels, extruded back faces when orbiting behind the stack, hardware depth occlusion, and perspective view vectors for specular reflections.

## Availability and fallback contract

- **WebGPU required:** `3D` mode runs exclusively on the WebGPU device owned by `renderer-wgpu.js`.
- **No WebGPU / forced CPU (`?renderer=cpu`):** the `3D` button in the top HUD mode selector is disabled with an explanatory tooltip (`"Requires WebGPU"`). No software 3D rasterizer is loaded or executed.
- **Runtime device loss:** if the WebGPU device is lost while in `scene3d`, the app disposes all 3D GPU resources, switches the renderer to CPU as today, switches `app.mode` to `playground`, disables `#mode-3d`, and shows a non-fatal HUD status message explaining that 3D requires WebGPU.
- **Importing a saved `scene3d` PNG without WebGPU:** scene validation succeeds atomically, world layers/materials/lights are preserved, and the app opens the scene in `playground` with a status note instead of failing the import.
- **HDR/SDR presentation reuse:** `3D` renders into the same linear `rgba16float` intermediate target as Playground, so native extended-range HDR output, exposure, peak-preserving SDR tone mapping, and `Save PNG` SDR snapshots work uniformly without a second presentation path.

## Existing architecture and new owners

Follow classic `<script>` load order, plain top-level globals, zero build tools, zero third-party dependencies (no Three.js or external triangulators), and guarded `module.exports` for Node unit tests.

New files (each focused and under ~600 lines):

- `camera3d.js` (DOM-free): perspective orbit camera state, view/projection matrix math, screen-to-world ray casting, frustum-vs-layer visible tile bounds, optional smooth damping, named view presets, and camera serialization bounds.
- `mesh-extrude.js` (DOM-free): periodic sub-pixel contour distance field at mesh resolution, Marching Squares contour extraction with asymptotic-decider saddle disambiguation, sharp-corner crease detection, quad-merged flat caps, watertight symmetric `flat` / `chamfer` / `rounded` indexed mesh generation, triangle-budget capping, and lazy per-layer cache helpers (`layer.mesh3d`).
- `renderer-wgpu-3d-frame.js` (DOM-free): shared frame/layer/caster uniform packing, light transforms, quality budgets, visible-layer draw records, carrier selection and paired drop-shadow slots; owns the CPU-side 3D lighting contract.
- `renderer-wgpu-3d.js` (WebGPU-only): GPU vertex/index buffer cache per layer, `depth24plus` (and optional 4× MSAA) targets, instanced WGSL vertex/fragment shaders (direct PBR + 3D periodic SDF shadow march + horizon fog), thin-sheet 3D plane pipeline, Emission backdrop pass, depth-tested additive point-light billboards, optional wireframe debug pipeline, resize and disposal.
- `ui/camera-controls.js`: compact `Camera` control card (`FOV`, `Detail`, `Fog`, `MSAA`, `Wireframe`, view preset buttons, pointer hints).

Natural touchpoints in existing owners:

- `index.html`: add `<button id="mode-3d" type="button">3D</button>` inside the top-panel mode group (`Playground | 3D | Match`), `<button id="btn-camera">` (visible only in `3D`), `<aside id="camera-panel" class="panel thin" hidden></aside>`, and the four ordered `<script>` tags.
- `world.js`: clear `l.mesh3d = null` in `regen(l)` alongside `l.sdf = null`.
- `ui/panel.js`: clear `layer.mesh3d = null` in `commitPix(layer)`. Existing layer list, brush, generator, and material/solid controls remain live in `3D` mode.
- `scene.js`: bump `SCENE_VERSION` `6 → 7` (accepting `v3–v6`), allow `mode: 'scene3d'`, persist and validate an optional `camera` block (`yaw`, `pitch`, `distance`, `target`, `fov`, `meshQuality`, `fog`), defaulting missing fields on older scenes.
- `presets.js`: add `3D` presets (`mode: 'scene3d'`) under a dedicated `3D` `<optgroup>` in `#preset-select`.
- `renderer.js`: expose `has3D: false`.
- `renderer-wgpu.js`: expose `has3D: true` and `render3D(world, camera, options)` delegating into `renderer-wgpu-3d.js`; forward resize, snapshot capture, and device-loss disposal.
- `app.js`, `main.js`: manage `mode = 'scene3d'`, route canvas orbit/pan/dolly/touch/`R`-reset/click-to-spawn-light events, keep camera responsive while layer drift is paused, and handle smart default lighting when entering `3D` from an unlit Emission scene.
- `style.css`: styling for the camera panel and disabled `#mode-3d` state.

No changes to `noise.js`, `match.js`, `png.js`, `surface-bounce.js`, or `text-mask.js`.

## Coordinate system and units

Preserve the existing right-handed world basis so layer depths and lights transfer 1:1 from `Playground`:

- `+x` right, `+y` down, `+z` deeper into the scene (`x × y = +z`).
- Scale: `1.0` world unit equals `minDim` CSS pixels at the reference viewport plane.
- Origin centering: map normalized screen coordinates `(0.5 * w / minDim, 0.5 * h / minDim)` to `(0, 0)` in world `xy` so orbiting rotates cleanly around the center of the layer stack.
- Layer `i` (`0` = front/top, `n - 1` = deepest): front plane sits at `z_i = (i + 0.5) * depthScale`, back plane at `z_i + T_i`, where `T_i = thickness * depthScale` (`thickness ∈ [0, 0.8]`, `depthScale = world.lighting.depthScale`).
- Clip space follows WebGPU NDC: `x ∈ [-1, 1]`, `y ∈ [-1, 1]` (`+y` up, achieved by negating the view-to-clip `y` projection row), depth `z ∈ [0, 1]` with `near = 0.02`, `far = 64` in `depth24plus`.
- Front-facing triangle winding is consistent counter-clockwise in clip space with back-face culling enabled for closed solid meshes (`cullMode: 'back'`) and disabled (`cullMode: 'none'`) for `thickness === 0` thin sheets.

## Geometry extraction and watertight profiles

Do not rely on screen-space raymarching in place of meshes: extract **real indexed `triangle-list` geometry** for one seamless periodic tile `[0, 1) × [0, 1)` per solid layer, and instance it across visible frustum repeats.

### 1. Sub-pixel periodic distance field

Downsample the layer's `1024×1024` alpha channel (area-averaged box filter) onto a periodic extraction grid of size `N × N`:

- `MESH_QUALITY_RES = { low: 128, medium: 256, high: 512 }` (default `medium = 256`).

Compute a wrapped signed distance `s` (in tile-normalized texels, positive inside material `alpha >= 0.5`, negative in holes) with sub-pixel boundary offset derived from the antialiased alpha ramp inside crossing cells (`(alpha - 0.5) / max(|grad(alpha)|, eps)` clamped to `[-0.5, 0.5]` along boundary cells before propagating Euclidean distance). Seed a wrapped separable squared-distance transform with those offsets. Clamp nonzero contour distances to at least `0.01` extraction texel so exact alpha ties cannot collapse triangles on float32 upload. Sub-pixel crossing refinement removes the 1-texel staircase normal ripples seen on binary-thresholded distance transforms along curved diagonal holes.

The area-filtered samples lie at extraction-cell centers. Mesh-local nodes use integer grid coordinates; return `originOffset = 0.5 / meshRes` and place the tile at `(posH.xy + originOffset) * period + instanceOffset`. Texture UVs include the same offset (plus the inward wall pull), keeping the geometry aligned with the source texture without clipping contours a second time at tile boundaries. Sheet fallbacks use `originOffset = 0`.

### 2. Symmetric watertight bevel profiles

Because the perspective camera can orbit to low grazing angles and behind the stack, solid slabs are **closed volumes** connecting front (`z = 0`) and back (`z = T`) faces. Parameterize normalized height `h(u) ∈ [0, 1]` where `u = clamp(s / B, 0, 1)` (`s = 0` on the contour, `s >= B` on the flat interior cap, `B = edgeWidth / (SPAN * layer.scale)` in tile UV units):

- **Flat (`flat`):** front cap at `h = 0`, back cap at `h = 1`, connected along every `s = 0` Marching Squares contour segment by a vertical quad strip spanning `h ∈ [0, 1]` with horizontal outward normal `(nOut.x, nOut.y, 0)`. Adjacent wall segments share smoothed normals when `dot(n0, n1) >= cos(48°)` and split (creased) at sharper corners so `squares` windows keep crisp architectural edges.
- **Chamfer (`chamfer`, `<`):** symmetric V-bevel meeting along the midline `h = 0.5` at the contour `s = 0`:
  - Front surface: `h_front(u) = 0.5 * (1 - u)`
  - Back surface: `h_back(u) = 1 - h_front(u) = 0.5 * (1 + u)`
  - No vertical wall skirt is required because front and back caps meet along the exact shared `s = 0, h = 0.5` contour vertices. When `edgeWidth === 0`, fall back to `flat`.
- **Rounded (`rounded`):** symmetric elliptic bullnose connecting front (`h = 0`) and back (`h = 1`) tangentially at the contour (`h = 0.5`):
  - Front surface: `h_front(u) = 0.5 * (1 - sqrt(max(0, 1 - (1 - u)^2)))`
  - Back surface: `h_back(u) = 1 - h_front(u)`
  - Front and back meet along `s = 0, h = 0.5` with horizontal outward normal `(nOut.x, nOut.y, 0)`. When `edgeWidth === 0`, fall back to `flat`.

### 3. Self-intersection-free cap + bevel triangulation

Avoid naive polygon normal-offsetting, which folds over and self-intersects whenever a strut or bridge is narrower than `2 * edgeWidth`. Use a **hybrid clipped height-shell with merged flat interiors**:

1. **Empty culling:** cells whose 4 corners and center satisfy `s <= 0` emit zero triangles.
2. **Flat interior quad merging:** mark cells with all 4 corners `s >= B` (for `flat`, all 4 corners `s > 0`). Merge contiguous power-of-two blocks (up to `32 × 32` grid cells) into single front + back quads (`2` triangles per face), reducing interior cap triangle counts by >90% while keeping identical geometry and UVs. A completely filled tile bypasses the block limit and emits one quad per cap (4 triangles total).
3. **T-junction stitching:** where a merged interior quad borders a finer bevel cell, emit edge-midpoint fan triangles along the shared border so no hairline depth cracks open at oblique angles.
4. **Bevel band cells (`0 < s < B`):** triangulate each active cell's front and back shells with `h_front(u)` and `h_back(u)`. On narrow struts where `max(s) < B`, opposite bevels meet naturally along the medial ridge (`s` maximum) with zero overlap or inverted triangles, and rectangular corners form clean miters (`chamfer`) or dome rounds (`rounded`) automatically.
5. **Boundary clipping (Marching Squares):** crossing cells (`s` changes sign) use the asymptotic decider (`s00 * s11 - s10 * s01`, with disconnected material on exact ties) for saddle disambiguation so diagonal `squares` cells never falsely merge. Sub-pixel `s = 0` intersections clip each cell's covered polygon cleanly into 1–3 fan triangles terminating right on the smooth contour loop (paired with the vertical wall strip for `flat`).
6. **Periodic seam invariance:** sample indices wrap modulo `N`, and edge intersection interpolation uses the exact canonical ordered endpoint pair `(min, max)` so adjacent tile instances share bit-identical seam coordinates and normals with zero cracks.
7. **Sparse active-cell traversal:** omit cells with no positive corner before building the block list; grid-node contour normals use direct wrapped central differences, retaining bilinear sampling only for fractional intersections.

### 4. Vertex layout and live thickness scaling

Store **normalized height `h ∈ [0, 1]`** and **lateral profile slope `(sx, sy)`** rather than baking `thickness * depthScale` into vertex positions:

```
struct Vertex3D {
    posH:   vec3f, // tile UV (u, v) in [0, 1], normalized depth h in [0, 1]
    slope:  vec3f, // lateral profile slope in tile UV units + face sign (-1 front, +1 back, 0 vertical wall)
    uv:     vec2f, // texture sample UV (pulled 0.5 source texel inward on walls to prevent transparent-black bleed)
}; // 32 bytes / vertex, indexed with uint32
```

In the vertex shader, expand `z = planeZ + posH.z * T` and compute the exact world-space normal from `slope` scaled by `T / period` (for `faceSign == 0`, `N = normalize(vec3(slope.xy, 0))`; otherwise `N = normalize(vec3(-slope.x * T / period, -slope.y * T / period, faceSign))`). For the front shell, store `-grad(h_front)` in `slope.xy`; for the back shell, store `grad(h_back)` (the same lateral slope). At a rounded contour, store a horizontal outward unit normal with `faceSign = 0`. Dragging **Thickness** or **Depth scale** updates a single uniform at full frame rate with **zero mesh rebuilds**.

Note on `rounded` bevel smoothness: when `edge === 'rounded'` and `roughness < 0.4`, the fragment shader optionally evaluates the analytic bullnose normal from the layer's `r16float` SDF gradient inside the band `0 < s < B`, avoiding polygonal specular banding without raising grid density.

### 5. Cache lifecycle and adversarial triangle budget

- Cache `{ key, vertices, indices, triCount, vtxCount, meshRes, originOffset, downgraded, sheet }` on `layer.mesh3d`.
- Cache invalidation key: `(pix ref, edge, edgeWidth, layer.scale, meshRes)`. Note that `ox`, `oy`, `angle`, `speed`, `opacity`, `thickness`, `depthScale`, PBR shading params, lights, and camera transforms never rebuild the mesh.
- Clear `layer.mesh3d = null` in every `layer.pix` writer (`regen`, `commitPix`, `prepareSceneLayer`, `prepareImageTextures`).
- Coalesce rapid `Bevel` or `Scale` slider drags to at most one rebuild per animation frame.
- **High-frequency protection:** cap each layer mesh at `MAX_LAYER_TRIS = 250_000` (roughly 12 MiB vertex+index worst case). For extreme micro-hole patterns (such as 1 px `Pixel rain`), automatically step `meshRes` down (`512 → 256 → 128`); if still over budget, render the layer as a textured 3D sheet for that frame and surface a concise non-fatal status note rather than stalling or running out of memory.

## Instanced periodic tiling

Each layer tile covers `[0, period) × [0, period)` where `period = SPAN * layer.scale / minDim` in world units, offset by `((layer.ox, layer.oy) − (w, h) / 2) / minDim` in the centred viewport. Use the same offset for the frustum bounds, caster and mesh.

- Intersect the frustum edges with the slab `[z_i, z_i + T_i]`, including near and far corners inside the slab. Fog tints geometry; it must not remove tiles from the drawing range.
- Convert the intersected AABB into integer tile indices `[ixMin..ixMax] × [iyMin..iyMax]`, capped at `MAX_TILE_INSTANCES = 169` (`13 × 13` centered around the camera look target on that plane).
- The eight frustum corners unproject once per camera update (`camera3dFrustumCorners`) and every slab of the frame culls against that cached set; the per-frame range object is reused, never allocated.
- Pack instance `(offsetX, offsetY)` pairs into one preallocated instance buffer, back to back across layers, and execute **one `drawIndexed(indexCount, instanceCount)` per visible layer**. Each draw reads its own `instanceOffset`, and the frame uploads only the packed instance count, not the `169 × layers` worst case.
- Triangle-edge indices for wireframe drawing are twice the mesh indices, so the per-layer wire index buffer is built on the first pass that needs edges and cached with the mesh; a solid-only session never allocates it.
- Mix toward `world.bg` in linear light using camera-to-fragment XY distance. Smoothstep from zero at `0.55 × R_fog` to `camera.fog` at `R_fog = max(1, 8 × camera.fog × camera.distance)`.

## Perspective camera and interaction

`camera3d.js` owns the orbit state (plain mutable object, zero allocations per frame):

- `yaw` (rad, unbounded, wrapped to `[-π, π]` on capture), default `0.42` (~24°).
- `pitch` (rad, clamped to `[-1.45, 1.45]` to avoid gimbal lock), default `0.48` (~27°).
- `distance` (world units, clamped to `[0.25, 18]`), default `1.85` (frames the viewport width cleanly at 45° FOV).
- `target` (`[tx, ty, tz]`, world units, clamped to `[-8, 8]` in `xy` and `[-2, 30]` in `z`), default `[0, 0, n * 0.5 * depthScale]`.
- `fov` (vertical degrees, clamped to `[25, 90]`), default `45`.
- `meshQuality`: `'low' | 'medium' | 'high'`, default `'medium'`.
- `fog`: `0..1`, default `0.35`.

Named camera presets (instant or smoothly damped transition):

- **Hero** (`yaw: 0.42, pitch: 0.48, distance: 1.85`) — default 3/4 view showing walls, bevels, and stacked hole parallax immediately.
- **Top** (`yaw: 0, pitch: 0, distance: 1.55`) — straight-down perspective view aligned with Playground.
- **Side** (`yaw: 1.05, pitch: 0.92, distance: 1.65`) — low oblique slice highlighting layer spacing, `flat` walls, and `<` / `rounded` profiles.
- **Back** (`yaw: Math.PI - 0.35, pitch: 0.38, distance: 1.85`) — rear view showcasing extruded back faces.

Canvas controls when `app.mode === 'scene3d'`:

- **Left drag:** orbit `yaw` and `pitch`.
- **Right drag / middle drag / Shift + left drag:** pan `target` along the camera's local right/up basis (prevent context menu only during an active right-drag).
- **Wheel:** adjust `cursorLight.z` while holding the projected screen position. Shift + wheel adjusts `cursorLight.i`, matching Playground intensity scaling.
- **Ctrl + wheel:** multiplicative dolly (`distance *= exp(delta * 0.14)`).
- **Short left click** (pointer travel `< 4` CSS px): intersect the camera ray with `z = cursorLight.z * depthScale`. Clamp only the placed light’s normalized X/Y to `[0, 1]` so the resulting scene is valid on reload. Ignore cancelled, panned, pinched and interrupted presses.
- **Pointer move:** normalize to the canvas content area, excluding the mobile border. Use the current viewport aspect when projecting the cursor ray onto `z = cursorLight.z * depthScale`. Shift hover changes depth and follows screen X at the previous projected Y. Ctrl hover holds position and adjusts visible size on X and intensity on Y.
- **Touch:** the 3D canvas handles one-finger orbit and two-finger pinch dolly + midpoint pan. Keep coordinates per pointer so lifting one finger resumes orbit from the remaining finger, not the midpoint.
- **Keyboard:** `R` resets camera to **Hero**; `Space` pauses/resumes layer drift while **camera orbit stays active**; `H` toggles UI.

## Shading, shadows and lighting

- **Direct PBR BRDF:** share the exact linear-space Fresnel-Schlick (`F0 = 0.04` dielectric, tinted by albedo for metals), GGX NDF, and Smith geometry term from `renderer-wgpu-surface.js`, evaluated with the true per-fragment perspective view vector `V = normalize(camPos - P)`. Keep hemisphere energy bounded (`<= 1.001`).
- **SDF solid receivers:** the mesh supplies topology and silhouette, while each solid fragment reconstructs its receiver position and normal from the periodic alpha SDF. Geometry UVs come from world position (minus any drop-shadow offset), not the inward-pulled colour UVs, so receiver and caster samples share one contour. A three-source-texel gradient feeds the rounded/chamfer normal. Each symmetric shell descends half the slab thickness; the same `edgeHeight3d` profile drives receiver placement and both sides of the shadow interval. Flat caps therefore cannot inherit interpolated flank-normal combs, and coarse tessellation cannot move the shaded receiver away from its shadow field.
- **Albedo & wall color:** sample the existing mipmapped `rgba16float` `layerArray` using the vertex's wrapped `uv`. On extruded walls and near-contour bevels, unpremultiply RGB (`rgb / max(a, 1e-3)`) and pull wall UVs `0.5` source texels inward into covered material so vertical walls carry crisp surface noise without dark alpha-fringe seams.
- **Thin layers (`thickness === 0`):** draw one instanced quad per tile repeat at `z_i` with alpha-tested/premultiplied blending (`sort back-to-front` after opaque solid pass, depth test enabled, depth write off when `opacity < 1`). Thin sheets preserve their `transmission` (behind-light Lambert diffuse) and `rim` parameters where applicable.
- **Translucent solid layers (`opacity < 1`):** solids with `opacity === 1` write depth in an opaque front-to-back-friendly pass. Layers with `opacity < 1` draw after opaque solids, sorted back-to-front by camera distance along `z`, so semi-transparent slabs composite predictably without introducing order-independent transparency complexity.
- **3D shadows (periodic SDF slab march):** reuse the existing `r16float` `sdfArray` (`6 × 1024² × 2 B`) and `shadowOcclusion` slab march along the exact 3D segment from shaded fragment `P` to each light source `S` (and finite-source disk offsets when `softness > 0`). Because every layer is a repeating periodic slab `[z_j, z_j + T_j]`, SDF ray-slab visibility handles:
  - arbitrary omnidirectional point lights positioned *between* layers,
  - arbitrarily tiled repeats with zero shadow-map frustum edges or texel shimmering,
  - both `flat` vertical walls and symmetric `chamfer` / `rounded` bevel heights (updating `edgeHeight` in the 3D shader for the symmetric `h_front` / `h_back` interval),
  - concave hole self-shadowing across narrow cutouts,
  - thin-sheet casters in mixed stacks.
  Reusing `sdfArray` avoids an omnidirectional cubemap and six shadow passes per source.
- **Light sprites:** reserve space for eight placed lights and the session cursor. Render each as a camera-facing additive HDR quad sprite tested against the `depth24plus` scene depth buffer (depth write off), so lights weaving behind extruded struts naturally hide and peek through holes. Keep the visible radius separate from falloff and cover the four nearest samples even for subpixel bulbs ([lighting.13](lighting.13-plan.md)).
- **Ambient fill:** `ambient * albedo * (1 - metallic)` plus a gentle directional vertical modulation (`0.8 + 0.2 * (-N.y)`) when `ambient > 0` so orthogonal walls remain distinguishable; `ambient === 0` remains exact zero.
- **Entering `3D` from an unlit Emission scene:** remember the previous lighting snapshot (`WeakMap` on `world`), switch to `surface` mode, and if zero lights/ambient/background/deep emitters are active, add a warm key light front-left (`z = 0`) and subtle ambient (`0.14`, `depthScale = 0.2`) so 3D geometry is immediately readable. Returning to `Playground` restores the prior Emission lighting if the user kept light presets on `scene` and `Keep on scene change` off.
- **Entering `3D` when all layers have `thickness === 0`:** show the spaced thin 3D planes immediately and display a brief status hint pointing to `Solid` or `Thickness`.

## 2D lighting feature parity in `3D`

The Playground lighting controls keep their meaning in `scene3d` instead of going inert: every existing row drives a 3D analogue through the same `world` fields, with no new controls. Parity is semantic, not pixel-exact — each feature keeps its 2D role and reading while the 3D renderer uses its own machinery. Already live in `3D` and unchanged by this stage: `Dim`, `Ambient`, `Depth scale`, `Softness` (finite-source disk taps on the march), `Cursor light`, and `Shadows: off` (gates the march through `frame.shadow.z`).

- **`Quality` (Surface sampling → Solid shading):** `lighting.quality` selects a 3/6/12-step shadow-march budget. `low` also collapses finite-source softness to one center tap; `medium` and `high` keep the five-tap disk when `softness > 0`. The step count lives in `frame.lighting.x`, with `WGPU3D_SHADOW_STEP_CAP` as the hard loop cap. The Camera panel's `Detail` remains the geometry control (mesh tessellation); `Quality` alone drives light-sampling cost, mirroring the 2D split between lighting resolution and source samples.
- **`Bounce` (Surface one-bounce → Solid fill):** `lighting.indirect` adds one virtual mirrored light per real light — the source reflected across the receiving layer's mid-plane (`S' = (S.xy, 2·z_plane − S.z)`) — evaluated with the same BRDF at `indirect · 0.5` energy and capped by the receiver's direct diffuse, the same cap rule `surface-bounce.js` uses. The fragment reads warm light returning from the slab below it, which is the one-bounce story of a stacked scene, at one extra light evaluation instead of a second GPU pass.
- **`Background light` (both modes):** `lighting.background` draws a screen-space warm radial backdrop before the mesh pass, additively over the cleared `world.bg`. Geometry and depth then cover it normally, so holes reveal the same warm `BG_RGB` glow as Playground emission's `backgroundSource` without consuming a point-light slot.
- **`Deep` (both modes):** `lighting.deep` keeps the 2D `pickCarrier` rule — the deepest visible layer gains a warm periodic radial emissive term on its draw. `frame.lighting.w` carries that layer's texture slot, while `Layer.source` carries its world anchor and radius; upper geometry occludes it through the shared depth buffer.
- **`Depth fade` (both modes):** mix toward `world.bg` by `world.fade × depth01`, where `depth01` is the normalized distance from the front of the visible stack. This is independent of the Camera panel’s horizon fog.
- **`Drop shadow` (Emission offset copy → Emission):** `world.shadow` renders each emission layer twice — first a copy of the same mesh tinted toward `world.bg` at `world.shadow` strength, offset by the 2D compose direction (7, 11) CSS px scaled into world units and pushed slightly behind in `z`, then the unmodified layer. Each visible layer owns two aligned `layerData` slots so queue writes cannot mutate an earlier encoded draw; the copy costs one extra instanced draw only while `world.shadow > 0` in emission.

## Scene persistence (`v6 → v7`) and presets

- Bump `SCENE_VERSION` from `6` to `7`; `prepareScene` accepts versions `3`, `4`, `5`, `6`, and `7`.
- Allow `mode` values `['playground', 'match', 'scene3d']`.
- Add optional `camera` object captured at the top level of the scene JSON:
  ```json
  {
    "yaw": 0.42,
    "pitch": 0.48,
    "distance": 1.85,
    "target": [0, 0, 0.3],
    "fov": 45,
    "meshQuality": "medium",
    "fog": 0.35
  }
  ```
- Validate every field strictly as finite and within the declared bounds (`sceneNumber` / `sceneChoice`); missing `camera` on `v3–v6` files defaults to `defaultCamera(world)`. Keep import preparation atomic.
- Built-in `3D` presets (`mode: 'scene3d'`, listed in a `3D` `<optgroup>` in `#preset-select`; selecting one when `!renderer.has3D` loads its layers into `playground` with the status note):
  - `3d-ceramic-lattice` — glossy rounded ceramic Voronoi & blob plates with warm front key and cool mid-stack point light.
  - `3d-chamfer-vault` — sharp `<` chamfered slate/brass square windows at `depthScale: 0.26` viewed diagonally into deep light shafts.
  - `3d-flat-canyon` — thick flat sharp-walled architectural sandstone slabs (`thickness: 0.65..0.75`) showcasing true vertical extruded walls impossible to see top-down.
  - `3d-gilded-orbit` — metallic gold/copper/jade mixed `rounded` + `chamfer` cutouts with an interactive cursor light gliding between layers.

## UI integration

- Top HUD mode selector expands from `[Playground | Match]` to `[Playground | 3D | Match]`.
- `Wireframe` is a 3D presentation rather than a fourth mode: the Quick access dock switches it on (`app.switchView('wire')`, `cameraOptions.wireOnly`), the `3D` radio stays pressed, and the pass draws only the instanced triangle edges — no solid fill, no drop shadow, no depth writes. Leaving `scene3d`, restoring a scene, or picking a plain view drops it.
- `#btn-solid`, `#preset-select`, `#light-preset-select`, `#btn-new`, `#btn-solve`, `#btn-pause`, `#btn-editor`, `#btn-scene`, `#btn-light`, `#btn-quick-access`, `#btn-save`, `#btn-open`, `#btn-hide`, and `#compass-box` all remain visible and functional in `3D`.
- `#btn-camera` (visible only in `3D`) opens `#camera-panel` (`ui/camera-controls.js`) on the right slot (mutually exclusive with Editor / Scene / Light panels, matching existing `app.controls` lifecycle):
  - View buttons: `Hero`, `Top`, `Side`, `Back`.
  - Sliders: `FOV` (`25°–90°`), `Fog` (`0–1`).
  - Segmented `Detail`: `Low | Med | High` (`128 | 256 | 512`).
  - Checkboxes: `4× MSAA`. The wireframe edges toggle lives with the Wireframe view in Quick access.
  - Concise control hint: `"Drag: orbit · Shift/right-drag: pan · Ctrl+wheel: zoom"`; `"Wheel: light depth · Shift+wheel: power · R: reset"`.
- In `ui/panel.js`, update the `Flat` edge note when `app.mode === 'scene3d'` to reflect that vertical walls are visible in 3D (`"Flat produces sharp vertical extruded walls."`), while keeping the shadow-only wording in top-down `Playground`.

## Implementation order

1. **Stage 1 — `camera3d.js` + `tests/camera3d.test.js`:** orbit camera state, view/proj/inverse matrices in right-handed `+x/+y/+z` WebGPU `[0, 1]` NDC, ray unprojection, frustum tile-range bounds, damping, presets, and validation.
2. **Stage 2 — `mesh-extrude.js` + `tests/mesh-extrude.test.js`:** box-downsampled sub-pixel periodic SDF, asymptotic-decider Marching Squares, quad-merged interiors with T-junction stitching, watertight symmetric `flat` / `chamfer` / `rounded` profiles with normalized `h ∈ [0, 1]`, crease-angle wall normals, periodic seam closure, and `MAX_LAYER_TRIS` fallback.
3. **Stage 3 — `renderer-wgpu-3d.js` + `renderer-wgpu.js` + `tests/webgpu-3d.test.js`:** depth buffer, optional 4× MSAA resolving to the shared `rgba16float` HDR target, lazy GPU mesh upload/eviction/disposal, instanced tile draws, PBR direct BRDF with perspective `V`, border-clamped wall albedo, thin-sheet 3D planes, horizon fog, and wireframe overlay.
4. **Stage 4 — 3D shadows & light sprites + `tests/cursor-browser.cjs`:** periodic `r16float` SDF slab shadow march for symmetric 3D profiles + finite-source soft shadows, depth-tested additive HDR point-light billboards, and headless SwiftShader WebGPU visual/pixel verification.
5. **Stage 5 — HUD switch, canvas controls & `ui/camera-controls.js`:** `#mode-3d` (disabled without WebGPU), graceful device-loss drop to `playground`, orbit/pan/zoom/touch/`R`/click-spawn routing, camera-while-paused, unlit-emission default lighting snapshot/restore, context-aware `Flat` edge note, and boot test coverage.
6. **Stage 6 — Scene `v6 → v7`, `3D` presets & real-adapter evidence:** schema bump with `v3–v6` migration, 4 built-in `3D` presets in `3D` optgroup, `surface-smoke.js` 3D benchmark fixture (`mesh_build_ms`, `tris`, `gpu_mesh_bytes`, `frame_ms`), and manual hardware pass.
7. **Stage 7 — mesh build cost and wheel modifiers:** omit fully empty cells from the mesh partition; use direct wrapped central differences for integer grid nodes while retaining bilinear samples for fractional points; route unmodified wheel to cursor depth/intensity and Ctrl+wheel to camera dolly, with benchmark and boot coverage.
8. **Stage 8 — post-attempt symptom fixes:** correct the `Layer.pad` / `tint` write block, camera stack-depth resync on `Depth scale` change, indexed cursor-ray hit for the light plane, and solid-surface promotion when leaving `3D`.
9. **Stage 9 — comb normals and Shadows gate:** bevel flank normals follow `dh/ds` so crest and flank agree across the band (direction pinned by test); `frame.shadow.z` reads `world.lightShadow === 'off'`; the Mode tooltip drops `Shadows` from the Emission-only list and the Shadows row notes the 3D gate.
10. **Stage 10 — 2D lighting feature parity:** implement `Quality`, `Bounce`, `Background light`, `Deep`, `Depth fade`, and `Drop shadow` per the parity section, in that order of shared infrastructure first (frame slots, then Solid pair, then Emission quartet), with per-feature unit assertions and a SwiftShader browser pass.

## Validation and acceptance

- **Camera math (`tests/camera3d.test.js`):** finite orthonormal view basis, `det(R) = +1`, exact WebGPU `z ∈ [0, 1]` mapping at `near` and `far`, center ray passes through `target`, pitch clamp prevents pole flip, frustum tile range always contains projected target and stays capped at `MAX_TILE_INSTANCES`, zero allocations inside update/matrix calls.
- **Mesh topology (`tests/mesh-extrude.test.js`):**
  - Closed manifold test on disk, hole, square-window, thin-strut (`width < edgeWidth`), and seam-crossing fixtures: every directed half-edge has an opposite twin (0 open boundary edges after welding attributes and opposite periodic tile seams, 0 non-manifold edges, 0 degenerate NaN vertices).
  - Unit normals (`| |N| - 1 | < 1e-4`), outward orientation verified by signed volume `> 0` for islands and inward-facing normals inside holes.
  - Periodic seam test: vertex coordinates and normals along `u = 0` match `u = 1` (and `v = 0` matches `v = 1`) within `1e-6`.
  - Interior merging test: solid full tile at `256²` merges flat caps to 4 triangles (and at most 256 for uniform 32-cell blocks, vs 262,144 unmerged front + back).
  - Adversarial `1px` rain tile respects `MAX_LAYER_TRIS` without throwing or stalling.
  - `thickness` and `depthScale` changes leave `layer.mesh3d` cached (no rebuild).
- **WebGPU lifecycle (`tests/webgpu-3d.test.js`):** layout byte-size assertion on 3D uniform struct, lazy upload once per mesh key, old `GPUBuffer` destroyed on rebuild/layer removal/device loss, depth/MSAA targets rebuilt cleanly on resize, CPU renderer exposes `has3D: false`.
- **Browser GPU checks (`tests/scene3d-sides-browser.cjs`, `tests/scene3d-lighting-browser.cjs` and `tests/cursor-browser.cjs` on SwiftShader WebGPU):**
  - In a narrow window, use the actual canvas size. Keep the upper-left tile under the Hero camera ray with Fog at zero; its hole must cast a visible shadow. Check the cursor near the lower border with the UI visible and hidden.
  - Orbiting from `Top` to `Side` reveals non-zero `flat` extruded vertical wall pixels lit by a lateral light.
  - `chamfer` and `rounded` bevel highlights shift as camera orbits (perspective `V` verification).
  - `Back` view renders real back faces lit by a rear light without inverted culling.
  - Depth occlusion: a front solid bar hides a deeper light billboard; an adjacent hole reveals it.
  - Slab shadows: a mid-stack solid layer shadows a deeper layer across tiled repeats, and a concave hole catches grazing self-shadow.
  - A lone convex shell has zero shadow-on/off delta; low/high mesh detail changes side shading by less than 0.1 byte-channel units on average, with no comb-like tessellation swings.
  - Device loss while in `scene3d` transitions cleanly to `playground` on CPU with `#mode-3d.disabled === true`.
- **Persistence (`tests/scene.test.js`):** `v7` round-trip preserves `mode: 'scene3d'` and all `camera` fields; `v3–v6` scenes load unchanged with default camera; malformed camera fields fail atomically; importing `scene3d` on CPU opens in `playground` safely.
- **Performance targets (hardware WebGPU adapter via `run_surface-smoke.py`):**
  - `256²` single-layer mesh build `<= 35 ms` in JS (report `128 / 256 / 512` separately).
  - 3 solid layers × 2 lights at `1920×1080` (`medium` 256² mesh, 4× MSAA): `<= 16.6 ms` (`>= 60 fps`) steady-state while orbiting and drifting.
  - Total 3D GPU mesh memory across 6 layers at `medium`: `<= 40 MiB`.
- **2D lighting feature parity (`tests/webgpu-3d-frame.test.js`, `tests/webgpu-3d.test.js`, `tests/scene3d-lighting-browser.cjs`):** `Quality` swaps the march step uniform and single-tap path without changing geometry shading; `Bounce` adds the mirrored lobe only while `indirect > 0` and stays capped by direct diffuse; `Background light` and `Deep` light the backdrop and carrier in both modes while their flags are on; `Depth fade` mixes layers toward `world.bg` by stack depth in both modes with the front layer at zero; `Drop shadow` adds exactly one offset copy draw per visible layer at `world.shadow > 0` and none at `0`; drop shadow alone leaves pixels unchanged outside emission.
- **Manual pass:** orbit and pan; verify default wheel adjusts cursor-light depth, Shift+wheel adjusts its power, and Ctrl+wheel zooms; test touch gestures across `flat`, `chamfer`, and `rounded` presets; pause drift and orbit smoothly; paint live brush holes in Editor and confirm walls extrude around the painted stroke; adjust `Thickness`, `Edge`, `Bevel`, and `Depth scale` live; check horizon fog at near-horizontal grazing angles; in `3D` toggle `Quality`, `Bounce`, `Background light`, `Deep`, `Depth fade`, and `Drop shadow` and confirm each responds in Solid as well as Emission (drop shadow stays emission-only), and that `Shadows: off` visibly removes slab shadows in Solid; save/reopen a `v7` PNG in both WebGPU and `?renderer=cpu`; test DPR 1 and 2 and extended HDR canvas output where available.

## Out of scope

CPU software 3D rendering or WebGL fallback; third-party 3D libraries; external mesh export (glTF/OBJ/STL); physically based volumetric refraction or screen-space reflections; global illumination beyond existing ambient/direct light; rigid-body collision physics; order-independent transparency for overlapping translucent solids; animated non-planar vertex deformation.
