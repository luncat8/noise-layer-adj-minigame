# lighting.11 — Border-distance rim probe

## Goal and boundary

Surface rim lighting reads as light caught on the wall of an alpha hole: the first covered pixel
is the brightest part of the band, intensity falls off with distance from the border for wide
settings and stays constant-bright for narrow settings, and the lobe follows the angle to the
light source. The previous probe tested a blurred ring at the set width (binary at narrow widths,
so the first pixel of a soft feathered border got no rim at all) and estimated wide-rim distance
from four coarse radial steps, while the facing term spanned only a 3.3x range. Both are replaced
by one border-distance profile fed by a single-ray march along the estimated contour normal. The
rim stays source-gated, material-side and independent of flat transmission, and is byte-identical
when `rim` is zero. No schema, uniform layout, pipeline or scene change is involved.

## Model

At a covered receiver sample P with straight alpha `a0`, the border is the alpha 0.5 contour and
`D` is the distance in CSS pixels from P to the nearest crossing of that contour.

- `edge = rimProfile(D, width)`, shared by CPU and WGSL:
  - constant-bright plateau: the profile is flat for `D <= 2` CSS px, so a width at or below the
    plateau keeps a constant full-strength band (texture and incident light still vary per texel);
  - first-pixel core: the plateau carries `1 + 0.55 * exp(-D / 0.9px)`, so the first covered pixel
    (D about 0.5) sits near 1.3x the plateau and stays the brightest part of any band;
  - wider falloff: beyond the plateau, `body = ((width - D) / (width - 2))^1.5`, reaching 0 at the
    set width with a half-pixel smoothstep tail for antialiasing.
- `rimShape = SURFACE_RIM_BOOST * clamp(rim) * clamp(edge, 0, 2) * facing` with
  `SURFACE_RIM_BOOST = 4.5`, an additive term independent of transmission and of the sheet cosine:
  backlit radiance is `(albedo * transmission * -NdotL + rimTint(albedo) * rimShape) * incident / pi`
  with `rimTint(a) = clamp01(a + (1 - a) * 0.12)`, lifting dark sheets toward white so the edge
  still reads as glass while saturated sheets keep their hue. Linear radiance stays in `rgba16float`
  on WebGPU, so the hot first pixel reaches extended-range presentation; the CPU reference applies
  its existing SDR shoulder only when encoding bytes.
- `facing` follows the contour normal against the lateral light direction:
  `facing = 0.06 + 0.94 * clamp(dot(unitOutwardNormal, unitLateralL) / 0.5, 0, 1)`. The wall across
  the hole from the source keeps the full rim, the wall under the source keeps a 0.06 silhouette,
  and the lobe is full within 60 degrees of the normal. With no measurable normal or no lateral
  light direction (source on axis behind the sample), facing is 1.

## Probe

The probe runs once per covered receiver sample (the centre alpha is the texel already sampled
for albedo, passed in by the caller) and only for planes with `rim > 0` and `width > 0`:

1. Band trigger. WebGPU samples alpha once at a coarse mip whose texel is about `2 * width` device
   pixels; a deficit against the centre alpha means a border lies within the band. The CPU samples
   nearest alpha at cardinal radii `width/4`, `width/2` and `width`, stopping at the first radius
   that crosses the contour. Interiors far from any border cost the trigger taps only.
2. Direction. Deficits at the trigger taps weight a cardinal direction estimate of the outward
   contour normal. A hole narrower than the band still triggers and directs correctly because the
   coarse footprint (GPU) and the quarter-width ring (CPU) both sample inside it.
3. March. From P along the estimated normal, sample alpha at steps of
   `clamp(width / 8, 0.25, 1.5)` CSS px until alpha falls below 0.5; interpolate the crossing
   between the straddling samples for `D`. No crossing within the width means the trigger was a
   false positive and the edge is 0.
4. Normal refinement. When `D <= 2.5` px (or the width is narrow), a one-CSS-pixel bilinear alpha
   gradient at P replaces the estimate with the true contour normal; deeper in a wide band the
   gradient is flat and the march direction stands. The receiver stores the unit outward normal
   in the plane's `edgeX`/`edgeY` fields and clears them on uncovered samples.

Tap budget per covered sample: 1 coarse tap for interiors on GPU (12 nearest taps on CPU), and
only band samples pay the march (at most 17 taps at width 24, exiting at the crossing) plus the
optional gradient. No per-layer storage, no extra pass and no extra texture are introduced.

## Implementation

- `surface-lighting.js` owns `rimProfile`, `rimTint`, the additive `rimShape`, bilinear
  `surfaceAlphaLinear` for the CPU gradient, the texel-space trigger/march in `rimEdge`, and the
  `SURFACE_RIM_*` constants. `shadeSurfaceReceiver` passes the centre alpha in and clears stale
  edge fields on uncovered samples. The eight-ray ring offsets, the constant-width threshold and
  the 0.7 directional factor are removed.
- `renderer-wgpu-surface.js` mirrors the same profile, trigger, march and facing in shared WGSL
  (`rimProbe(pl, xy, alpha)`, `rimProfile`, `rimTint`), reusing the packed width/DPR header floats
  and the plane LOD. `renderer-wgpu-bounce.js` passes its premultiplied texel alpha into the probe.
- `experiments/rim-sweep.cjs` measures mask coverage, border falloff, facing response and CPU
  frame cost on a circular-hole fixture and on both rim presets.

## Validation

- Unit: profile is constant-bright at narrow widths, the first pixel exceeds the plateau at every
  width, falloff is monotone to 0 at the set width, zero width/rim/edge produce 0, facing spans
  the full-to-floor range, and rim radiance is independent of transmission.
- CPU frame: first covered pixel bright at widths 1 and 2, monotone falloff through wider bands,
  a narrow stripe inside a wide setting still rims, hole interiors and transparent sides stay
  unlit, and `rim = 0` reproduces the flat thin-sheet radiance exactly.
- Facing: on a stripe fixture a backlight behind the edge's outward side lights it several times
  brighter than the same backlight from the opposite side at equal distance.
- Accuracy and cost: `experiments/rim-sweep.cjs` reports `cpu_frame_ms` per width; the probe must
  stay well under the previous ring probe's cost at equal width (baseline: hole fixture width 4
  at 62 ms against 4.4 ms rim-off, presets at about 4x rim-off).
- WebGPU contract: shared WGSL exposes the same profile/trigger/march structure and constants,
  the probe takes the premultiplied centre alpha, and rim stays out of the bounce gather.
- Manual: both rim presets at widths 1, 4, 8 and 24 — the contour is continuous on soft alpha
  holes, the first pixel is visibly hotter than the band interior, the lobe follows the cursor
  around a hole, and interiors stay dark. Check DPR 1 and 2 and an extended-range display.
