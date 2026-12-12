# geometry.5 — Wireframe view and packed 3D instances

## Goal

A `Wireframe` view that draws the extruded mesh as triangle edges only, reachable from the
Quick access dock, plus the instancing work that keeps the 3D pass cheap while it runs.

The dock keeps its lighting controls and gains one view control at the top. It is called
**Quick access** everywhere it is visible (`#btn-quick-access`, `#quick-access`,
`ui/quick-access.js`), because it now switches a view as well as lighting.

## Instancing

The 3D pass already draws one indexed instanced call per visible layer; a layer's periodic
tiles are instance offsets in a shared instance buffer, with the visible range capped at
`MAX_TILE_INSTANCES = 169` (`13 × 13` around the look target on that slab). This plan keeps
that shape and removes the per-layer waste around it:

- **Frustum corners once per camera update.** `camera3dFrustumCorners(camera)` unprojects the
  eight corners and caches them against a camera epoch that `updateCamera3d` bumps. Every slab
  of a frame culls against the same cached set instead of unprojecting again, and the range
  object handed to `camera3dTileRange` is the frame state's reusable one.
- **Instances packed back to back.** Layers write their `(offsetX, offsetY)` pairs sequentially
  in the frame's instance array and record `instanceOffset`; the frame uploads
  `state.instances` pairs instead of reserving `169 × layers`. A view that sees three repeats
  uploads three pairs, not five hundred.
- **Edge indices built lazily.** Triangle-edge indices cost twice the mesh indices. They are
  created on the first pass that draws edges and cached with the mesh entry, so a solid-only
  session never allocates them; a mesh swap or eviction destroys them with the rest.

Flat and Solid are not instanced by design: they are one fullscreen compose per layer over a
repeat-sampling texture, so there is no geometry to instance.

## Wireframe view

- `VIEW_SWITCH.wire = { render: 'scene3d', solid: true, three: true, wireOnly: true }` in
  `app.js`. `app.switchView('wire')` reuses the 3D camera, mesh detail and extrusion, and sets
  `app.cameraOptions.wireOnly`; `app.viewKey()` reports `wire` while the flag is set in
  `scene3d`.
- The 3D radio stays the pressed one: Wireframe is a presentation of the 3D view, not a fourth
  radio. `syncViewSwitch` maps `wire → 3d`.
- `renderer-wgpu-3d.js` draws edges instead of fill for that pass: no solid pipeline, no drop
  shadow, no depth writes, edges shaded with the layer slot. Sheet layers have no mesh edges and
  keep their alpha-tested quad so their silhouette still reads.
- The view clears itself at every boundary where it could become a hidden state: leaving
  `scene3d` (`setMode`), restoring a scene (`applyPreparedScene`), and any other switch
  (`switchView` writes the flag from the spec).
- Without WebGPU the dock disables the control and `switchView('wire')` reports the same status
  note as `3d` instead of entering a broken mode.
- Quick access owns the control. The Camera panel no longer carries a wireframe checkbox; it
  keeps presets, FOV, fog, detail and MSAA.

## Validation

- `tests/camera3d.test.js`: frustum corners are cached per camera update and reuse the same
  buffer; slab culling never mutates the cache; an update refreshes it.
- `tests/webgpu-3d-frame.test.js`: one visible tile per layer packs into offsets `0, 8, 16` and
  `state.instances` equals the total.
- `tests/webgpu-3d.test.js`: solid passes allocate no edge indices and draw exactly one instanced
  call per layer; the wireframe pass draws line-list edges only, with no solid, no shadow and the
  layer slot.
- `tests/boot.test.js`: the dock toggle switches into and out of the view, the 3D radio stays
  pressed, leaving 3D clears the flag, and the control is disabled without WebGPU.
