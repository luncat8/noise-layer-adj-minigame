# Next-session prompt — top-bar views follow-up

Paste this as the first message of a new session on this repo.

---

Continue work on `luncat8/noise-layer-adj-minigame`, branch `arena/38b4eb92-noise-layer-adj-minigame`
(already pushed; commit `75b0a3e`). Read `AGENTS.md` first and follow it exactly (single-tab
indent, LF, owner files, `archive/` worklogs, `findings-pitfalls-skills.md`).

## What already shipped

The top bar now has one radiogroup `#view-switch` with `flat | solid | 3d` (owner: `ui/view-switch.js`),
plus a separate `#btn-match`. `app.viewKey()` derives the pressed radio from the world
(match → null, `mode === "scene3d"` → `3d`, any visible `thickness > 0` → `solid`, else `flat`).
Removed: `#mode-play`, `#mode-3d`, `#mode-match`, `#btn-solid`, `app.toggleSolid`,
`app.syncSolidButton`, `app.enterScene3d`/`leaveScene3d`, and the duplicate emission/surface
`Mode` segments in `ui/light-dock.js` and `ui/scene-controls.js`.

- flat → emission lighting, thickness 0 (saved per layer in `solidLayerMemory`)
- solid → Surface lighting, thickness from preset/memory, `app.shadeSolid` promotes emission worlds
- 3D → `mode scene3d`, same extrusion, `app.applyViewCamera` swaps the user's mesh quality for
  `VIEW_3D_MESH_QUALITY = "low"` and restores it on exit
- `app.switchView(key)` is the only entry; `requestViewSwitch` wraps it in `app.runBusy`
  (newest click wins) and `deferViewFrame` drops the queued rAF frame.

Validation at handoff: `node --test tests/*.test.js` → 209 pass, 1 skip, 0 fail.
`tests/png-browser.cjs` pass with `page_errors=0`. `tests/wgsl.test.js` was skipped (no
naga installed) — **install and run it if you touch any WGSL**: `npm i --no-save naga-wasi-cli
&& node --test tests/wgsl.test.js`.

## Open items, in priority order

1. **3D integrity on the Surface→3D handoff.** Verify with a served page (not `file://`)
   that `tests/scene3d-sides-browser.cjs` and `tests/scene3d-lighting-browser.cjs` still pass:
   `npx http-server -p 8000 .` (or `python3 -m http.server 8000`) then run them.
   They need `npm i --no-save playwright-core @sparticuz/chromium` first (`node_modules` is
   not persisted between sessions).
2. **Framing check.** Confirm Solid and 3D read as the same stack depth for a preset with mixed
   thickness (e.g. `solid-cursor-relief`, 0.42/0.48/0.55). The rule is
   `depthScale = max(0.12, maxVisibleThickness * 0.3)` from `syncStackDepth`, mirrored in
   `surface-lighting.js` (`SURFACE_DEPTH_SCALE`) and `renderer-wgpu-3d-frame.js`
   (`WGPU3D_DEPTH_SCALE`) — both copies must stay in sync.
3. **Narrow screens.** The HUD wraps at ~700 px; check the three radios and the Match button
   do not overflow at 400 px width (the pinned mobile test only asserts canvas width 400).
4. **Scene files.** Flat vs Solid is implied by thickness and 3D by `mode`, so no schema bump
   was made (`SCENE_VERSION` stays 7). If a saved PNG still opens in an unexpected view,
   reproduce with `tests/png-browser.cjs` before changing anything.
5. **Cold-switch cost.** Remaining cost is the first 3D entry (~1.6 s: SDF + normals + low mesh
   per layer). If you optimise further, keep the EDT bit-identical and re-run
   `tests/surface-geometry.test.js`, which pins exact SDF values.

## Known traps from this session

- `style.css` loads the generic `.seg` / `.pick` rules *after* the `.hud-*` block; top-bar
  overrides must be more specific (`.hud .hud-seg.seg`, `.hud .hud-pick.pick`) or the group
  clips to its first label.
- `presets.js` loads a preset as *designed* and only calls `app.applyViewCamera(view)`; a
  preset must never silently switch the render mode out from under the radios.
- `tests/boot.test.js` `makeEl` stubs need `querySelector` as well as `querySelectorAll`.
- Inside the `vm` sandbox use double-quoted `g("...")` wrappers whenever the snippet contains
  a single quote — mixed quotes silently truncate the assert.
- Do not re-add `#mode-*` or `#btn-solid` ids; `tests/png-browser.cjs` clicks `#btn-match`.

Suggested first step: run the two scene3d browser suites against a served port and report the
numbers, then fix whatever framing or shader breakage they reveal.
