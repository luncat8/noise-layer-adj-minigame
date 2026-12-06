# arch.1-cpu — CPU reference renderer

Canvas2D compositing of the world model:

- Playground: clear to `world.bg`, then back-to-front per-layer depth fade toward `world.bg`,
  soft shadow (`source-atop` blackened tile copy), pattern fill over the viewport, vignette.
- Match: `renderMatch` — lower pattern at (lx, ly), upper pattern at 50% alpha at (ux, uy).
- Textures upload from `l.pix` into reused per-layer canvases only when `dirty`; per-frame
  work is allocation-free.
- This renderer is the reference: every visual decision is made here first.

## Contract

`createRenderer(canvas)` returns `{ render, renderMatch, refreshMatch, wordMask }`. Playground composition is the geometry and alpha reference for [WebGPU](../renderer-webgpu.1-plan.md); its encoded-sRGB blend results are not a linear-HDR color reference. Match retains its encoded-byte 50% average on every renderer.

## Validation

Target renderer smoke tests cover dirty uploads, layer order, scene background clearing and match patterns. Manually check moving/scaled layers, holes, shadows, depth fade and vignette; aligned match must cancel the non-word region to uniform grey.
