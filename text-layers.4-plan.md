# text-layers.4 — Phase 4: complementary text carried by solid layers

## Goal

Add a third mode, **Layer text**, separate from Playground and the existing correlation
Match. Letters are assembled from complementary fragments on several solid noise layers.
Wrong direction causes relative drift; wrong phase shifts fragments and changes which deep
pieces appear through upper holes. Better alignment progressively assembles readable text.

The mode has two settings variants:

- **Manual phase** (default): steer direction to stop drift, then drag/nudge layer phase.
- **Auto phase**: steer direction; correct headings gradually pull physical layer positions
  into register, while wrong headings allow fragments to drift apart.

Both variants use the same puzzle, texture fragments and compositor. No score-controlled
text opacity, hidden full-word overlay, or correlation-only shortcut is permitted.

## Deliberately bounded first version

Use three layers with the same repeating screen period and scale, independent alpha-hole
patterns and different secret headings. Fixed common scale avoids an unbounded alignment
problem between incommensurate repeating grids. No free scale editing or painting in this
mode initially; Playground remains the general editor. New puzzles can choose 2–4 layers
later after the three-layer construction proves readable.

Use broad strokes and medium/large holes instead of single-pixel rain. Start with short
words and one line; multi-line layout is independent [editor ergonomics](arch.1-ergo-plan.md).
The displayed field contains repeating copies, with glyph margins at every tile seam.
No true holography, optical reconstruction, or inverse-rendering optimization is required.

## Construction at the solved pose

1. Rasterize an antialiased text mask M with the shared `text-mask.js` owner, using the same
   font metrics on CPU and GPU. Generate seeded layer materials with nearly binary alpha
   solids and narrow antialiased boundaries.
2. At a common target origin, sample each layer's solid/transparent pattern. For every
   glyph pixel, find the **frontmost solid layer whose upper layers are clear**. Assign the
   text pixel to that owner only. Use conservative thresholds (owner alpha >= 0.9; upper
   alpha <= 0.05) so a fragment is genuinely carried by a surface, not printed in a hole.
   Pixels near ambiguous boundaries may be omitted, not filled by a floating overlay.
3. Bake each fragment into that layer's material/color tile in local coordinates, modulated
   by fine texture. Keep the layer's alpha unchanged. Choose a common high-contrast ink
   against mid/dark noise so disconnected pieces become readable when assembled.
4. Where all layers have holes, no material can carry text. Measure visible glyph coverage
   and per-depth contributions before accepting a puzzle. Initial gates: >= 85% glyph
   coverage, >= 75% per character, >= 15% of visible glyph area on each of three layers,
   and no layer > 60%. Reject/regenerate with a bounded seed search; if it fails, use a
   deterministic authored window-mask fixture that passes the same gates. Never loop
   indefinitely or silently accept a puzzle readable from one layer alone.
5. Sample small known target-relative shifts and record fragment overlap/letter continuity.
   Tune hole and stroke sizes so the final approach spans tens of CSS pixels, not the
   subpixel cliff of white-noise correlation. Validate visually before expanding controls.

At the target, front fragments occupy solid upper surfaces; deeper fragments fill their
holes. Away from target, both materials and their embedded fragments move, yielding gaps,
displaced strokes and real occlusion. A CPU/GPU overlay of M at screen coordinates would
violate the mode, even if it were clipped to the final composite alpha.

## Geometry and velocity model

Existing playground headings/speeds do not guarantee a stable common registration: layers
have different scales and secret velocities. Give this mode its own DOM-free state and
simulation in `text-layers.js`, not a mutation of the existing playground PLL/readout.

Let C be the common carrier offset, P the common screen period, and q_i the wrapped residual
phase of layer i. Target registration is equal q_i for all layers; a common shift is
visually irrelevant. Draw the entire material
and fragment tile at `C + q_i` using the same transform. Advance C at a fixed modest velocity
V (initially 12 px/s horizontally); wrap it by P. It does not change relative alignment.

For player heading theta_i and secret heading theta*_i, define residual velocity

`r_i = gain * (unit(theta_i) - unit(theta*_i))`, initially gain = 24 CSS px/s.

Advance `q_i += r_i * dt` in Manual phase. Correct headings give zero residual drift and
preserve alignment. Heading changes translate the physical layer; they do not rotate glyphs
or independently slide text over its surface. Explain that arrows control motion, not a
literal rotation of the sheet. Measure phase relative to the deepest reference layer
(q_ref), not an invisible absolute origin: a common translation must not count as error.

Use shortest wrapped error for phase correction and meters. New puzzles start with bounded
residual shifts (roughly 0.03–0.12 P, away from the exact wrap tie) and heading mismatches,
not a random full-tile scramble. Pausing freezes C, q and automatic settling but still
allows manual phase drag and direct settings actions.

## Manual phase controls

Reuse the compass interaction for selecting/steering layers, with clear per-layer active
state. Provide an explicit **Phase** drag pad or modifier-drag on the canvas for the selected
layer plus arrow-key nudge (Shift = fine). A phase drag changes q_i directly and moves the
whole layer/material. It does not shift just the word mask. Keep the controls useful while
paused so players can inspect complementary pieces.

Keep direction and phase feedback separate: relative-drift magnitude answers "will this
hold?", wrapped phase distance answers "is it assembled?". A distance-only meter may guide
without printing the secret or answer. Do not declare solved just because angles match.
A Realign assist sets all q to zero without changing headings; Solve sets headings and q.
Generate, Realign and Solve work while paused and do not rebuild textures unnecessarily.

## Auto phase controls

Compute a continuous capture weight from angular error, not from text visibility. Initial
capture radius is 30 degrees; a smoothstep goes from full capture at 0 to none at the radius.

`dq_i/dt = r_i - k * capture_i * shortestWrapped(q_i - q_ref)`, initially k = 1.5 / second.
The deepest reference layer follows r_ref without attraction. Its heading must also be
matched to avoid a moving phase target; a shared shift of the whole registered stack is valid.

Use stable exponential integration for the attraction term and bounded dt/substeps for
residual drift. Near the correct heading this physically brings layers into register;
wrong headings keep real drift and may still produce accidental partial assemblies.
Use the same spring rule for every material pixel and its text fragment. Do not multiply
fragment brightness/opacity by capture, coherence, phase error or lock score.

Label this variant **Auto phase lock** so attraction is an explicit game rule, not claimed
as passive physical alignment. Switching variants preserves all q, headings and tiles;
Auto does not instantly snap. Manual phase controls may remain available as an assist.
Tune lock time to roughly 1–3 seconds near the final useful phase range, rather than copying
the playground `coh` value. Reject tuning that makes the whole sheet visibly teleport.

## Readability and honest progress

Progress is geometric, not globally monotonic: moving occluders can temporarily hide a
stroke, and direction matching alone cannot guarantee immediate readability in Manual.
The contract is a broad, understandable final approach with persistent fragments, not
that every tiny input must improve every pixel.

Generation uses offline solved-pose visibility to establish a fair puzzle. Runtime rendering
never reads the score. Diagnostics may measure visible assigned-glyph coverage, stroke
registration and per-layer contributions; these do not change opacity or redraw M.
Direction/phase meters and optional selected-layer outlines explain local progress.

Before implementation is expanded, prototype fixed fixtures at target errors of 0, 2, 4,
8, 16 and 32 CSS px along several axes. Keep the design only if humans see a gradual
assembly at normal display scale. If the curve is too abrupt, enlarge strokes/holes or
reduce the starting phase range; do not add a visibility fade. Never claim that correlation
by itself reconstructs a globally recognizable word from every small image region.

## Ownership, integration and persistence

- `text-layers.js`: deterministic puzzle recipe, fragment ownership/baking, coverage gates,
  fallback fixture, target headings, phase state, simulation, generate/realign/solve actions.
  Raw RGBA/mask arrays only; no DOM/GPU access. Node-exported like the existing core.
- `text-mask.js`: shared Canvas2D glyph layout at the renderer/UI boundary, supplied to
  pure construction as bytes. Moving it out of `renderer.js` is a separate pure move.
- `renderer.js` / `renderer-wgpu.js`: draw the already-baked materials back-to-front with
  normal alpha composition. Add `renderTextLayers(state)` to their common contract.
- `ui/text-layer-controls.js`: mode settings, variant selector, selected-layer direction
  and phase controls, drift/phase feedback. Reuse widget builders; do not reach into
  `ui/match-controls.js` internals or repurpose its global match scene.
- `app.js`: third-mode actions, dispatch and loop scheduling; switching modes preserves
  the other two scenes. `main.js` / `index.html`: wire/load the new owners.
- `scene.js`: a new explicit scene version for the new mode/state, with a pure
  previous-version -> new-version migration that supplies default absent settings. Accept
  every supported import version; reject malformed current-version payloads atomically.
  Capture recipe seeds, word/mask-layout version, base material data as needed,
  target/player headings, q, C, phase variant and control settings. Preserve exact masks
  or fragment bytes when needed for cross-platform font reproducibility; do not regenerate
  a saved puzzle with different glyph metrics. Use the existing bounded lossless codec and
  respect the 16 MiB PNG limit before changing live state.

Playground lighting does not affect this mode initially. Fragments use stable material
contrast and obey all alpha occlusion, with no depth fade that makes required deep pieces
unreadably dark. CPU/GPU geometry and readability agree; linear vs encoded color differences
are acceptable here, unlike the encoded-byte cancellation requirement of correlation Match.

## Delivery and acceptance

1. **Construction spike:** deterministic three-layer fixtures, ownership/coverage diagnostics,
   CPU visual study of the error sweep. Stop and revise the construction if text does not
   visibly improve over a broad approach. No full UI work until this passes.
2. **Mode and Manual:** independent state, baked materials on CPU/GPU, common carrier,
   direction/phase controls, pause/generate/realign/solve and honest separate readouts.
3. **Auto:** selectable attraction rule, stable integration and no jumps on switching.
4. **Persistence and polish:** v3 migration/v4 round trips, presets, fallback fixture,
   accessibility/help and browser checks.

GPU PNG export follows the [separate SDR snapshot contract](archive/png-export.1-plan.md); PNG
round trips below run on CPU and WebGPU independently of scene persistence.

Automated tests:

- No fragment outside its owner's solid alpha; no ownership duplication; solved coverage
  and per-depth gates; deterministic bounded generation and fallback; tile seam margins.
- Zero residual velocity at secret headings; q survives Manual heading match; Realign and
  Solve differ; wrapped phase is stable across boundaries and frame rates.
- Auto reduces phase at correct headings, preserves material/fragment registration, never
  changes fragment alpha, and switches variants without resets; pause freezes settling.
- Solid upper pixels occlude deep fragments, holes expose them, and moving a layer moves
  every fragment/occlusion sample together. Render tests use synthetic textures.
- All three modes survive switches and PNG round trips; oversized/malformed payloads leave
  the live scene untouched; v3 fixtures import; CPU fallback can render saved text puzzles.

Manual pass:

- At large error, see stable disconnected letter pieces; approaching target yields wider
  recognizable strokes, then a complete word, without a brightness/opacity ramp.
- Hide one contributing layer in diagnostics: meaningful parts of the solved word vanish.
- Freeze simulation and drag a layer: deep fragments appear/disappear through actual holes.
- Manual: angle match stops drift but does not auto-realign; phase input completes assembly.
- Auto: correct headings smoothly settle the entire sheets; mismatch breaks assembly again.
- Reach a stable readable word without Solve in both variants on CPU and GPU.
- Check resize/DPR, repeat seams, fine input, keyboard controls, pause, switching variants,
  existing correlation Match and Playground, plus save/open after renderer fallback.

Run targeted pure construction/simulation/render tests during development and the full suite
at shared mode/boot/schema integration. Record the error-sweep fixtures and human readability
result; a scalar coverage score alone is not proof that the word reads well.
