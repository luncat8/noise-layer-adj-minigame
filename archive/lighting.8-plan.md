# lighting.8 — Directional rim and rim demo scenes

## Goal and boundary

[Lighting.6](lighting.6-plan.md) adds a bounded coverage-edge shape to thin-sheet backlight.
This plan refines that shape so it reads cleanly at picture scale and responds to where the
backlight sits. It also adds two built-in scenes that isolate the effect: one lit only by the
background emitter, and one lit only by the cursor beneath the stack.

The rim remains a material shape on existing transmitted light. It adds no light, emissive
term, post-process, ambient lift or scene-schema field. Front-side shading, emission mode,
Match rendering and `rim = 0` output are unchanged.

## Rim model

At a covered receiver sample, eight wrapped alpha taps form a ring at
`SURFACE_RIM_REACH * minDim` around the sample. The ring uses the same screen-space reach as
lighting.6 and the same tile axes, origin, scale and wrapping as the receiver.

- `edge = clamp(1 - mean(eight ring alphas), 0, 1)`.
- Cardinal ring differences give `gradient = (right - left, down - up)`, pointing toward
  increasing coverage, into the sheet.
- For a source behind the sheet, let `Lxy` be the normalized lateral direction from receiver
  to source. The contour's outward normal is `-gradient`. With
  `D = SURFACE_RIM_DIRECTIONAL = 0.7`:

`facing = 1 - D * (1 - dot(normalize(-gradient), Lxy)) / 2`

When the gradient or lateral direction is zero, `facing = 1`. The facing term stays in
`[0.65, 1]`, so the far side keeps a visible residual rim instead of switching off.

- `shape = 1 + SURFACE_RIM_BOOST * rim * edge * facing`, with boost `2`.

The maximum remains `3`, so fully boosted transmission remains at most `3 / pi < 1` of incident
radiance for albedo at most 1. The centre tap is deliberately excluded: it dilutes narrow
edges and is not needed because transparent receivers are never shaded. Eight ring taps remove
the cross probe's directional speckle and cost three more reads than the previous five-tap probe.

The CPU reference and WGSL share the eight offsets, reach, boost and directional strength. The
CPU stores the per-sample gradient on its receiver plane; WGSL carries `(edge, gradient.xy, rim)`
in a `vec4` through the existing light loop. The bounce direct-diffuse pass uses the same probe
and shape.

## Built-in scenes

Both scenes use three slowly drifting, large-contour sheets. Fine cellular or pixel-hole fields
are avoided because every texel becomes an edge and the rim loses its silhouette.

### Rim · amber glass

- Surface mode, ambient `0`, background light on, deepest-layer light off, no static lights and
  cursor light off.
- Top: dark rose `veins`, scale `0.9`, transmission `0.72`, rim `1`.
- Middle: copper `blobs`, scale `1.2`, transmission `0.56`, rim `0.92`.
- Bottom: teal `bands`, scale `1.55`, transmission `0.48`, rim `0.82`.
- Depth scale `0.22` and softness `0.25` keep the warm centre broad while the three hole fields
  reveal separate coloured contours.

### Rim · cursor veil

- Surface mode, ambient `0`, background light off, deepest-layer light off, no static lights.
- Cursor light on at `z = 3` (beneath all three sheets), intensity `1.1`, radius `0.22`, cool
  cyan colour. Wheel depth/intensity controls remain the normal cursor tools.
- Top: violet `veins`, scale `0.95`, transmission `0.78`, rim `1`.
- Middle: amber `bands`, scale `1.3`, transmission `0.6`, rim `0.9`.
- Bottom: teal `blobs`, scale `1.7`, transmission `0.52`, rim `0.8`.
- Depth scale `0.22` and softness `0.18` make the moving source reveal the facing sides of each
  contour without flattening the scene under ambient fill.

Preset cursor defaults apply when the built-in scene loads. The cursor remains a session tool;
it is not added to persisted scene data. Light-preset overrides still win while selected, and
returning to `scene` restores the newly loaded preset's cursor state.

## Implementation

- `surface-lighting.js` owns the radial offsets, directional constant, gradient probe and
  extended `rimShape`; receiver planes carry per-sample `edgeX`/`edgeY` scratch.
- `renderer-wgpu-surface.js` mirrors the probe and shape in WGSL and threads the probe through
  direct compose. `renderer-wgpu-bounce.js` uses it for direct-diffuse bounce sources.
- `presets.js` owns the two recipes, their layer/material construction and cursor defaults.
- `light-presets.js` records cursor state when a new world replaces the previous preset world,
  so override restoration follows the new scene.
- `ui/panel.js` describes the source-facing rim in the existing material tooltip.

## Validation and manual pass

- Unit: eight ring offsets, directional full/residual rim, neutral symmetric and axial cases,
  clamping, the `3x` shape bound and the `3 / pi` transmission ceiling.
- CPU fixture: a striped backlit sheet keeps its interior flat, follows the radial probe and
  source direction at the edge, stays bounded, ignores rim for a front source and reproduces
  the old output at rim 0.
- Shader contract: all Surface and bounce programs parse with the radial probe and directional
  shape; the plane uniform stride is unchanged.
- Preset/boot: both scenes are deterministic, contain three transmissive rim materials, have no
  static lights or ambient, enable exactly their intended source, survive material round-trip,
  and restore cursor state after a light-preset override.
- Browser: load both presets on CPU and WebGPU, confirm no page/shader errors, move the cursor
  across the cursor scene and confirm facing contours brighten while the far side remains lit.
  Confirm the amber scene stays dark outside the background pool and both scenes reveal all
  three layers through their holes.
