# lighting.9 — Material-side backlit rim

## Goal and boundary

Surface mode derives material contours from alpha because its layers have no geometric normals.
The rim must read as a narrow, source-facing edge highlight rather than as a broad increase in
thin-sheet translucence. Keep ordinary transmission as its own flat backlight term; add a
separate, bounded edge-scattering term only on the covered/material side of an alpha boundary.
The rim is controlled by the existing material `rim` value, remains lit only by real sources
behind the receiver, and adds no post-process, emissive source or scene-schema field.

`rim = 0` must preserve the current lighting exactly. Front-side lighting, Match rendering,
projection, layer composition and the persisted `rim` range stay unchanged. Emission and
ambient remain independent of rim. The term can operate without material transmission so an
opaque cutout can still catch a backlit contour.

## Model

At covered receiver P, sample the source layer alpha at P and at eight wrapped offsets on a
screen-space ring of radius `SURFACE_RIM_REACH * minDim`. Let `a` be centre coverage and `b`
the mean of the eight ring samples:

- `edge = clamp(a - b, 0, 1)`: the positive blurred-alpha difference puts the mask on the
  solid/material side. Transparent hole interiors and the hole side of the boundary remain
  dark. Unlike `1 - b`, it is zero in uniformly transparent regions and on uniformly opaque
  interiors, and it retains anti-aliased fractional coverage.
- The four cardinal ring samples provide a coverage gradient into the material. The outward
  contour direction is the negative gradient. For a source behind the sheet, bias the term
  toward contours facing its lateral direction, retaining a bounded 65% far-side contribution.
  A zero gradient or directly axial source has neutral facing.
- `rimShape = 1 + 2 * rim * edge * facing`. Add only its excess above one to the existing
  transmission coefficient:

  `back = albedo / pi * max(-dot(N, L), 0) * incident * (transmission + rimShape - 1)`

  Here `N = (0, 0, -1)`. At full alpha-edge/rim/facing the total coefficient is at most
  `transmission + 2 <= 3`; for albedo and transmission in `[0,1]`, the per-channel result is
  at most `3 / pi < 1` of incident radiance. With rim zero this reduces exactly to the old
  flat transmission formula. The edge term is independent of transmission, so rim can be
  tuned without turning the entire layer translucent.

The eight ring taps plus one centre tap use the same wrap, tile coordinates and screen-space
reach in CPU reference, WebGPU direct shading and the direct-diffuse bounce source. CPU uses
nearest source texels as its reference sampling policy; GPU uses the existing mipmapped layer
sampler. The reach is a deliberate screen-space width, so the contour remains legible as the
layer scale and viewport change.

## Implementation

- `surface-lighting.js` owns the material-side edge mask and shared bounded directional shape;
  retain preallocated receiver scratch and default arguments so non-rim callers remain stable.
- `renderer-wgpu-surface.js` mirrors the centre-plus-ring edge mask and directional term in
  shared WGSL. The same shared lighting feeds direct compose and bounce, so no separate GPU
  algorithm or uniform is needed.
- `renderer-wgpu-bounce.js` continues to gather direct diffuse from the same shared model;
  the rim contribution is included only when the source is behind that receiver.
- `ui/panel.js` describes the feature as a backlit material-edge highlight that does not require
  transmission; leave slider placement and saved material shape intact.
- Existing `rim` presets remain valid. Their contours should be visibly distinct from flat
  transmission; no extra texture asset or schema migration is needed.

## Validation

- Unit: zero rim, zero edge, front-side response, neutral/axial/symmetric direction, full and
  residual facing, clamping and the `3 / pi` bound. Explicitly verify rim creates a backlit
  edge contribution when transmission is zero and does not change opaque interiors.
- CPU frame: compare opaque interior, transparent hole, solid-side edge and far-side edge;
  confirm rim-off output equals the previous flat-transmission reference and edge contribution
  stays bounded.
- Bounce: direct-diffuse source shading uses the same material-side edge mask and remains zero
  for a front-side source.
- WebGPU contract/browser: WGSL parses; CPU and WebGPU show matching contour location and
  bounded intensity, without page or shader errors.
- Manual: Surface mode with a dark background, one source behind a high-contrast alpha-hole
  layer, transmission 0 and rim 1. Confirm only the narrow material-side contour catches light,
  the hole stays transparent, the opaque interior stays dark, and moving the source moves the
  bright side while leaving a subdued far rim. Then raise transmission to confirm its flat
  interior glow remains independently controllable; test both built-in rim presets and rim 0.
