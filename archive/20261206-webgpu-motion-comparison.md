# WebGPU implementation comparison — layer motion

## Compared sources

- Fetched commit: `5cc7f908f745be1dfa841881abc0389002856079`.
- Current working tree on `arena/667d3d32-noise-layer-adj-minigame`, including the prior
  uncommitted WebGPU changes. This is **not** the branch HEAD `8b090b5` by itself.
- Fetch only: no merge, checkout, reset or replacement of the current implementation.

## Findings

| Area | Fetched implementation | Current working tree |
| --- | --- | --- |
| Simulation and scheduling | `world.js`, `app.js` unchanged from current tree | Same offsets, speeds, pause and frame-loop logic |
| Per-draw parameters | Every `setCompose` writes offset 0 of the same GPU buffer; command buffer is submitted after all writes | Distinct aligned slots and dynamic offsets per layer/shadow draw |
| Effect on motion | Earlier layer transforms are overwritten by the final front-layer settings; independent relative motion is lost | Each layer keeps its own offset, scale, opacity, blend and shadow settings |
| Mips/copies | Encoder copies and aligned mip uniforms; sampled box-average mip shader | Encoder copies and exact 2x2 parent `textureLoad`; no mip uniform needed |
| Match | Native encoded `r8unorm` average; extended output decodes into the canvas directly | Native encoded average, linear intermediate, one output encoding; prior CPU match parity test passed within 1 byte |
| PNG | Retains async snapshot, readback targets and save support | GPU export deferred separately; CPU save/open and GPU import active |
| Coverage gap | Offscreen/static checks did not establish independent animated transforms | Previous checks also omitted a spatially varying independent-motion fixture; added here |

The repeated queue writes do **not** occur between GPU draws merely because JavaScript
calls them between draw-encoding calls. The submitted draws see the last written values
at that buffer address. This affects more than offsets: shadow mode, fade, opacity, scale
and blend can also become the final draw's settings. Moving the front layer can move the
whole stack together, so a generic “some pixels changed” test is insufficient.

No simulation/renderer runtime change was made in this comparison: the current tree's
per-draw slot fix was already present. A complete freeze of this current tree was not
reproduced; the user's exact preset/renderer/browser remains an open reproduction detail.

## Reproduction and numeric evidence

`tests/webgpu-motion-browser.cjs` draws a red X-pattern back layer and a half-covered green
Y-pattern front layer. With no texture regeneration, it moves the back and front separately,
then wraps a full period. It samples linear float scene pixels, not a mocked canvas.

| Pose at sample (8px, 8px) | Expected R,G | Fetched R,G | Current R,G |
| --- | --- | --- | --- |
| Initial | 0.498, 0.502 | 0.498, 0.502 | 0.498, 0.502 |
| Only back X += 32px | 0, 0.502 | **0.498, 0.502 — fails** | 0, 0.502 |
| Only front Y += 32px | 0.498, 0 | 0.498, 0 | 0.498, 0 |
| Front wraps to 64px | Initial | Initial | Initial |

- Chromium 133.0.6943.0 / SwiftShader, real WebGPU command execution and readback.
- Current tree passes at DPR 1 and 2, with zero captured GPU/page errors.
- Actual app RAF loop, Classic preset: mean red-byte image change 40.654/255 at DPR 1 and
  55.151/255 at DPR 2 during the moving interval; paused change exactly 0; offsets hold.
  Different frame counts make the moving deltas non-comparable performance metrics.
- Targeted Node regressions: 7/7 `tests/webgpu.test.js`, including independent cached-layer
  transforms and shadow offsets over three rendered frames, without re-uploading tiles.
- Software rendering evidence does not prove hardware-specific behavior or physical HDR.

## Running the comparison

Serve the repository on port 8000. The browser runner accepts `WEBGPU_URL`, `CHROMIUM_PATH`,
`CHROMIUM_ARGS` (JSON array) and `TEST_DPR` (1 or 2). Optional local Playwright dependencies
are not part of the runtime or a build step.

```sh
git show 5cc7f908f745be1dfa841881abc0389002856079:renderer-wgpu.js > /tmp/renderer-5cc7f90.js
node tests/webgpu-motion-browser.cjs
TEST_DPR=2 node tests/webgpu-motion-browser.cjs
RENDERER_PATH=/tmp/renderer-5cc7f90.js node tests/webgpu-motion-browser.cjs
```

The last command substitutes only the fetched renderer through Playwright routing and
must fail the back-layer motion assertion. It does not modify repository files or switch
branches. Use matching browser/SwiftShader libraries and the launch recipe in findings.
