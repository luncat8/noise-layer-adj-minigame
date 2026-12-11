# Top-bar Flat | Solid | 3D views

- changed: index.html — the Playground/3D/Match segment plus the separate Solid button become one three-radio group (`#view-switch`, `data-view="flat|solid|3d"`), and Match becomes its own `#btn-match` toggle.
- changed: ui/view-switch.js — new owner for the radios: init, click→`app.runBusy`, pressed/busy/disabled sync.
- changed: app.js — remove `syncSolidButton`/`toggleSolid`/`enterScene3d`/`leaveScene3d`; add `viewKey` (derived from world), `switchView`, `makeWorldSolid`/`makeWorldFlat`, `shadeSolid`, `applyViewCamera`, `syncStackDepth`, `prepareViewFields`, `deferViewFrame`.
- changed: main.js — wire `initViewSwitch`, Match toggle, renderer-fallback camera restore.
- changed: ui/light-dock.js, ui/scene-controls.js — drop the duplicate emission/surface Mode segments; copy points at the top-bar views.
- changed: presets.js — applyViewCamera only; a preset keeps its own look and the radios follow it.
- changed: surface-lighting.js, renderer-wgpu-3d-frame.js — one stack-spacing rule (`thickness * 0.3`) for Surface planes and 3D extrusion.
- changed: renderer-wgpu.js, renderer.js — skip the emission light prepass on the Surface path; share world upload.
- changed: surface-geometry.js — `surfaceDistanceToClass` pads the DT line by only `pad` wrapped taps instead of 3 W (bit-identical).
- changed: style.css — `.hud .hud-seg.seg` / `.hud .hud-pick.pick` outrank the generic `.seg`/`.pick` rules loaded later; busy radios dim.
- changed: tests/boot.test.js, tests/png-browser.cjs — view-switch coverage, `#btn-match`; stub `querySelector` for the group.
- validation: `node --test tests/*.test.js` 209 passed, 1 skipped, 0 failed; `tests/png-browser.cjs` pass (page_errors=0); Chromium screenshots of Flat, Solid, 3D and the HUD; `tests/wgsl.test.js` skipped (naga not installed — run it after any shader edit).
- decisions: the radios are a readout, not extra state (`viewKey` = mode + visible thickness), so presets, PNG restores and edits land on the right radio for free. Switching re-meshes only: SDF/normals/mesh caches are world-keyed and thickness stays out of the mesh key, so flat↔solid↔3D never rebuild fields. 3D uses `VIEW_3D_MESH_QUALITY = "low"` while Flat/Solid keep the user's Camera-panel choice in `viewFieldMemory`; `applyViewCamera` swaps them. `deferViewFrame` drops the queued frame so the switch does not submit every layer twice.
- measured: flat→solid (first) 665 ms, solid→flat 1 ms, solid→3D 1583 ms (cold 3D fields), 3D→solid 2 ms; EDT 4 layers 1013 → 459 ms.
- pitfalls: cascading `.seg`/`.pick` rules silently clipped the new group to one label; a `vm` element stub without `querySelector` breaks boot. Full notes in findings.
- next: verify 3D↔Solid framing on narrow screens, and run `tests/scene3d-sides-browser.cjs` against a served page (it needs `http://localhost:8000`, not `file://`).
