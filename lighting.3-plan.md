# lighting.3 — Phase 3: light sources behind and inside the layer stack

## Goal

Make light visible through actual alpha holes, with three independent checkboxes:

- **Dim scene light** — darken ambient/background and ordinary surface color.
- **Background light** — enable an emitter underneath every layer.
- **Deepest-layer light** — enable an emitter carried by the deepest visible layer.

Defaults are all off, preserving existing scenes. Both sources may be enabled together.
This is a 2D emissive compositing effect, not a volumetric or physically based lighting
simulation. It depends on [WebGPU composition](renderer-webgpu.1-plan.md); a simpler SDR
CPU version preserves source placement, alpha occlusion and the three controls.

## Source placement

The background emitter is a broad, warm radial source centered in the viewport, fixed in
screen space as layers move. Radius scales with the viewport's shorter dimension. It lives
above the background color but below every layer.

The attached emitter is an emissive patch on the deepest visible layer's solid pixels,
not a screen-space overlay. Its center is stored in normalized tile coordinates (default
0.5, 0.5); it uses that layer's offset, scale and repeat period. It therefore moves and wraps
exactly with the material. The source is clipped by the carrier alpha and opacity and is
composited at the carrier's depth, after its surface color. Upper layers occlude it normally.
It need not shine through its own carrier; it shines through the holes of layers above.

Choose a solid anchor deterministically at scene preparation if the default is inside a
hole; an entirely transparent carrier emits nothing. "Deepest" means the last visible
layer in world order. Hiding/removing it reattaches to the new deepest visible layer;
no visible layers means only the background source remains. A change of carrier may jump
position; it must not silently remain attached to a removed layer. Initial scope has no
source drag handles, point shadows, bloom or light shafts.

## Ambient dimming and depth-independent emission

Use separate color accumulators for non-emissive surfaces B and emission E, plus a shared
coverage/occlusion policy. Ambient dim uses a fixed initial factor 0.2 on B/background only.
It does not change layer opacity, holes, source intensity, puzzle state or motion.

For each visible layer, deep-to-front:

1. Apply existing depth fade toward the dimmed background to B, never to E.
2. Apply the ordinary layer's color/blend and ambient factor to B.
3. Attenuate E by `1 - alpha * opacity` for that layer's material.
4. At the carrier depth only, add its clipped emission after that attenuation.

Initialize E with the background emitter. Compose `B + E` before the single presentation
pass. Fixed-offset decorative shadows and the vignette may affect B but not E. Physical
attenuation is deliberately replaced by alpha occlusion; the light must not disappear just
because it is deep in the stack. Start with fixed emitter radiance above 1 in linear units
(e.g. peak 4), tune against the HDR/SDR acceptance scenes, and keep it finite/bounded.

For light occlusion, material alpha counts even when its artistic blend is screen/add.
Those blend modes have no physical transmission model; defining this rule avoids bright
emitters leaking through opaque upper layers. It also means this simplified light can be
blocked by an opaque black screen-blended pixel. No alpha means full transmission; fully
opaque normal material means none. For a background light through N layers:

`E_visible = E_source * product_i(1 - alpha_i * opacity_i)`.

Use each layer's actual animated, scaled, filtered alpha sample, including brush edits.
Antialiased holes transmit continuously. Sampling a radial shape alone, drawing light
above the stack or reducing light by the ordinary depth fade does not satisfy the design.
If the scene has few overlapping holes, little background light is expected; include a
purpose-built open-window preset to make the controls demonstrable.

## CPU and GPU paths

GPU: keep B and E in paired ping-pong `rgba16float` targets (or MRT attachments) with cached
bind groups. A pass reads the previous pair and writes the next pair without read/write
aliasing. Reuse layer alpha samples. Add both sources in linear radiance; final HDR/SDR
presentation follows the WebGPU plan. No full-resolution buffer per layer is needed.

CPU: maintain reusable surface and emission canvases. For E, start with a cached radial
source, mask upper materials with `destination-out` using their actual tile transforms,
then insert attached emission at its depth. Keep depth fade and ambient dim on the surface
canvas only. Composite E additively at the end. This SDR approximation may clip highlights;
it must still agree on where light passes and how it moves. Existing behavior is unchanged
when all switches are off. Source caches are invalidated by palette/size/carrier edits,
not regenerated for every motion frame.

## State, UI and persistence

- `world.js`: owns a plain `lighting` value with the three booleans, plus fixed/default
  source style parameters if exposed later. Renderers own all gradients, textures and caches.
- `ui/panel.js`: owns a Lighting group with independent checkboxes. Label the attached
  source as deepest **visible** layer. Changes apply while paused without rebuilding noise.
- `renderer.js`, `renderer-wgpu.js`: own their drawing paths.
- `scene.js`: captures/validates lighting; absent settings in existing v3 scenes default
  to all off. Treat this as an additive optional field, not a new incompatible schema.
- `presets.js`: provides an open-window lighting demonstration without changing the
  untouched mode or pause state. Presets state their lighting settings explicitly.

Correlation match ignores these settings. Layer-text mode initially has its own stable
contrast palette; do not apply playground lighting to it implicitly. Save/open and preset
loads remain atomic; malformed light settings cannot partly replace a live world.

## Delivery and validation

1. Land lighting state, defaults, validation and controls without visual changes when off.
2. Implement CPU placement/occlusion, then GPU radiance and native HDR/SDR presentation.
3. Add the demonstration preset and scene/CPU PNG round-trip coverage.

GPU PNG export follows the [separate SDR snapshot contract](archive/png-export.1-plan.md).

Tests: independent boolean combinations; missing/default and malformed scene fields;
source reattachment; fixed-screen vs carrier transforms; alpha 0/0.5/1 transmission and
multi-layer products; depth fade and ambient dim leave E unchanged; alpha/opacity still
occlude E; source clipped to carrier solids; paused controls and preset/PNG restoration.
Use synthetic RGBA tiles so expected transmission is numeric, not a screenshot guess.

Manual pass:

- Toggle each checkbox alone and in all combinations; off matches the original composition.
- Dim scene, open holes and see both sources clearly; increase depth fade without dimming E.
- Close an upper hole with the brush: light disappears exactly there. Erase it: light returns.
- Background source stays fixed; attached source tracks carrier motion, scaling and wrapping.
- Hide/remove/reorder the deepest visible layer and check reattachment, including all hidden.
- HDR source is above reference white and retains color; SDR is compressed/clipped but visible.
- Resize/DPR, pause, mode changes and save/open preserve placement/settings without GPU errors.

Run targeted state/render tests per leaf change; shared scene/app/boot changes require the
full suite. Record actual browser/HDR display coverage rather than claiming native HDR
from a float readback alone.
