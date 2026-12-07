## The core math needs fixing before implementation

The architecture is sound: SDF shading, shared pipelines, and a single new owner module. But the edge formulas don't agree with each other. As written, the normal and the height come from different profiles, so the bevel would shade inconsistently. Fix these first, then tighten the validation.

---

## Inconsistencies to resolve

| Area | Problem in the plan | Suggested fix |
|---|---|---|
| Wall height | The model says the wall spans from `z` to `z + T`, with `T = 2B / minDim`. The edge profiles, however, only reach `z + B / minDim`, so the wall stops at half thickness. | Define one profile that spans the full `T`, or state that the band covers only the front half and the back half is mirrored. |
| `minDim` | Used in `T` and in the profile heights but never defined. | Define it as the smaller layer dimension in CSS px at the current period, or the smaller viewport dimension, and say which. |
| Chamfer normal vs. height | `theta` is linear in `u`, and `z` is linear in `u`. A linear height means a constant slope, so the normal cannot rotate linearly in angle. The two disagree. | Define the height `h(s)` first, then derive the normal as the normalized gradient of `h`. |
| Rounded normal vs. height | `N = n·sqrt(1-u²) + (0,0,-1)·u` is a circle in normal space, but `z = B(1-u)` is a line in height space. Those are not the same curve. | Use a real quarter or half circle, `h(s) = B - sqrt(B² - (B - s)²)` (or similar), and derive the normal from its gradient. |
| Flat wall | The flat wall sits at `planeZ + B / minDim`, which is above the front face, yet the front face is at `planeZ`. A sharp wall should connect front to back with no offset band. | Make flat a vertical wall spanning the full `T`, with the front face at `planeZ` across all of `s ≥ 0`. |
| Receiver threshold | The wall has `NdotV = 0` and is called a receiver with diffuse-only lighting. The shading section then says `NdotV <= 0` samples are not receivers. | Use `NdotV < 0` (strictly back-facing) as the cull, and state that `NdotV = 0` is a valid grazing receiver. |
| Rim in solid mode | The plan says `rim` is forced to `0`, yet the presets set `rim 0` as well. | Drop the rim recipe from the presets, or keep it, but explain that the forced zero makes the setting redundant. |

---

## Missing specifications

### Profile construction

- Write each profile as a height function `h(u)` with `u = s / B`, then derive `N` from it. Then add a unit test that checks `N ∝ (-h'(s) · n, 1)` numerically at many samples. This catches the mismatch above automatically.
- Specify how the band is anti-aliased. At `s = 0` the wall creates a hard silhouette against the alpha edge, and the thin sheet already has an alpha-coverage edge. Decide whether coverage uses the same SDF-based ramp.

### Self-shadowing

- A single SDF sample at the projected point ignores the occluder's height. A front face at `z` and a wall at `z + T` do not cast the same shadow. Use a short height-aware march (a few steps along the light ray, comparing the ray's `z` with the local height from the profile) and state the step count and cost.

### Mips and the SDF texture

- Box-filtering a signed distance field moves the zero contour. The plan says the SDF uses "box-filtered mips via the existing mip shader," which would corrupt the band near the edge. Either sample only LOD 0 for the SDF, or recompute min/max or distance-based mips. Choose one explicitly.
- The clamp to `±32` px works for `B ≤ 24`, but the self-shadow march may need samples beyond that. Confirm the clamp covers the march range.

### Period changes

- The plan says `s` is in "CSS px at the layer's current period," but a period change alters the texel-to-px ratio. Say whether a period change marks the SDF dirty and rebuilds it, or whether the shader rescales. The CPU and GPU must use the same rule.

### Transmission and backlight

- The plan says solid receivers are lit from behind "only through transmission," but the transmission term is not defined for solids. Specify whether it reuses the thin-sheet transmission, scales by thickness, or uses the wall normal. Without this, backlit solids will look different on CPU and GPU.

### Energy

- The plan says no energy cap is added because `NdotL ≤ 1`. That bounds each lobe, not the total. Under extended-range output, the bevel can still exceed the thin sheet's energy. Add a check that the total reflected energy of a bevel band stays within a set ratio of the thin sheet's energy for the same light.

### UI behavior

- When `thickness > 0`, the Rim slider does nothing. Say whether it is hidden, disabled, or greyed with a tooltip, so users are not confused.
- `Flat` with thickness shows no visible band, only shadows. Consider whether it should be labeled as "shadow-only" or whether it should be treated as a thin sheet.

---

## Validation gaps

The validation section has the right categories but lacks pass/fail thresholds. Add these:

- **Normal consistency:** `|N| - 1 < 1e-5` for all band samples, and the profile-derived normal matches the gradient normal within a stated angle (for example, 0.5°).
- **Height consistency:** the height gradient matches the normal within the same tolerance.
- **Distance field:** the derived SDF matches the analytic distance for a circle within a stated pixel error (for example, 0.25 px) at `B` and beyond.
- **Thin-sheet identity:** `thickness = 0` produces zero difference (not just "byte-identical" in the vague sense) against the current Surface frame, on CPU and WGSL.
- **Cost:** `cpu_frame_ms` per profile should have a stated budget relative to the rim probe at the same band width, not just "within budget."
- **Sweep fixtures:** the sweep should report the same metrics on stripe and circle fixtures so results can be compared across geometries.

---

## Suggested order of work

1. Write the profile functions `h(u)` for all three edges and the consistency test. Nothing else should start until this passes.
2. Implement the wrapped distance transform and the generator-field hook, with the analytic-distance tests.
3. Add the CPU shading path and run the thin-sheet identity test.
4. Add the WGSL mirror and the SDF texture, with the mip decision settled first.
5. Add self-shadowing, transmission, and the energy check.
6. Add schema v6, presets, and UI last, since they depend on the earlier layers working.

Would you like me to rewrite the Model and Shading sections with the corrected profile math and the explicit thresholds?