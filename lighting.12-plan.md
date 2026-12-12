# lighting.12 — Subtle shadow softness and cursor gestures

## Settings

- Softness defaults to `0.02` and ranges from `0` (exact hard point shadows) to `0.04` in the GUI and frame renderers. The slider displays three decimals and advances by `0.001`.
- The old built-in preset range `0.18–0.45` scales proportionally to `0.016–0.04` (rounded to `0.001`); `3d-gilded-orbit-2` keeps `0.02`. Saved values in the new range stay unchanged; values just above it clamp, while the old preset range migrates proportionally. Values outside the old schema still fail validation.
- The 3D/Solid default thickness is `0.06`; `0` remains the explicit thin-sheet material. Built-in solid/3D recipes with thickness above `0.2` use `0.2`; `3d-gilded-orbit-2` keeps `0.07` and its existing rim setting.

## Cursor hover

- In Playground and 3D, Shift + vertical hover changes cursor depth relative to its current value: down moves deeper; 400 CSS pixels span the stack. Screen X still follows the pointer; screen Y is held during the gesture. In 3D, project the previous bulb position through the current camera, then intersect the new screen ray with the new depth plane. The ordinary wheel holds both screen coordinates.
- Ctrl + hover changes size on X (right enlarges) and brightness on Y (up brightens); both position axes are held. Apply both axes independently on a diagonal: multiply the visible radius by `exp(0.006 × dx)` and add `−0.00725 × dy` to intensity. Keep the physical source radius fixed. Ctrl wins if both modifiers are held. Ranges are radius `0.02–2`, intensity `0.1–3`, depth `0–layerCount`.
- The first move after entering the canvas or regaining focus does not jump a value. Clamp cursor depth when loading a shorter stack or removing a layer, not on the next resize. In 3D, button-drag orbits/pans, Ctrl + wheel dollies and Shift + wheel changes intensity.
- Only a short primary tap places a light. Modifier movement, travel of 4 CSS pixels or more, a second pointer, blur, cancellation, capture loss or a view change disqualifies a press even if the browser sends a click. Bind the same controls to the CPU canvas on WebGPU loss.

## Shadow sampling

- Low quality uses one centre tap; medium uses four symmetric cardinal taps at radius `0.5`; high adds the four diagonals at `0.5`. The low/medium/high sets share a zero centroid and CPU/GPU use the same offsets.
- Softness scales `sourceRadius × softness`; it affects visibility and distance falloff, not the source's highlight size or layer albedo. At the maximum it is a subtle contour penumbra, not a broad blur.

## Validation

- Node: default/range, legacy migration, preset caps, relative hover axes/clamps, 3D drag/wheel coexistence, disk symmetry, deterministic quality-sensitive penumbra and hard-zero equality.
- Browser: `tests/cursor-browser.cjs` at DPR 1 and 2 checks the projected bulb, Ctrl hover and drag, touch gestures, blur, resizing, view changes and editable PNG import. `tests/webgpu-browser.cjs` checks input after device loss. On hardware, hold Shift over a tilted view and confirm that depth changes without a sideways jump.
