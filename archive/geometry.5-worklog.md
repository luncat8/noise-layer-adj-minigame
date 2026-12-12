# geometry.5 worklog

- plan: `geometry.5-plan.md` — Quick access rename, Wireframe view and packed 3D instances.
- changed: `ui/light-dock.js` → `ui/quick-access.js` (move+rename), `index.html`, `main.js`, `app.js`, `ui/panel.js`, `ui/scene-controls.js`, `style.css` — Quick access naming for the button, dock, ids, state and helpers.
- changed: `app.js` — `VIEW_SWITCH.wire`, `cameraOptions.wireOnly`, `viewKey` mapping and the three boundaries that clear the flag.
- changed: `renderer-wgpu-3d.js`, `renderer-wgpu.js` — edges-only pass: skip fill, drop shadow and depth writes; forward `wireOnly`.
- changed: `camera3d.js` — cached frustum corners per camera epoch, shared by every slab.
- changed: `renderer-wgpu-3d-frame.js` — instances packed back to back across layers with `state.instances`.
- changed: `renderer-wgpu-3d.js` — edge index buffers built on first edge pass instead of with the mesh.
- changed: `ui/quick-access.js`, `ui/camera-controls.js`, `ui/parameter-copy.js` — Wireframe view control in the dock, checkbox removed from the Camera panel, `wireOnly` in the parameter snapshot.
- changed: `tests/camera3d.test.js`, `tests/webgpu-3d-frame.test.js`, `tests/webgpu-3d.test.js`, `tests/boot.test.js` — coverage for the cache, packed instances, the edges-only pass and the dock toggle.
- validation: `node --check` on every touched script; targeted Node suites (camera3d, webgpu-3d-frame, webgpu-3d, wgsl, parameter-copy, scene, scene-file, webgpu) pass; boot suite `17/17`.
- decisions: Wireframe is a 3D presentation, not a fourth radio, so the 3D radio stays pressed and every exit clears the flag; the Camera panel keeps camera controls only. Instancing stays one instanced draw per layer — packing and the frustum cache remove waste without changing that contract. Flat/Solid keep their single fullscreen compose; there is no geometry to instance there.
- pitfalls: the edge index buffer must be gated on the frame's mode, not converted eagerly, or every 3D session pays 2× index memory for a view most never open.
