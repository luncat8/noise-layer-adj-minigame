## What was wrong

Measured on a circular-hole fixture before the fix:

- **Width 1–2px gave no rim at all on soft feathered edges** — the old narrow test (`center > ring blur`) returned edge 0 at the first covered pixel, so the brightest-looking setting was effectively broken.
- **Facing was weak and effectively inverted at narrow widths** (across/under ≈ 0.55× at width 1, only 3.4× at width 4) — the 0.3–1.0 facing range plus transmission term washed the angle out.
- **Cost was already bad**: CPU frame 62 ms at width 4 vs 4.4 ms rim-off (14×), because every covered sample paid 16–40 taps with no early-out. The other agent's 3723e06 fixed the look but kept ~48 taps/sample on *all* fragments and sampled alpha at plane LOD, hence slow + soft.

## The new probe (CPU + WGSL mirror, no new passes/textures/storage)

1. **Trigger** — GPU: one coarse-mip tap (texel ≈ 2× rim width); CPU: cardinal taps at width/4, /2, width. Interiors far from a border exit here (1 tap GPU / ≤12 cheap texel taps CPU).
2. **March** — only band samples march: one ray along the deficit-weighted outward normal, steps of `clamp(width/8, 0.25–1.5px)`, interpolating the alpha-0.5 crossing for an exact border distance `D`. Near the border, a 1px bilinear gradient replaces the estimate with the true contour normal.
3. **Profile** — exactly your spec: flat constant-bright plateau for `D ≤ 2px` (so ≤2px widths are constant, modulated only by texture/incident light), then `((width−D)/(width−2))^1.5` falloff to 0 at the set width. A `1 + 0.55·exp(−D/0.9px)` core sits on top, so the first pixel is ~1.3× the plateau at *every* width.
4. **Angle** — additive rim term (independent of transmission and sheet cosine, tint lifted toward white so dark sheets still glow): `4.5 · rim · edge · facing`, facing = `0.06 + 0.94·clamp(cos(normal, light)/0.5)` — full within 60° of the normal, dim silhouette on the far wall.

Leftovers removed: 8-ray ring offsets, constant-width binary test, 0.7 directional factor, and a stale-edge leak (per-plane edge fields now clear on uncovered samples — that alone caused 15 phantom mask hits inside holes).

## Results (`experiments/rim-sweep.cjs`, log in `archive/logs/lighting.11-rim-sweep.log`)

| metric | before | after |
|---|---|---|
| first-pixel edge, width 1–2 | 0.00 | 1.55 |
| facing across/under (0°) | 0.012 / 0.022 | 20.5 / 1.06 |
| CPU frame, hole fixture w4 | 62 ms | 10 ms |
| CPU frame, amber-glass w4 / w24 | 202 / 198 ms | 70 / 86 ms (rim-off ~46–57) |

Validation: full suite 133/133; `tests/surface-browser.cjs` passes on real WebGPU (SwiftShader) — rim edge reads 10.6 linear HDR vs 0 flat, CPU/GPU parity within tolerance. I also rendered both rim presets on GPU at widths 1/4/24: smooth continuous contours (no stipple like the CPU reference), white-hot first pixels, wide bands fading inward with the lobe following the cursor.

**To try it:** load a "Rim · …" preset, Surface mode, Rim = 1, Backlight = 0, then sweep Rim width 1 → 24 and move the cursor light behind a layer.

**Next step suggestion:** manual DPR 1/2 + extended-range display pass on both rim presets to confirm first-pixel heat in HDR presentation (software WebGPU can't validate that), then `text-layers.4-plan.md` per the workstream.