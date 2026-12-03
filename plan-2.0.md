# 2.0 — Motion reveals a hidden word

## Goal
Build a small direction-matching puzzle in which a word emerges from the relationship between moving noise textures. Never draw a text overlay with opacity derived from angular error. Keep the phase-1 studio available as an independent art mode.

## First deliverable: a measurable two-layer experiment
Use a 256×256 grayscale white-noise tile and a short, locally rasterized word mask. Fix speed initially (about 16 px/s); randomize the target angle. Match *relative velocity and phase*, not angle alone. One adjustable vector controls the upper tile; the lower tile travels at the target vector.

### Primary construction: half-opacity complementary noise
Let `N` be seeded white noise and `M` the antialiased word mask. The bottom tile is `N`. The top tile is `N` outside the word and `1-N` inside it, blended by `M`, at fixed 50% opacity. At registration, word interiors average to neutral gray while the exterior remains noisy. Away from registration, both regions mix unrelated samples and the word loses coherent variance contrast. Neither texture alone should expose the word statistically.

The word mask is used only when generating the texture. During animation the renderer only translates and composites tiles. No angle-to-alpha mapping, hidden text draw, or extra mask composited over the result is allowed. Generate the mask with a local system sans-serif font, a short word and sufficient margin to fit one tile. Fractional mask coverage may leak at antialiased boundaries: measure it before accepting the construction. If leakage matters, use a binary mask in this experiment.

### Comparison constructions
1. Binary alpha: top tile has only fully open or fully solid pixels. Encode complementary/correlated sample pairs inside/outside the word. Derive the joint pixel probabilities first; reject variants whose individual layers reveal the word.
2. Sparse opaque pixels over transparent alpha: compare densities of 5%, 10% and 20% using the same word, seed, speed and target. Preserve equal marginal color/alpha distributions inside and outside the mask.

These are experiments, not three mandatory shipping modes. Start with half opacity; keep a binary or sparse mode only if measured and visually more legible.

## Velocity and phase contract
Equal velocity preserves an existing relative offset; it cannot repair an incorrect one. Every new scene and Solve restores the registered phase as well as the appropriate velocities. Releasing a vector drag also registers the pair once, providing a fair trial of the candidate direction. Do not continuously snap phase during a drag or at every animation frame. A wrong candidate may briefly reveal the word at release, then decorrelate; the correct candidate retains it. Document this interaction in shipped help as “Set a direction. Release. Look for the word that stays.”

If one-shot phase registration proves too revealing or frustrating, compare a separate explicit “Try direction” button. Do not silently add continuous correction. Initial tests use exact matching and known phases; broader angular tolerance is a later decision based on measurements.

## Experiment gate
Create `experiments/reveal.cjs` and keep decision-bearing JSONL logs only. For fixed seeds and word masks, measure:
- Variance inside/outside an eroded word mask at registration and offsets of 1, 2, 4, 8 and 16 pixels.
- Single-layer mean/variance differences to detect leaks; normalize against mask-shuffled controls.
- Temporal coherence over a 1-second trial at angle errors 0°, 2°, 5°, 10°, 20° and 90°, with equal speeds and identical starting phase.
- Median and worst frame cost at 256 and 512 tiles, on a named browser/viewport; avoid claims about unmeasured devices.

Proceed only if the word is readable over a sustained matched trial, unreadable in either isolated texture, and not persistently readable at 20° error. Numeric variance is evidence, not a replacement for human legibility checks. If the primary construction fails the visual gate, compare the two alpha alternatives before building scoring or game UI.

## Shipping slice
- `reveal.js` owns pair construction, seed, word mask, target vector, starting phase and reveal experiments. Do not put puzzle state in the studio controls or general renderer.
- `puzzle.js` owns scene generation, candidate vector, Try/release behavior, Solve and mode switching. Keep normal art-layer settings unchanged when returning from puzzle mode. Puzzle scenes use zero global depth dimming so the half-opacity noise cancellation remains exact.
- Generate Scene chooses a seed, short word and target angle; defaults to the tested good preset. Do not promise every random word/seed is equally legible; curate combinations using the experiment gate.
- Solve sets target velocity and registered phase, then resumes. Make solved state explicit without drawing the hidden word separately.
- Keep the interaction minimal: Generate Scene, one vector, trial registration and Solve. No timer, leaderboard, URL sharing or PNG metadata in this phase.

## Acceptance and manual pass
- Node tests cover seeded paired samples, equal marginal distributions, mask fit, modular angle arithmetic and phase registration.
- Browser tests compare generated pixels at matched/mismatched states; assert no text draw occurs in the animation path. Verify Solve from an arbitrary phase, pause/resume, resize, both motion directions and all retained presets.
- Human pass: identify the word without inspecting a solution, try target 12° with candidates 12°/20°/35°, check transient versus sustained readability, and ensure a static screenshot of either isolated layer does not reveal it.
- Respect reduced motion: start paused and require explicit play/trial. Check keyboard and touch controls; ensure game status has an accessible text alternative without prematurely disclosing the word.

## Next
After the reveal gate and minimal game pass, implement scene serialization before PNG packaging. No scoring work until the underlying illusion is convincing.
