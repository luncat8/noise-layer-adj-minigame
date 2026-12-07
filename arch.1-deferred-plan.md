# arch.1-deferred — Deferred rendering and puzzle candidates

Scene files and ordinary image import are specified in the [implemented scene-file contract](archive/scene-file.1-plan.md).

## Deferred rendering and puzzle candidates

These are candidates, not implementation requirements. [Layer text](text-layers.4-plan.md)
specifies a separate geometric mode; the existing correlation match remains unchanged.

### Decorative radial ground glow

A radial ground gradient under glow presets, from the palette's deep bg shade to its bright
crest (ergo `bg[1] -> bg[0]`). The usable behind-stack source is specified by
[phase 3 lighting](lighting.3-plan.md); this candidate is only a separate decorative preset.

### Fable shader hidden-word effect

The `carried()` shader reconstruction is dropped from the main path: the correlation-tiles
mechanic is renderer-agnostic and gives CPU/GPU parity. It remains a possible GPU-only
enhancement later (a coherence-driven scramble of the word through layer phase error), but
it would break CPU/GPU parity and is not needed for the mechanic.

### Shadow-filling bounce (candidate lighting.7)

The implemented one-bounce gather (`lighting.5-plan.md`) reuses direct-diffuse buffers and
caps added indirect radiance per channel by the receiver's **own** direct diffuse radiance.
That cap keeps silhouettes leak-free, but a receiver whose direct diffuse is zero — every
source occluded — also receives zero bounce, so reflected light can never lift a shadow.

Candidate model: keep the gather and its coverage-weighted upsampling, and replace the cap
with a separately bounded budget that survives occlusion.

- Store or evaluate an unoccluded direct-diffuse estimate per reduced-resolution receiver
  sample: the same source set and BRDF with visibility forced to 1. Either a second
  `rgba16float` plane array (one extra plane pass per frame) or an analytic per-source
  falloff sum that skips the segment tests.
- Cap the gathered term by `SURFACE_BOUNCE_BUDGET * albedo / pi * unoccludedIncident` with
  `0 < SURFACE_BOUNCE_BUDGET <= 1`. A shadowed receiver still has unoccluded incident, so it
  brightens, while the bound keeps one bounce below its own would-be direct light.
- Gathered radiance is already the neighbours' direct-only outgoing radiance times
  inverse-square, both-cosine and segment weights; with the unoccluded cap the added
  radiance cannot exceed the direct pass anywhere, so the frame stays energy bounded
  without a per-frame global normalization.
- Cost and evidence: one extra reduced-resolution target and one more plane pass, or a small
  analytic sum; benchmark bounce off / capped / shadow-filling in a cavity fixture on CPU and
  WebGPU, and keep the existing `bounce unavailable` fallback. Promote to `lighting.7` only
  after the cavity test shows a shadow lifting without a silhouette leak and the benchmark
  stays inside the direct budget from `lighting.5-plan.md`.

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
