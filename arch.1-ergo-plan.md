# arch.1-ergo — Deferred editor ergonomics

Deferred independently of the rendering phases.

Ported for the workflow value, not the noise math (the spectral engine supersedes ergo's
fbm):

- **A/B crossfade transitions**: a layer carries `a` and `b` textures plus `fade` (0..1).
  A "next texture" action generates a new B from the current gen parameters with a fresh
  seed and sets `fade` to 1; the renderer blends a and b by fade through a cached composite
  invalidated when a, b or fade change (same pattern as ergo's `tileFor`). Crossfade is a
  change-time blend, not a per-frame animation.
- **Editor undo**: the panel brush keeps a history stack (up to 14 ImageData states per
  slot), an Undo button and Ctrl+Z.
- **Multi-line hidden text**: the word input accepts newlines; `wordMask` renders centered
  lines with a margin.

Skipped from ergo: its noise kinds and fbm math (superseded), the card/resonance GUI, the
modal editor structure, the blend-mode stack, and the gaussian `layerMatch`/`sceneSignal`
model (the PLL coherence model is cleaner).

## Validation

Targeted tests cover undo limits and exact restoration, crossfade endpoints/cache invalidation, and multi-line masks with seam margins. Manually exercise each action while paused and running. These features do not gate [lighting](lighting.3-plan.md) or [layer text](text-layers.4-plan.md).
