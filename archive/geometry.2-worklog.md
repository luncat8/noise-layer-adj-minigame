## Stage 1: standalone perspective camera
plan id: geometry.2
review: geometry.1 curved-normal comb reduced with matching CPU/WGSL stencils; evidence in `archive/geometry.1-worklog.md`.
changed: `camera3d.js` — feature: bounded orbit state, Hero/Top/Side/Back presets, shortest-path exponential damping, WebGPU matrices/inverses, screen rays, plane hits, clipped frustum/slab tile bounds, strict capture validation.
changed: `tests/camera3d.test.js` — coverage: right-handed orthonormal basis, near/far NDC, inverse round-trip, rear/center rays, screen axes, clamps, grazing bounds, empty slabs and buffer reuse.
validation: syntax checks pass; targeted camera tests 5/5 pass; final handoff suite 180/180 pass.
decisions: camera matrix/ray/frustum updates mutate preallocated buffers; capture/validation may allocate. Frustum/slab intersections include all 12 frustum edges, not only screen-corner ray hits.
next: Stage 2 standalone periodic mesh extraction, then Stage 3 GPU integration (no new page scripts until the renderer consumes them).
