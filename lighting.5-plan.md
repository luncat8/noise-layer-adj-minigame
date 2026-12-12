# lighting.5 — Receiver-based surface lighting

## Goal and boundary

Provide two explicit playground lighting modes in the standalone Light panel:
**Emission** (the existing stylized composition) and **Surface** (receiver-based lighting).
Surface mode makes actual layer material respond to source position, distance, occlusion,
diffuse scattering and specular reflection. Match rendering remains unchanged. This is a
2.5D parallel-plane model, not a path tracer or a promise of mirror-image reflections.
Existing scenes default to Emission; selecting Surface must not rewrite their materials.
The current projected-emission shadow correction is independent of this design.

## Geometry and units

- Reuse stack depth: layer index i has z = i + 0.5, background z = n + 0.5,
  positive z away from the camera, camera-facing normal N = (0, 0, -1).
- Convert normalized source x/y into CSS-pixel positions, then divide both screen axes
  by min(viewportWidth, viewportHeight). Convert stack depth using an explicit positive
  `depthScale` in those same world units. DPR changes sampling only, never geometry.
- Each repeated tile is a flat receiver, with the existing origin, scale and wrapping.
  Alpha times layer opacity is geometric coverage, independent of normal/screen/add blend.
  A texture update, motion, hide, reorder or opacity edit affects all light and shadow passes.
- Dynamic lights have position, linear RGB radiance, intensity, a visible `radius` and a
  finite `sourceRadius` for receiver lighting. If omitted, `sourceRadius` defaults to `radius`.
  Clamp their effective z to [0, n] at use without rewriting saved source coordinates.
- Background light is a source behind the stack, not an ambient term. The deepest-layer
  emitter is a coverage-masked area source and excludes its own receiver from shadow tests.
  It uses a bounded, fixed sample pattern in the first implementation.

## Direct surface response

At each covered receiver sample P, evaluate each source independently:

1. L = normalize(source - P); distance falloff = 1 / (distance² + sourceRadius²).
   Normalize intensity to a documented reference distance, avoiding a singularity.
2. Trace visibility only through planes strictly between P and the source. For caster c,
   t = (zC - zReceiver) / (zSource - zReceiver), Q = P + t * (source - P).
   Sample the caster's wrapped alpha at Q using its own origin and period;
   T *= 1 - alpha(Q) * opacity. Skip hidden/zero-opacity casters and both endpoints.
   Coplanar lights have no intervening planes; finite radius keeps evaluation bounded.
3. Diffuse term is albedo / pi * max(dot(N, L), 0) * incidentRadiance * T.
   Describe this as diffuse scattering in the UI, not a post-composite glow or blur.
4. Specular reflection uses a bounded GGX microfacet BRDF with Schlick Fresnel,
   Smith masking and roughness >= 0.08. V is camera-facing for the orthographic view.
   Default dielectric F0 = 0.04; metallic defaults to zero. Reduce diffuse by Fresnel
   and metallic weight so the same incident energy is not counted twice.
5. A light behind a one-sided sheet does not illuminate its front. An optional two-sided
   thin-sheet material exposes a separate bounded transmission/backlight coefficient;
   never flip normals silently or treat every back source as front-side diffuse.
   [lighting.6](lighting.6-plan.md) shapes that coefficient into a bounded coverage-edge rim.

Keep ambient as a separately controlled, low-intensity linear term. With ambient and all
sources off, covered non-emissive receivers are black. Texture colors are decoded to
linear albedo; coverage is not gamma-decoded. Compute straight surface radiance first,
then premultiply by coverage once for front-to-back/deep-to-front visibility composition.
Tone mapping/SDR encoding happens only at final presentation/export.

## Diffusion and reflected light

- **Soft shadows:** approximate finite source area with 1/4/8 deterministic disk samples
  (quality low/medium/high). The low tap is the centre; medium uses four cardinal taps at
  `0.5`, and high adds four diagonal taps at `0.5`. The sets are symmetric and shared by
  the CPU reference and WGSL; the first `SURFACE_DISK_SAMPLES[quality]` points are averaged.
  Source visibility and distance falloff are averaged before one BRDF evaluation at the
  centre; no temporal random flicker while paused. Softness scales `sourceRadius × softness`,
  defaults to `0.02` and ranges to `0.04`; 0 keeps the exact hard point model. See
  [lighting.12](lighting.12-plan.md) for preset migration and cursor hover controls.
- **Reflected highlight:** ship direct specular reflection with diffuse shading first;
  roughness broadens highlights and lowers their peak without adding energy.
- **One-bounce diffuse reflection:** store direct-only outgoing diffuse radiance per
  visible receiver and the background in `rgba16float` plane buffers at 1/4 resolution.
  Gather eight deterministic disk points on every other plane with inverse-square,
  both-cosine and segment-visibility weights. The same plane and empty texels contribute
  nothing; buffers never contain a previous frame's bounce. Coverage-premultiplied bilinear
  upsampling weights by interpolated coverage to avoid silhouette leaks. The receiving
  surface's added indirect radiance is capped per channel by its direct diffuse radiance.
  CPU and WebGPU share the layout and sample pattern. Optional targets exist only while
  Bounce is enabled; unsupported devices keep direct shading and report `bounce unavailable`.
- Mirror reflections, inter-layer refraction, volumetric scattering, normal maps and
  recursive bounces are outside the first implementation.

## Rendering architecture and performance

- `lighting.js`: retain emission geometry helpers; share DOM-free receiver/segment math
  and strict settings validation. Put BRDF reference calculations in a dedicated
  `surface-lighting.js` owner if their size would crowd dynamic-light state.
- `renderer-wgpu.js`: a separate Surface pipeline shades receiver coverage/albedo, traces
  source segments against a bounded layer texture array, and composes lit receivers.
  Never punch the shared emission accumulator to implement receiver shadows. Keep source
  sprites as a separate visibility-occluded emissive effect, not a substitute for shading.
- `renderer.js`: CPU correctness reference with the same geometry and linear lighting at
  reduced resolution; explicit quality status, no silent switch back to Emission.
- Allocate per-plane targets, light buffers and sample patterns at setup/resize/config
  change, not each frame. Reuse upload caches; bound work by `MAX_LAYERS`, `MAX_LIGHTS + 1` and
  the selected source samples. Optional indirect buffers exist only while enabled.
- Benchmark 800×400 and 1920×1080 physical pixels, 2/4 layers, 1/6 lights, stationary
  and moving tiles, with bounce off/on. Initial target: direct Surface <= 16.7 ms/frame at
  800×400 for the worst direct base-matrix case on the measured reference adapter; report
  adapter, DPR, CPU/GPU times and quality. The limits are six layers, eight placed lights
  and one session cursor, not the benchmark matrix. Test all low/medium/high qualities at hard
  and soft endpoints in a 4-layer, 1-light stationary 800×400 sweep, bounce off/on.
  `run_surface-smoke.py` serves the COI/COEP page `surface-smoke.html`, which measures real
  browser hardware and automatically saves machine-format logs and screenshots under
  `archive/logs/`; copied, downloaded and saved logs contain the same evidence path. Record
  raw image-difference metrics and save separately labelled ×8 diagnostic images so subtle
  one-bounce changes can be inspected without altering the off/on screenshots. Reduce lighting
  resolution or source samples explicitly when over
  budget, not physical distance or coverage rules.

## Controls and persistence

The Light panel owns mode, ambient, depth scale, source softness, quality and indirect
strength. The Editor owns per-layer roughness, metallic, emissive color/strength and
optional thin-sheet transmission. Tooltips distinguish diffusion, highlights and bounce.
Keep existing staged source-off behavior; its snapshot includes any new ambient state.

Extend the scene schema with a new version that accepts the existing v3 format and uses
Emission plus default dielectric materials when those fields are absent. Persist world
lights (bounded count, normalized x/y, finite depth/intensity/colour, `radius` and optional
`sourceRadius` each in `0.02–2`), lighting settings and material fields. The cursor light remains a session tool. Reject invalid
settings before atomic scene replacement; image import preserves material settings.
Save PNG pixels use the active renderer mode and metadata restores the same appearance;
HDR export remains independent. Add explicit bounds and round-trip tests before release.

## Delivery gates

1. **Reference and schema:** analytical diffuse/specular/segment functions, bounded settings,
   material defaults, versioned save/load, mode control; no existing emission output changes.
   Delivered.
2. **Direct Surface:** CPU reference plus WebGPU direct diffuse/specular and per-source
   hard visibility, including background/carrier source semantics. Keep mode opt-in.
   Delivered.
3. **Diffusion:** finite-source sampling, quality controls, performance evidence and
   CPU/GPU comparison fixtures. No indirect illumination required to ship this gate.
   Delivered: deterministic 1/4/8 disk sampling on CPU and GPU, Softness-scaled disk
   reach, quality-mapped sample counts, CPU/GPU parity fixtures, status labels and the
   sampling benchmark. Hardware budget numbers remain pending a real-adapter run.
4. **Reflected bounce:** reduced-resolution direct-diffuse and gather passes on CPU and
   WebGPU, coverage-aware upsampling, per-channel energy cap, leak/visibility tests and an
   explicit unavailable state on devices below the required texture-array limit.
   Delivered; real-adapter budget evidence uses `run_surface-smoke.py`.

## Validation and manual pass

- Unit: inverse-square reference distance, zero/coplanar distance, Lambert angle response,
  roughness/Fresnel bounds, no energy gain, source/receiver endpoint exclusion, segment
  intersections in both depth directions, fractional alpha transmission and tile wrapping,
  deterministic disk offsets, quality-to-sample-count mapping, softness clamping,
  softness-0 equality with the hard point model, monotone penumbra growth,
  sample-count sensitivity, direct-only bounce buffers, same-plane exclusion, empty-texel
  rejection, segment occlusion, coverage-weighted premultiplied upsampling and the
  indirect energy cap.
- Rendering: colored opaque plane becomes visibly brighter only where illuminated;
  switching albedo changes reflected color; specular responds to source motion/roughness;
  a caster blocks only its own source, not a second light or the receiver's emissive term;
  bounce on/off changes a cavity receiver without leaking through transparent texels.
- Numeric fixtures: two separated receivers, off-center source, opaque and half-alpha
  caster, behind-source caster, hidden plane, transparent receiver, two lights, all lights
  off and depth approaching a plane. Read back linear GPU targets against CPU references
  before tone mapping; document tolerances separately for sampling and SDR quantization.
- Lifecycle: scene/image/preset replacement, source-off restore, layer reorder/delete,
  resize/DPR, paused edits, device loss, emission-to-surface switch and Match bypass.
- Manual: compare both modes on the same saved scene; sweep a source above/between/below
  layers, inspect moving projected shadows and soft edges, vary roughness, compare indirect
  on/off in a cavity, save/reopen, inspect SDR and actual HDR hardware independently.
