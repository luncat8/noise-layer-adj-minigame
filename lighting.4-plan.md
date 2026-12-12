# lighting.4 — Phase 4: dynamic light sources and light shadows

## Goal

Extend the phase-3 emission model with interactive point lights placed anywhere in the
viewport at a chosen stack depth, plus shadows those lights cast. Scope is the playground;
the match scene keeps bypassing lighting. This is still 2D emissive compositing: a light is
a screen-space radial emitter whose visibility through the stack follows the same alpha
occlusion rules as the background and deepest-layer sources.

Controls (in the standalone Light panel, applying while paused):

- **Scene light off** — staged button. 1st click removes ambient (turns Dim on, sources keep
  shining). 2nd click removes every source: Background light off, Deepest-layer light off,
  spawned lights cleared, cursor light off. 3rd click restores the snapshot taken before the
  1st click. A new scene or opened scene resets the cycle. Background glow stays an
  independent checkbox; the button is the only staged control.
- **Light z** pick + **Add lights** button — spawns a few (3) lights at random viewport
  positions at one depth stop. Stops: `random z` (uniform in [0, n]), `under all`,
  `between k-(k+1)` for every existing gap (labels follow the current layer count),
  `above all`. Spawned lights copy the current cursor-light intensity.
- **Cursor light** checkbox — a light that follows the pointer.
- **Click on the canvas** places a light at the current depth and intensity, with the
  cursor’s visible and physical radii. A drag or interrupted press does not count as a click
  ([lighting.12](lighting.12-plan.md)). Keep up to eight placed lights plus the cursor,
  dropping the oldest placed light first.
- **Wheel** over the canvas changes the cursor light's z (0.25 per notch, deeper on scroll
  down, clamped to [0, layer count]); **Shift+wheel** changes its intensity (0.1 per notch,
  clamped to [0.1, 3]). Trackpad pinch arrives as ctrl+wheel and follows the same path.
  Spawned lights copy z/intensity at spawn time and then stay fixed.
- **Shadows** seg — `Offset` (default) | `Projected` | `Off`.

## Depth model

Stack coordinate z grows toward the back: UI layer k (1-based, top = 1) sits at
`z = k - 0.5`, light stops are integers (`above all` = 0, between k and k+1 = k,
`under all` = n), the background plane is `z = n + 0.5`. A light at `zL` is occluded by
layers with `z < zL` (alpha transmission, phase-3 rule) and illuminates everything behind it.

Emission composition stays one deep-to-front pass over the emission accumulator E:

1. E starts with the background emitter when enabled.
2. Before attenuating each visible layer i, insert every light with `zL > i + 0.5` that has
   not been inserted yet (deepest first), then attenuate E by that layer and add the carrier
   emission as before.
3. Lights left after the loop (those in front of every layer) are inserted last.

Insertion order gives each light exactly the occlusion of the layers in front of it, and
lights never attenuate each other. Flat lights use normalized x, y and glow radius
`radius × min(w, h)` (default `radius = 0.3`); intensity multiplies peak radiance. GPU peak is `4 * intensity` linear;
the CPU path stacks alpha-1 draws (SDR clips above white, matching the phase-3 CPU
contract). Colors stay in the warm family of the existing sources.

## Shadows

A single `Shadows` mode selects one of three behaviours for dynamic lights only; the fixed
per-layer drop shadow (`world.shadow`) is independent and always on.

- **Offset (default)** — each layer behind a light gets one drop shadow per light: the
  layer's cached black silhouette drawn at an offset away from the light, strength
  `min(0.9, intensity * 0.6)` scaled by layer opacity, skipped when the light sits at or
  behind the layer, when the offset is under 0.5px, or when the layer's blend is not
  `normal`. Offset approximates the projection of the layer's visible centroid:
  `offset = (f - 1) * (viewportCentre - lightPos)` with
  `f = (zBackground - zL) / (zLayer - zL)`, clamped to 80px. Direction therefore swings with
  the light and grows with the depth gap; it does not depend on material motion.
- **Projected** — the light's emission only is shaped: draw each radial into a cleared,
  reusable source-local target. For every visible caster behind the light (`zC > zL`),
  punch the caster's `alpha * opacity` silhouette out of that target, projected about the light with
  `f = min(6, (zBackground - zL) / (zC - zL))` (scale `period' = f * period`,
  `origin' = f * origin + (1 - f) * lightPos`). Add the masked source into E at its depth;
  the result is dark cutouts inside only that light's pool. Background, carrier and other
  point lights remain untouched. Equal-depth source order does not affect the result,
  apart from SDR rounding/clipping. Foreground layers still attenuate the merged E.
- **Off** — no light shadows.

Shadows darken the light (or the drop-silhouette overlay), never the surface colours:
projected final = `B + sum(Ek * shadowK)` (with foreground transmission), so each pool
shows only its own cutouts and unlit surfaces stay untouched.

## State, UI and persistence

- `world.js`: `newScene` unchanged; worlds gain no mandatory field this stage.
- `lighting.js`: owns `cursorLight` session state, `world.lights` spawn helpers, z-stop
  math, the staged-off snapshot cycle, the per-frame deep-first light gather (reused by
  both renderers, preallocated scratch, insertion-sorted) and the shared shadow
  offset/punch-factor math. DOM-free and node-testable.
- `ui/scene-controls.js`: standalone Light panel owns the staged button, z pick + Add lights row, cursor
  checkbox and shadow seg; controls refresh after the staged button and the z-range labels
  rebuild when the layer count changes. `ui/ui.js` gains `setPickOptions` shared by
  `makePick`.
- `app.js` / `main.js`: action wrappers and canvas event wiring — click spawns, pointer
  move positions the cursor light, wheel (with shift) adjusts z/intensity. Match bypasses
  lighting; [geometry.2](geometry.2-plan.md) specifies perspective input.
- `renderer.js`, `renderer-wgpu.js`: own their drawing. GPU emission sources draw
  additively into the live emission target (loadOp load), or into one source-local target
  for projected shadows. GPU punches use destination attenuation blending with the shared
  emit uniforms, then an additive texture pass merges the source into E. CPU uses one
  reusable Canvas2D source target and destination-out masks. Offset shadows reuse the
  compose shadow path with per-draw offsets;
  uniform buffers grow to the new worst-case draw counts.
- [Lighting.5](lighting.5-plan.md) defines persistence for placed lights. The session cursor
  can appear in the saved PNG pixels but does not become a placed light in the metadata.

## Delivery and validation

1. State, controls and gestures without renderer changes failing when everything is off.
2. CPU emission insertion, cursor sprite and both shadow modes.
3. GPU additive insertion, projected punches and offset shadow draws.

Tests (`tests/dynamic-lights.test.js` plus updates where buffer sizes are asserted):
z-stop labels and clamping for varying layer counts; spawn cap and intensity copy; gather
ordering, cursor inclusion and scratch reuse; staged cycle snapshot/restore/reset; cursor
z/intensity clamps; shadow offset direction/strength/clamps and punch factor bounds; boot
smoke still passes with all lights off (no extra pattern or draw calls).

Manual pass:

- Staged button: dim → sources gone → exact restore; Background checkbox stays independent.
- Each z stop: `under all` glows behind everything, `above all` lights the full stack,
  gaps sit between the labelled layers; `random z` spreads.
- Click spawns at the cursor; wheel walks z through the stack (occlusion changes live);
  shift+wheel brightens to the cap; cursor light follows and toggles.
- Offset shadows: silhouettes swing away from the light and shrink at the light's position;
  projected: cutouts track the pool; off: none. Dim on to read them clearly.
- New scene and Open reset the cycle and spawned lights; Save PNG keeps lights in pixels.
- Match mode ignores lights and click-spawn; resize/DPR rescales pools; both CPU and
  WebGPU backends, no console errors.
