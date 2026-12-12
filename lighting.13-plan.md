# lighting.13 — Cross-mode lighting behaviour

## Cursor gesture

- Ctrl + horizontal hover changes only the visible bulb radius (left shrinks); Ctrl + vertical hover changes only intensity (up brightens). Both axes apply independently on a diagonal. Shift + vertical hover moves depth; Ctrl wins when both modifiers are held.
- Flat uses `radius × min(width, height)` for the glow. Surface and 3D scale their bulb sprites from `radius`, but keep the preset or default `sourceRadius` for distance falloff, soft shadows and bounce. A smaller bulb cannot concentrate the light on nearby surfaces.
- In Surface and 3D, keep the bulb visible between sample centres. For absolute offsets in sample spacings, blend the radial profile toward one by `max(0, 1 − dx) × max(0, 1 − dy)`. Use the reduced sample step on CPU and at least a one-pixel projected quad radius in 3D. This only filters the depth-occluded sprite, never the receiver lighting.
- Placing a resized light copies both radii. Scene lights without a separate `sourceRadius` use their authored `radius` for both purposes.
- Ranges stay radius `0.02–2`, intensity `0.1–3`, depth `0–layerCount`. The first move after entering the canvas or regaining focus does not jump a value.

## Flat emission

Both CPU and WebGPU apply the shared controls during Flat emission composition:

- **Ambient** adds the layer’s premultiplied colour at `ambient × opacity` before drawing the next layer. Use an additive layer draw on CPU and the existing compose pass on WebGPU. The fill respects holes, foreground occlusion and Dim.
- **Softness** widens the radial falloff of each dynamic light without enlarging its footprint. Use `feather = clamp(6 × softness, 0, 0.24)`; `0` preserves the hard profile. Apply projected masks to the adjusted pool.
- **Rim** lights only the material side of the periodic alpha-0.5 contour. Width zero disables it; otherwise the band spans `max(1, rimWidth / 4)` CSS pixels. Convert to tile texels before comparing with the shared signed distance field. Cache a repeating mask on CPU and sample the same field in the GPU compose pass. Rebuild after alpha edits, not motion. Strength depends on material rim, coverage and active light power; ambient alone does not light a rim.

## Solid and 3D

- **Surface light gathering:** the CPU renderer gathers dynamic lights before the mode branch, so Surface samples the cursor light and scene lights instead of reusing a stale count. The WebGPU Surface path already gathers inside `renderSurface`.
- **Light capacity:** eight placed lights plus the optional session cursor. The 3D mesh and sprite shaders share a frame layout: 28 header floats, nine eight-float lights, 20 settings floats and up to six 12-float caster records. Source radius drives falloff; the last four light floats hold RGB times intensity and the visible sprite radius.
- **3D Solid background, deep and depth fade:** `frame.lighting.z` (background), `frame.lighting.w` (deep carrier slot) and `frame.emission.x` (`world.fade`) are packed in both modes. The mesh shader mixes toward the background colour with stack depth. Drop shadow stays emission-only.
- **Ambient, softness, rim and depth scale** use the 3D Solid path: ambient is the `frame.ambient` term, softness/quality set the shadow march, rim and rim width are per-layer, and depth scale spaces the stack.

## Validation

- Gesture: strict X/Y assertions in `tests/dynamic-lights.test.js` and the boot hover sequence. Check the linear peak, bulb edge and nearby receiver before and after Ctrl+left in `tests/surface-frame.test.js`, both GPU light records in `tests/webgpu.test.js` and the Flat footprint in `tests/projected-shadows-browser.cjs`.
- Surface gathering: CPU reduced-resolution fixtures in `tests/surface-frame.test.js` and linear readback of an occluded, exposed and minimum-size bulb in `tests/surface-browser.cjs`.
- Emission: additive-pass and rim-gating tests in `tests/emission.test.js`; CPU/WebGPU pixel checks of fill, softness, width, motion and a painted tile seam in `tests/projected-shadows-browser.cjs` at DPR 1/2.
- 3D: frame slot assertions in `tests/webgpu-3d-frame.test.js`, shader contract assertions in `tests/webgpu-3d.test.js`, and the SwiftShader isolation matrix in `tests/scene3d-lighting-browser.cjs` (background/deep/fade in Solid, no Solid drop shadow, cursor illumination at the eight-light limit and Ctrl-axis pixel isolation). Check `3d-gilded-orbit-2` on a physical HDR display: pausing and shrinking the bulb must not brighten surrounding metal.
