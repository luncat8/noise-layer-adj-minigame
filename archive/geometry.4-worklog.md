# geometry.4 worklog

- plan: `geometry.4-plan.md` — symmetric 40% face bevels, 20% wall and live topology-preserving refits.
- changed: `surface-geometry.js`, `surface-lighting.js` — RGBA normals with narrow-feature cap, contour-anchored distance, shared profile/height and both-face shadow rejection.
- changed: `mesh-extrude.js` — minimum 24-pixel topology, wall vertices, cached UVs/records, revisioned refit, integer lattice samples and lazy sliding normal fallback.
- changed: `renderer-wgpu.js`, `renderer-wgpu-surface.js`, `renderer-wgpu-bounce.js`, `renderer-wgpu-3d.js`, `renderer-wgpu-3d-frame.js` — RGBA field upload and shared CPU/GPU profiles; refit uploads only vertex data.
- changed: `tests/mesh-extrude.test.js`, `tests/surface-geometry.test.js`, `tests/surface-solid.test.js`, `tests/webgpu.test.js`, `tests/webgpu-3d.test.js`, `tests/surface-browser.cjs` — topology, stripe/disk cap, field lifecycle, refit and browser fixture coverage.
- changed: `experiments/mesh-extrude-bench.cjs` — extraction plus 100-refit timings at 128/256/512.
- validation: non-boot Node suite `200/200`; boot suite `15/15`; WGSL validator and `git diff --check` pass; Chromium Surface parity, 3D side/shadow and lighting-control scripts pass with zero GPU/page errors.
- evidence: latest disk build 128/256/512 = `12.534/33.702/101.422 ms`; 100-refit mean `0.463/0.616/1.534 ms`; 5-texel stripe cap `2.5`; 3D stability mean `0.0817`, max `7`; shadow brightened `0`, convex delta `0`.
- decisions: exact EDT stays topology/shadow metric; B smooths only inside the contour and A caps narrow features; 40% face bevels leave a visible wall instead of a knife edge; a fixed 24-pixel topology supports slider refits without rebuilding meshes.
- pitfalls: RGBA field invalidation must accompany SDF invalidation on pixel edits; a source-size field cache must not be reused for another shape.
- next: hardware DPR 1/2 manual pass on narrow painted strokes and grazing lights; compare 3D and Surface bevels visually.
