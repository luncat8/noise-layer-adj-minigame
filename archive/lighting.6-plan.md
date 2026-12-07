# lighting.6 — Backlit rim

## Goal and boundary

Surface mode already treats a layer with a nonzero thin-sheet transmission as two-sided: a
source behind it delivers flat backlight to its front. That flat term has no shape, so a
strong source behind the stack reads as an evenly bright sheet instead of a lit silhouette.

This plan adds a **rim**: the same transmitted energy concentrates where coverage thins out,
so every coverage edge of a backlit layer catches a bright fringe. It is a shape term on
thin-sheet transmission, not a new light, not a post-process bloom and not an additive glow
over the composition. Emission mode, the projected-emission shadow correction and Match
rendering are unchanged; a layer with `rim = 0` reproduces the flat model exactly.

A shadow-filling bounce — indirect light that can reach receivers the direct pass leaves
dark — is a separate, deferred subject; see `arch.1-deferred-plan.md`.

## Model

At a covered receiver sample P on plane with material `transmission` tr and `rim` r, a
source behind the sheet (`dz = source.z - P.z > 0`) contributes the existing back term
multiplied by one shape factor:

- coverage probe: five wrapped alpha taps — the centre and four axis neighbours at
  `SURFACE_RIM_REACH` (0.006 of the shorter viewport side) along the tile axes. The probe
  reach is screen-space, so the rim keeps a constant width when a layer's tile scale or the
  viewport changes. `softness`, source radius and quality do not change it.
- `edge = clamp(1 - mean(five alpha taps), 0, 1)`: 0 inside opaque coverage, rising to 1
  where the probe reaches transparent texels. Semi-transparent fringe texels land in
  between by construction.
- `shape = 1 + SURFACE_RIM_BOOST * r * edge`, with `SURFACE_RIM_BOOST = 2` and `r`, `edge`
  both clamped to `[0, 1]`. The shape multiplies the flat backlight only; front-side
  diffuse, specular, emissive, ambient and the bounce gather are untouched.

The transmitted radiance is therefore

`back = albedo / pi * max(-dot(N, L), 0) * incident * tr * shape`

with `N = (0, 0, -1)`, so a fully boosted edge transmits at most `3 / pi < 1` of the
incident radiance for albedo <= 1. Total backlight stays below the energy that reaches the
sheet, and the rim is a redistribution toward edges rather than added energy. The interior of
full coverage keeps exactly the flat term; `rim = 0`, `edge = 0` or `transmission = 0`
collapses the model to the previous output.

The probe reads the receiver's own alpha, so texture edits, origin, scale, wrapping, motion
and reordering drive the rim without extra passes or per-frame allocations; layer opacity
still scales coverage once at composition. An optional two-sided `transmission` remains the only gate: a one-sided sheet is
still never lit from behind, whatever the rim value.

## Implementation

- `surface-lighting.js` owns the model: `SURFACE_RIM_REACH`, `SURFACE_RIM_BOOST`,
  `rimShape(rim, edge)`, the wrapped `rimEdge` probe, optional `edge`/`rim` arguments on
  `surfaceRadiance` and `surfaceDiffuse` (defaults preserve the flat model for every
  existing caller), the receiver plane `rim`/`edge` fields and the per-sample probe in
  `shadeSurfaceReceiver`. The bounce direct-diffuse buffers use the same shaped back term.
- `renderer-wgpu-surface.js` mirrors it in shared WGSL: the plane struct gains an `srf`
  vec4 (`srf.x = rim`), `rimShape` performs the same five taps at
  `RIM_REACH * view.minDim * dpr`, and `diffuseBRDF`, `brdf`, `shade`, `lights` and both
  compose/bounce fragment entries pass the per-receiver shape. CPU and GPU read the same
  constant and the same probe reach; the GPU samples the mipmapped layer array at the
  layer's normal level of detail, so the rim is compared by eye in the manual pass rather
  than by a numeric parity fixture.
- The plane uniform grows from 16 to 20 floats; the 20-float header and the deep-first
  source block are unchanged.
- `ui/panel.js` adds the material slider `Rim` (`0..1`) with the flat model at 0. The
  Editor material group continues to own it next to `Backlight`.
- `scene.js` bumps the schema to v5 and accepts v3 and v4: `material.rim` defaults to 0 and
  is bounded to `[0, 1]` before atomic scene replacement. Image import, presets and the
  cursor light are unchanged.

## Validation

- Unit: `rimShape` neutrality at rim 0 or edge 0, the 3x bound, clamping, the `3 / pi`
  energy ceiling, no change to front-side radiance and no change to either bounce term at
  rim 0; scene capture/prepare round-trips v5, v4 material objects without `rim` load as 0
  and out-of-range rim is rejected.
- CPU reference fixture: a striped backlit sheet keeps the flat value inside coverage,
  gains a bounded rim at a coverage edge and ignores the rim for a source in front.
- Shader contract: the WGSL parser accepts all four Surface/bounce programs; the uniform
  size follows the 20-float plane stride.
- Manual: in Surface mode, set `Backlight > 0` on a layer, place a source behind the stack
  (or enable `Background light`), raise `Rim` and confirm edges light first while flat
  interiors stay put; sweep `Depth scale`, layer scale, opacity and texture holes; compare
  CPU and WebGPU renderers; save and reopen a v5 scene and confirm the rim survives; open a
  v4 scene and confirm default rim 0.
