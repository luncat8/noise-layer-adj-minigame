# lighting.12 worklog

- plan: `lighting.12-plan.md` — subtle softness, proportional preset migration and relative cursor hover.
- changed: `world.js`, `lighting.js`, `presets.js`, `light-presets.js` — default `0.02`, max `0.04`, saved-value normalization, preset softness and `0.2` solid cap; `3d-gilded-orbit-2` stays `0.02`/`0.07`.
- changed: `app.js`, `ui/scene-controls.js`, `ui/light-dock.js`, `ui/panel.js` — Solid default `0.06`, three-decimal softness control and gesture/default tooltips.
- changed: `main.js` — relative Shift/Ctrl hover; Shift keeps Y and follows X, Ctrl holds position; 3D drag pan and Ctrl-wheel dolly remain intact.
- changed: `surface-lighting.js`, `renderer-wgpu-surface.js`, `renderer-wgpu-3d-frame.js` — symmetric disk, low centre tap and frame softness cap/default; `renderer-wgpu-bounce.js` uses the same disk.
- changed: `tests/lighting.test.js`, `tests/dynamic-lights.test.js`, `tests/boot.test.js`, `tests/surface-frame.test.js`, `tests/surface-lighting.test.js`, `tests/webgpu-3d-frame.test.js` — range, migration, hover and finite-source contracts.
- validation: non-boot Node suite `200/200`; boot suite `15/15`, plus latest gesture integration `1/1`; all touched JS syntax checks and `git diff --check` pass.
- validation: Chromium/SwiftShader `surface-browser.cjs` passes hard/medium/high penumbra, CPU/GPU parity and zero GPU/page errors; `scene3d-lighting-browser.cjs` passes lighting controls with zero validation errors.
- decisions: 400 px spans stack depth; 0.04 produces subtle contour diffusion, not a broad blur; proportional legacy presets retain their relative softness without changing the tuned gilded orbit 2 scene.
- pitfalls: the old medium disk had a nonzero centroid and shifted shadows; explicitly parenthesize mixed WGSL boolean operators for Chromium/Tint.
- next: manually compare the 0.02/0.04 range and hover feel at DPR 1/2 on a hardware adapter.

## Cursor size gesture follow-up
changed: `lighting.js`, `ui/scene-controls.js`, `ui/light-dock.js` — fix: dominant Ctrl-drag axis acts alone, so horizontal motion changes size without brightness drift; vertical up brightens. Radius remains proportional and smooth.
changed: `tests/dynamic-lights.test.js`, `tests/boot.test.js` — regression: horizontal movement with vertical jitter changes only size; vertical movement changes only brightness.
validation: full Node suite passes (217 tests, 1 WGSL-validator skip); touched-file syntax and `git diff --check` pass.
decision: diagonal pointer noise must not couple size and brightness; keep the strongest axis for each move.
Note: the dominant-axis rule was later replaced by a strict X=size / Y=brightness split; see `archive/lighting.13-worklog.md`.

## Canvas gestures and stack changes
- plan id: lighting.12 — hover, short taps and input cancellation.
- changed: `main.js`, `style.css` — fix: track each pointer on the initial and fallback canvases; suppress clicks after drags, pinches, capture loss, blur or view changes. Normalize to the drawing area, not the mobile border.
- changed: `app.js`, `camera3d.js`, `ui/panel.js` — fix: hold projected position during depth changes, refresh the picking aspect and clamp the cursor when adopting a world or removing a layer.
- changed: `lighting.js` — fix: keep free cursor projection but constrain placed lights to the normalized scene bounds.
- changed: `tests/{boot,dynamic-lights}.test.js`, `tests/{cursor,webgpu}-browser.cjs` — pointer travel, real touch, view interruption, smaller stacks, PNG restoration, GPU-loss input and pixel-centre checks.
- validation: Chromium/SwiftShader at DPR 1/2 held `(364,113)` through depth 0.35. Sticky-stage Y=173 rendered at 173 instead of 172. A corner click saved `(1,0)` and reopened with physical radius 0.26.
- validation: releasing a 160 px Ctrl-drag in Solid no longer raised WebGPU red 10 → 226. A 1 px resize, long drag, cancellation, blur, view change and pinch placed zero lights; a tap, click and post-loss CPU click placed one each. Pinch distance 1.85 → 1.2333, remaining finger orbit +0.16 rad.
- validation: removing a layer then restoring a kept-light scene reduced cursor depth 3 → 2 → 1 before resizing. PNG, WebGPU motion and fallback runners pass; full results in `archive/lighting.13-worklog.md`.
- pitfall: Chromium can dispatch `click` after `pointerup` even on a long drag. Preserve tap eligibility through normal capture release, but invalidate it on modifier movement.
- next: check the pinch-to-orbit transition and click placement with a physical touch screen.
