# lighting.11 — Border-distance rim probe

## Goal and boundary

Surface rim lighting must read as light caught on the wall of an alpha hole: a bright first covered
pixel, a falloff inward that follows the rim width setting, and a brightness that follows the
material colour rather than the sheet's transmission. The previous model summed eight radial
crossings into a direction and took the nearest crossing as the border distance. That direction is
wrong on any contour whose wall is not aligned with a sampled axis (mean 23 degrees, up to 70 on a
circular wall), so the facing lobe lights the wrong side of a hole. Marching each ray to the full
band also costs about half again as many taps as needed.

This plan replaces both estimates. A one-CSS-pixel alpha gradient supplies the contour normal and,
at narrow widths, the band fill itself; eight rays walked outward in lockstep shells supply the
border distance for wider rims. The rim stays source-gated, material-side, bounded, independent of
flat transmission, and byte-identical when `rim` is zero. No schema, uniform layout, pipeline or
scene change is involved.

## Model

At a covered receiver sample P the layer alpha is read bilinearly at P and at four taps one CSS
pixel away on each cardinal axis:

- `edgeX = alpha(u - px) - alpha(u + px)`, `edgeY = alpha(v - px) - alpha(v + px)`. This is the
  outward contour normal (the direction that leaves the material), and `|edge|` is the alpha the
  texel loses across that pixel. A hard border steps by nearly one, a soft border by less.
- `edge` for `width <= 2` CSS px is `clamp(|edge|, 0, 1)` with a 0.04 dead band. A flat rim
  therefore stays a continuous one-pixel contour on both hard and soft alpha borders; thresholding
  a blurred alpha instead broke the contour into dashes at a 3px feather.
- `edge` for wider rims comes from the border distance. The band is `max(width, 6)` CSS pixels, so a
  short rim keeps a quarter of its falloff instead of jumping from the flat ring to a distance ramp.
  The eight unit rays are walked in lockstep shells at `band * s / 6`, `s = 1..6`: all rays sample
  the current shell, then the shell advances. A ray crosses where alpha falls below half the centre
  alpha; the crossing is interpolated between the two straddling radii. Because the shells advance
  together, the first crossing found is already the nearest border, so the walk stops there, and a
  ray that never crosses contributes nothing.
  - A shell that opens below the threshold cannot straddle it; the crossing is then taken at the
    previous radius rather than extrapolated backwards.
  - `nearest > width` -> `edge = 0`, which ends the band exactly at the setting.
  - `u = 1 - nearest / (band * 1.5)` keeps a quarter of the falloff at the shortest wide width.
  - `body = u^power` with `power` moving from 2 at width 2 to 3 at width 8 and beyond, so a broad rim
    reads as a bloom rather than a thin ring.
  - `core = 0.55 * exp(-nearest / 1.2)`: the first covered pixels stay the brightest part of the
    band. `edge = max(body, core)`.
  - When the one-pixel gradient is flat (deep inside a band wider than a texel), the ray that found
    the border supplies `edgeX/edgeY` so the facing lobe still has a direction.

The receiver divides the mask by `clamp(alpha, 0.5, 1)`: rim light is a property of the texel's
material edge, so a half-covered anti-aliased texel is not half as bright, while layer opacity still
fades the rim with the layer.

`rimShape = SURFACE_RIM_BOOST * clamp(rim) * clamp(edge) * facing` with `SURFACE_RIM_BOOST = 4.5`,
`facing = 0.06 + 0.94 * clamp(dot(unit(edgeXY), unit(L)) / 0.5, 0, 1)`. The facing floor keeps a
dim silhouette on the wall turned away from the source while the wall across the hole is ~10x
brighter. Radiance stays `(albedo * transmission * -NdotL + rimTint(albedo) * shape) * incident / pi`
with `rimTint(a) = clamp01(a + (1 - a) * 0.12)`: the rim lifts toward white by a small amount so a
dark sheet still reads as glass, and a saturated sheet keeps its hue (measured 19.8 / 2.5 / 2.2 for
albedo `#ff2814`).

## Implementation

- `surface-lighting.js` owns `rimEdge` (gradient, dispatch), `rimFlat` (one-pixel band fill),
  `rimFade` (lockstep shell walk, body and core), `surfaceAlphaLinear` (wrapped bilinear alpha for
  sub-pixel readings) and the `SURFACE_RIM_*` constants including `SURFACE_RIM_STEPS`.
  `shadeSurfaceReceiver` divides by the soft-coverage floor and clears the plane's edge fields for
  uncovered samples.
- `renderer-wgpu-surface.js` mirrors the same three branches in `rimProbe(pl, xy, alpha)`, reusing
  the shared `RIM_*` constants scaled by the packed device pixel size. The shared WGSL feeds both
  the direct compose and the bounce gather, so the GPU needs no extra pass.
- `renderer-wgpu-bounce.js` passes the premultiplied texel alpha into `rimProbe`; rim is excluded
  from the gather side exactly as before.
- `tests/surface-lighting.test.js` owns the mask contract (eight unit rays, step count, facing
  floor, tint independence of transmission). `tests/surface-frame.test.js` owns the frame fixtures
  (flat band across widths 1 and 2, monotone falloff to the setting, rim-zero identity).
  `tests/webgpu.test.js` owns the WGSL contract.
- `experiments/rim-sweep.cjs` measures mask coverage, facing response and CPU frame cost on a known
  circular hole and on both rim presets; `experiments/rim-render.cjs` writes PNG evidence from the
  CPU reference without a browser.

## Validation

- Unit: ray count and unit length, step count, flat band equals the one-pixel alpha drop, dead band
  at 0.04, zero rim/zero edge/zero width produce 0, and the `BOOST` bound on the shape.
- CPU frame: coverage is 0 on hole interiors and outside the band, 1 at the first covered pixel for
  widths 1 and 2, monotone decreasing to 0 at the set width, and `rim = 0` reproduces the flat
  thin-sheet radiance exactly.
- Facing: on the circular-hole fixture a light at 0/90/180/270 degrees lights the wall across the
  hole 8-13x brighter than the wall under it at widths 1-4, and the two exchange when the light
  moves.
- Accuracy and cost: `experiments/rim-sweep.cjs` reports `cpu_frame_ms` and mask coverage per width.
  At 200x140 with step 2 on both rim presets, width 4 costs 1.6-1.9x and width 8 costs 1.8-2.2x the
  rim-off frame.
- WebGPU contract: the shader exposes the same constants and branch structure; rim stays out of the
  bounce gather.
- Manual: both rim presets at widths 1, 4, 8 and 16 - the contour is continuous on soft alpha
  holes, follows the cursor when the source moves, and does not fill the interiors.
