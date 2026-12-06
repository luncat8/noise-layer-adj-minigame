# lighting.4 — dynamic lamps, cursor light and lamp-ray shadows

## Goal

Replace the phase-3 lighting rig (ambient dim, background emitter, deepest-layer
emitter) with a dynamic one: random point lamps that ride the material, a cursor
lamp, a master scene-light switch, and directional shadows cast by every layer
that stands between a lamp and the viewer. This is still 2D emissive compositing,
not a volumetric simulation; it depends on the [WebGPU composition](renderer-webgpu.1-plan.md)
with an equivalent SDR CPU path.

Removed with the old rig: the `dim`, `background` and `deep` flags, their
checkboxes, the ambient multiply in presentation, and per-layer light anchors
(`lightAnchor` disappears from layers and from the v3 scene schema — old saved
scenes keep loading, their anchor field is ignored).

## State

`world.lighting` is a plain object:

- `on` — master switch for the whole rig (the HUD "Lights" button). Off means
  zero emission, exactly the unlit composition.
- `cursor` — whether the cursor lamp participates.
- `points` — up to `MAX_LIGHTS` (9) lamps: `{ id, x, y, r, color }`.
  `id` is the stable layer id the lamp rides; `x`, `y` are normalized tile
  coordinates; `r` is the radius as a fraction of the viewport's shorter side;
  `color` is a hex tint.
- `cx`, `cy` — runtime pointer position in CSS pixels, `-1` before the first
  pointer event (renderers fall back to the viewport centre). Never persisted:
  `captureWorldScene` stores `prepareLighting(w.lighting)`, which rebuilds the
  object and drops the pointer.

`prepareLighting` validates the three persisted fields, accepts and ignores
legacy phase-3 fields, and throws on any malformed value so scene restore stays
atomic. `defaultLighting()` (world.js) ships `on: true, cursor: true` so a fresh
scene is lit immediately.

## Sources

**Point lamp.** Attached to a layer at tile coordinates `(x, y)`; its screen
position is `layer.ox + x * SPAN * scale` and it wraps with the layer's repeat
period. Radius is `min(r * minSide, period / 0.5 capped)` — capped at half the
period so exactly one glow fits per tile repeat (the material carries a glowing
patch every repeat, matching the old carrier aesthetic). Lamps are *not* clipped
to solid pixels: a lamp is a light source in the stack, not an emissive texture.
A lamp on a hidden or removed layer does not render; removing the layer drops
its lamps (`dropLayerLights`).

**Cursor lamp.** Screen-fixed warm light (`CURSOR_LIGHT`: `#ffe2b8`, radius 0.3
of the shorter side) placed one step *behind the whole stack*, so it shines
through holes and every layer occludes it.

## Depth and shadow geometry

The viewer sits at 0, layer `i` at depth `i + 1`, a lamp rides its own layer's
depth, and the cursor lamp sits at `count + 1` (behind the stack). For an
occluder layer `j` in front of a lamp:

```
ratio = (lampDepth - (j + 1)) / lampDepth        // in (0, 1]
```

Each lamp's emission `E` is computed independently and summed:

1. Draw the lamp's radial glow into a scratch buffer (point lamps through their
   layer transform, so the glow wraps; cursor in screen space).
2. For every visible layer in front of the lamp (array index < lamp index;
   all layers for the cursor), attenuate the scratch buffer by
   `(1 - a_pixel) * (1 - a_projected)`:
   - `a_pixel` = coverage at the same pixel (existing transmission rule: an
     opaque surface hides what is behind it),
   - `a_projected` = coverage sampled at `q = lamp + (pixel - lamp) * ratio`,
     i.e. where the lamp ray crosses that layer. This is the shadow term: it
     magnifies the occluder's silhouette away from the lamp, so material
     between lamp and viewer darkens regions beyond itself, even where the
     receiving pixel is transparent.
3. Add the finished scratch buffer into the emission sum; compose `B + E` in
   the single presentation pass.

Blend modes do not exempt a layer from occlusion (same rule as phase 3).
Depth fade, the decorative drop shadow and the vignette still touch only `B`.

## CPU path

`renderer.js` keeps one emission canvas (`E`) and one scratch canvas per lamp.
Coverage masks and glow patterns are cached per layer/point and invalidated by
opacity, layer scale or viewport changes; the scaled occluder fill uses the
viewport's pre-image rectangle under `scale(1/ratio)` about the lamp so no
screen corner escapes the punch-out. No allocations in the frame loop: light
resolution, scratch positions and gradients are preallocated or cached by key.

## GPU path

`renderer-wgpu.js` runs per lamp: a `glow` pass (clear-load into scratch T0),
one `occlude` pass per front layer ping-ponging T0/T1 (uniforms carry the layer
transform, opacity, lamp position, ratio and mip lod), then an `accumulate`
pass that blends T into the shared emission sum (color blend one/one, loadOp
load; the sum is an attachment only, never bound as a texture). Uniform slots
stay distinct across the frame — one `queue.writeBuffer` per buffer after
encoding — per the existing dynamic-offset rule. Presentation drops the `dim`
field from `Settings`; snapshots read the emission sum directly.

## UI

Three HUD buttons (hidden in match mode, state synced in `app.syncUi`):

- **Lights** (`btn-lights`, `.on` + `aria-pressed`) — master on/off.
- **+ lights** (`btn-addlights`) — adds `LIGHT_ADD` (3) random lamps on visible
  layers at solid texel spots (48 random probes, centre fallback), warm/cool
  tints from `LIGHT_TINTS`, up to the cap; reports "No visible layers to light."
  when nothing can be added.
- **Cursor** (`btn-cursor`, `.on`) — cursor lamp toggle.

Pointer tracking lives in `main.js` (`pointermove` on the window, canvas-relative
CSS pixels). Match mode ignores the rig entirely.

## Delivery and validation

1. State, persistence, HUD controls and CPU emission; then GPU emission.
2. Tests: `tests/lighting.test.js` covers defaults, legacy migration, malformed
   rejection, seeding/cap/pruning, depth ratios, transform riding, scene
   round-trip and preset determinism; `tests/webgpu.test.js` asserts glow /
   occlude / accumulate pass structure, ratio uniforms, blackout and the
   present contract; `tests/scene.test.js`, `tests/boot.test.js` and
   `tests/png-browser.cjs` follow the new schema.
3. `experiments/lighting-smoke.cjs` runs real pixel checks in headless Chromium
   on CPU and software WebGPU at DPR 1 and 2: opaque/uniform/multi-layer
   transmission `(1-a)^2` per layer, fade/shadow exclusion of emission, master
   blackout, a constructed lamp-ray shadow (opaque block at the projected
   crossing darkens a transparent pixel, off-ray block does not), lamp riding,
   motion, wrap and scale, HUD toggles and the light cap, match bypass.

Manual pass:

- Toggle Lights/Cursor in every combination; add lamps until the cap; remove a
  lamp's layer and watch its lamps disappear.
- Move the pointer: the cursor pool follows, and layer silhouettes throw
  shadows away from it; erase/brush holes and watch light and shadow update.
- Pause, resize/DPR, save/open, preset load and match switch keep the rig
  stable with no GPU validation errors; HDR presentation keeps lamp colour.

Known limits: cost scales with lamps × front layers (cap 9), stack depth uses
array indices so a hidden layer still counts toward `ratio`, and the CPU path
is an SDR approximation of the GPU's linear radiance.
