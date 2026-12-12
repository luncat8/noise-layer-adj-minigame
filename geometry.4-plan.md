# geometry.4 — Symmetric bevels with a live refit

## Profile contract

- A solid has front/back caps and a `20%` central wall; each matching bevel consumes `40%` of thickness. The front bevel ends at `0.4T` and the back begins at `0.6T`. Flat edges or zero bevel width use a full vertical wall.
- Chamfer is linear: `q(u) = 0.4T(1-u)`. Rounded is an elliptic quarter-round: `q(u) = 0.4T(1-sqrt(1-(1-u)^2))`. The contour and flat-face normals are continuous; `u=0` is the contour and `u=1` is the flat face. Holes use the same profile with inward-facing lateral normals.
- The metric alpha-0.5 EDT remains authoritative for topology, silhouette and shadows. The separate shading field stores smooth outward RG, a wrapped box-blurred metric distance in B and a local narrow-feature radius in A (`64` means no cap).
- The B profile is anchored to the raw contour and only corrects distance after it is at least a texel inside material. The A cap prevents opposing bevels from crossing a narrow strut or hole lip; a five-source-texel stripe has a `2.5`-texel cap. A broad disk retains the requested bevel width.
- CPU Surface, WebGPU Surface/bounce and WebGPU 3D share the profile, field and height convention. 3D still rasterizes real mesh positions; flat caps retain constant normals and fragment shading cannot move them.

## Topology and speed

- The mesh retains fixed topology for bevel widths through `24` CSS pixels: a minimum 24-pixel topology band is reserved independently of the active width. Changing edge profile or bevel width refits vertex heights/normals in place, keeping indices, UVs and GPU buffers; only vertex data uploads again.
- The normal/metric field is cached per pixel write. The extraction lattice fast-path samples integer source-to-mesh ratios directly; wrapped smoothing is sliding and only built if an in-band normal needs fallback. Pixel, normal-field, scale or mesh-quality changes still invalidate topology as appropriate.
- Thickness is a uniform scale on normalized mesh height and never rebuilds topology. A 3D `flat` edge stays a true vertical wall; a zero-width bevel is flat. No shadow maps, BVH or separate SDF rendering representation are introduced.

## Validation

- Node: watertight shells and wall endpoints; periodic seams; contour alignment; narrow-feature cap; exact lattice samples at odd/even/fractional ratios; in-place refit and revision-aware GPU vertex upload.
- WGSL: all modules validate; real Chromium/SwiftShader: Surface CPU/GPU parity, 3D detail stability, side lighting, convex/concave self-shadow and lighting controls.
- `node experiments/mesh-extrude-bench.cjs` reports extraction and 100-refit timing at 128/256/512. Manual: inspect painted strokes and narrow holes at Hero/Side/Back, DPR 1/2 and grazing light on a hardware adapter.
