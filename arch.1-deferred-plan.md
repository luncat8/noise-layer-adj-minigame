# arch.1-deferred — Unselected rendering and puzzle ideas

These are candidates, not implementation requirements. [Layer text](text-layers.4-plan.md) specifies a separate geometric mode; the existing correlation match remains unchanged.

## Image export

[SDR PNG export](png-export.1-plan.md) and [Ultra HDR JPEG gain-map export](hdr-export.1-plan.md)
are deferred independently of rendering stages 0–2, lighting and layer text. HDR JPEG uses
actual linear radiance and the HDR-gainmap-toys HDR→Save/container design; it is an image,
not an editable scene. CPU PNG save/open remains supported; GPU import remains available.

### Decorative radial ground glow

A radial ground gradient under glow presets, from the palette's deep bg shade to its bright
crest (ergo `bg[1] -> bg[0]`). The usable behind-stack source is specified by
[phase 3 lighting](lighting.3-plan.md); this candidate is only a separate decorative preset.

### Fable shader hidden-word effect

The `carried()` shader reconstruction is dropped from the main path: the correlation-tiles
mechanic is renderer-agnostic and gives CPU/GPU parity. It remains a possible GPU-only
enhancement later (a coherence-driven scramble of the word through layer phase error), but
it would break CPU/GPU parity and is not needed for the mechanic.

### Holographic persistent word (candidate plan match.2)

Goal: the hidden word should not vanish binary at ~1px of desync. It should persist under
large desync and appear gradually, with the whole word encoded in every part of the tile —
the holographic property that each small part carries the whole image.

Suggested approach — multi-band correlation visibility:

- The spectral engine already produces fields with a known power-law spectrum. Encode the
  word mask across spatial-frequency bands: for each octave band b, the lower and upper
  tiles agree on band-b content inside the word and disagree outside.
- An exploratory visibility model (not allowed in phase 4) is: `opacity(dx, dy) = sum_b w_b *
  corr_b(dx, dy)`, where `corr_b` is the band-b correlation and `w_b` weights low bands
  higher. At large desync only the lowest band correlates, leaving a faint, soft ghost of
  the word; as desync shrinks, higher bands lock in and the word sharpens continuously.
- This reuses the existing correlation math (per-band sums over sampled pixels) and the
  spectral engine's bands. Generation cost is a few extra band-limited mask passes; readout
  is a small weighted sum — to be benchmarked rather than assumed negligible.
- Band correlation can broaden the alignment response, but does not by itself give the
  holographic property that every crop reconstructs the entire word. That requires an
  explicit encoding and reconstruction design, with separate evidence.
- Alternative, if a discrete look is preferred: tile the word mask at several offsets across
  the tile so each region carries a copy of the whole word; the word appears at desync
  positions equal to the copy offsets, with contrast growing with the number of overlapping
  copies. Simpler, but stepwise rather than gradual.
- Before promoting this candidate, prototype the multi-band variant first as a node benchmark (band
  correlation cost and the visibility-vs-desync curve), then spec as match.2 with a UI
  toggle comparing it against the binary mechanic.

## Deferred WebGL alternative

Not selected for implementation. Retained as a responsibility sketch, not an HDR
limitation of WebGL: repeating/mipmapped premultiplied layer textures, offsets, scale,
opacity, depth fade, shadow, vignette and two-tile match. A hypothetical
`createGlRenderer(canvas)` returns null if unavailable. WebGPU is the active GPU plan.
