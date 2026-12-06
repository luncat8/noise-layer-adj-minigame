# arch.1-ui — Fable page and main instruments

## Design

Start directly from fable's GUI and host architecture (`ui/ui.js`, `ui/compass.js`,
`ui/panel.js`, floating glass HUD and mount containers) rather than porting fable into
main's static layout. Integrate main's capabilities into fable's UI: `ui/match-controls.js`
built on `ui/ui.js` (bottom-left motion dial with follow/polar modes and Fine x0.1, right
panel with log-scale drift/phase meters, adaptive time, and phase scope with radar/distance
assist), HUD preset picker (`presets.js`), and editable PNG save/open (`ui/scene-file.js`
over `scene.js` v3 + `png.js`). Validation: L2 full suite + the manual pass list below.

## Ownership

`ui/ui.js` owns widgets; `ui/panel.js` the layer editor; `ui/compass.js` layer steering; `ui/match-controls.js` motion/phase instruments; `ui/scene-file.js` PNG I/O. `app.js` owns actions and frame scheduling; `main.js` only wires hosts and boot. Persistence and presets use the [shared core](arch.1-core-plan.md).

## Manual pass list

- New scene generates within ~1.5s with a visible busy state; all four layers render.
- Match: reach LOCKED in both hidden variants with default settings (direct follow, auto
  precision off, adaptive time on) using Shift / Fine x0.1, and after switching to polar
  drag, without Solve.
- The word is visible at alignment, dissolves on velocity mismatch, and holds when solved;
  realign and nudge behave as specified.
- Adaptive time keeps the radar mark at an even visual pace across the 16/4/1 px rings;
  unchecking restores full real-time motion.
- All nine presets load and restore the full scene; CPU/WebGPU save PNG and reopen restores the scene.
  [Scene files](scene-file.1-plan.md) also import ordinary images as preset textures.
- Editor: paint, erase and regenerate preserve the selected layer and seamless tiling.
- Renderer selection/parity is validated by [WebGPU](../renderer-webgpu.1-plan.md). Undo and
  crossfade have their own [ergonomics plan](../arch.1-ergo-plan.md); standalone behavior has
  its own [classic plan](../arch.1-classic-plan.md).
