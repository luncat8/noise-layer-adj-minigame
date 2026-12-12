# lighting.12 — Subtle shadow softness and cursor gestures

## Settings

- Softness defaults to `0.02` and ranges from `0` (exact hard point shadows) to `0.04` in the GUI and frame renderers. The slider displays three decimals and advances by `0.001`.
- The old built-in preset range `0.18–0.45` scales proportionally to `0.016–0.04` (rounded to `0.001`); `3d-gilded-orbit-2` keeps `0.02`. Saved values in the new range stay unchanged; values just above it clamp, while the old preset range migrates proportionally. Values outside the old schema still fail validation.
- The 3D/Solid default thickness is `0.06`; `0` remains the explicit thin-sheet material. Built-in solid/3D recipes with thickness above `0.2` use `0.2`; `3d-gilded-orbit-2` keeps `0.07` and its existing rim setting.

## Cursor hover

- In Playground and 3D, Shift + vertical hover changes cursor depth relative to its current value: down moves deeper; 400 CSS pixels span the stack. X still follows the pointer; Y is held during the gesture.
- Ctrl + hover changes size on X (right enlarges) and brightness on Y (up brightens); both position axes are held. Each pointer move applies only its dominant axis, so diagonal jitter cannot couple size and brightness. Ctrl wins if both modifiers are held. Ranges are radius `0.02–2`, intensity `0.1–3`, depth `0–layerCount`.
- The first move after entering the canvas or regaining focus does not jump a value. In 3D, button-drag keeps orbit/pan behavior, and Ctrl + wheel still dollies; ordinary wheel and Shift + wheel are unchanged.

## Shadow sampling

- Low quality uses one centre tap; medium uses four symmetric cardinal taps at radius `0.5`; high adds the four diagonals at `0.5`. The low/medium/high sets share a zero centroid and CPU/GPU use the same offsets.
- Softness scales `source.radius × softness`; it affects visibility and distance falloff, not the source's highlight size or layer albedo. At the maximum it is a subtle contour penumbra, not a broad blur.

## Validation

- Node: default/range, legacy migration, preset caps, relative hover axes/clamps, 3D drag/wheel coexistence, disk symmetry, deterministic quality-sensitive penumbra and hard-zero equality.
- Browser: linear CPU/GPU parity on a hard and diffused contour plus unchanged 3D lighting controls; manual DPR 1/2 and hardware-adapter visual checks remain separate.
