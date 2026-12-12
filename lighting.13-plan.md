# lighting.13 — Cross-mode lighting behaviour

## Cursor gesture

- Ctrl + horizontal drag changes only the cursor light's radius; Ctrl + vertical drag changes only its intensity (up brightens). Both axes apply on every move, so diagonal jitter cannot couple size and brightness. Shift + vertical drag still moves depth; Ctrl wins when both modifiers are held.
- Ranges stay radius `0.02–2`, intensity `0.1–3`, depth `0–layerCount`. The first move after entering the canvas or regaining focus does not jump a value.

## Flat emission

Emission mode keeps its additive sprite compositing but consumes the shared lighting controls:

- **Ambient** adds one additive pass per layer immediately after that layer's own draw, at `ambient × opacity`. Upper layers repaint over it, so the same occlusion rule applies without a new accumulator. It is skipped at `0` and dims with the existing Dim scene light fill.
- **Softness** widens the radial falloff of each light sprite (and therefore its projected shadow mask) without enlarging the lit area. `0` keeps the original gradient.
- **Rim** paints a warm band on the layer's alpha boundary, one additive pass per lit layer, with band width `rimWidth / 4` clamped to at least one CSS pixel. It needs at least one light; `rim 0` removes it. This is a contour glow rather than a source-facing lobe because emission sprites have no receiver normal.

## Solid and 3D

- **Surface light gathering:** the CPU renderer gathers dynamic lights before the mode branch, so Surface samples the cursor light and scene lights instead of reusing a stale count. The WebGPU Surface path already gathers inside `renderSurface`.
- **3D Solid background, deep and depth fade:** `frame[98]` (background), `frame[99]` (deep carrier slot) and `frame[100]` (`world.fade`) are packed in both modes. The mesh shader mixes toward the ambient colour by stack depth whenever `frame[100] > 0` outside emission, and the carrier glow no longer requires the emission flag. Drop shadow stays emission-only.
- **Ambient, softness, rim and depth scale** already drove the 3D Solid path: ambient is the `frame.ambient` term, softness/quality set the shadow march, rim and rim width are per-layer, and depth scale spaces the stack. No duplicate implementation was added.

## Validation

- Gesture: strict X/Y assertions in `tests/dynamic-lights.test.js` and the boot hover sequence.
- Surface gathering: CPU Surface pixel test in `tests/surface-frame.test.js`.
- Emission: additive-pass and rim-gating tests in `tests/emission.test.js`.
- 3D: frame slot assertions in `tests/webgpu-3d-frame.test.js`, shader contract assertions in `tests/webgpu-3d.test.js`, and the SwiftShader isolation matrix in `tests/scene3d-lighting-browser.cjs` (background/deep/fade now expected to change in Solid; drop shadow stays quiet).
