# Lighting.5 Gate 1 — reference and schema

- changed: surface-lighting.js — new DOM-free reference: layer/background geometry, source/receiver world conversion, distance falloff, segment visibility, sRGB/hex helpers, Schlick/GGX/Smith BRDF, surface radiance, ambient/coverage/premultiply.
- changed: lighting.js — LIGHTING_MODES/QUALITIES and defaults; cursorLight gains color/radius; spawnLight carries them; prepareLighting validates mode/ambient/depthScale/softness/quality/indirect; prepareLights/captureLights bound and round-trip world lights; cycleSceneLight snapshots ambient.
- changed: world.js — defaultLighting gains Surface-mode settings; defaultMaterial (dielectric, roughness 0.5, no emission/backlight); makeLayer/newScene attach material and an empty lights list.
- changed: scene.js — schema v4 (accepts v3): layers capture/validate material, world captures/validates lights and full lighting settings.
- changed: ui/scene-controls.js — Light panel mode seg, Ambient, Depth scale, Softness, Quality seg, Bounce sliders plus refresh.
- changed: ui/panel.js — Editor material group: roughness, metallic, emissive colour/strength, backlight, with sync on selection.
- changed: index.html, AGENTS.md — load surface-lighting.js after lighting.js; source map and workstream updated.
- changed: tests — new surface-lighting.test.js (13 cases); lighting/dynamic-lights/scene tests updated for new schema; boot SCRIPTS synced.
- validation: node --check on all touched files; full suite 94/94 pass; vm smoke builds Editor material group and Light panel, refreshes ambient/mode.
- decisions: Emission stays the default for existing scenes; Surface mode never rewrites materials; v3 scenes load with emission mode and default dielectric materials.
- decisions: reference distance 1 world unit with point-source falloff 1/(d²+r²), radius floored at 0.02; light behind a one-sided sheet never illuminates the front; backlight is a separate thin-sheet transmission term.
- pitfalls: VM smoke must drive UI through app.world (const globals stay script-scoped) and provide window.addEventListener + ImageData for main.js/panel init.
- next: gate 2 — direct Surface rendering on CPU and WebGPU (receiver coverage/albedo, segment trace, lit compose) without touching the emission accumulator.

# Lighting.5 Gate 2 — direct Surface

- changed: surface-lighting.js — Surface frame (planes, sources, background/carrier emitters) and CPU reference; front-to-back compose with transmittance early-out. Gate 1 fixes: per-source caster visibility samples the caster at the segment crossing (casterUV) instead of segmentVisibility; specular is integrated as BRDF·cosθ (old energy 1.149 > 1 at metallic, roughness 0.5).
- changed: renderer-wgpu-surface.js (new) WGSL mirror; renderer-wgpu.js layers in a bounded texture_2d_array with freed-slot reuse, separate Surface pipeline writing only the image target (emission targets cleared, never punched); renderer.js reduced-resolution CPU path (low 1/8, medium 1/4, high 1/2); explicit status note in ui/scene-controls.js via main.js.
- changed: tests — surface-frame.test.js (7), energy check, webgpu mock Surface contract + slot reuse, boot status; tests/chromium-launch.cjs, tests/surface-browser.cjs (22 GPU/CPU fixtures); experiments/surface-bench.cjs + log-diff.cjs.
- validation: node --check; full suite 104/104; surface-browser worst rel err 2.8e-4, shadow/covered/opaque-back/dark exactly 0; webgpu-browser, webgpu-motion-browser, projected shadows (DPR 1, 2) pass.
- perf: SwiftShader 800×600 4 layers × 1 light 767 ms GPU, CPU low 6–12 ms; 1920×1080 6×8 GPU 6.2 s, CPU medium 128 ms. Over the 16.7 ms target only because no hardware adapter exists here.
- decisions: light scale π; radial emitter peak 4, strength 4R²/6; background light at z=(n+.5)·ds; carrier 2×2 nearest anchors, skips own plane; source sprite core 0.25·radius, occluded by coverage at its depth; Emission stays default; Surface never rewrites materials.
- pitfalls: `self` reserved in WGSL; full-radius sprites hid specular highlights; mock harness needs Surface globals; sparticuz CJS has no `.default` (projected-shadows-browser.cjs launcher still broken, pre-existing).
- next: gate 3 — finite-source sampling and soft shadows; split renderer-wgpu.js (726 lines); hardware-adapter benchmark.

# Lighting.5 Gate 3 — diffusion (soft shadows)

- changed: surface-lighting.js — SURFACE_DISK_SAMPLES {low 1, medium 4, high 8} and an 8-point deterministic unit-disk pattern; Surface frame gains sampleCount/softness from lighting quality/softness (clamped); shadeSource averages incident radiance over the disk samples before one BRDF at the centre; surfaceShadowLabel shared status helper.
- changed: renderer-wgpu-surface.js — WGSL DISK const array mirrors the CPU offsets; shade() averages incident over the same samples; Frame header gains the sample pair (sampleCount, softness); packer writes the pair; header padded to 20 floats to match the WGSL struct layout.
- changed: renderer-wgpu.js, renderer.js — surfaceStatus takes the lighting settings and reports hard/soft shadows with the sample count.
- changed: main.js, ui/scene-controls.js — status callback passes the lighting object.
- changed: tests — surface-frame.test.js (penumbra growth, quality sensitivity, determinism, wide-caster zero, softness-0 equality), surface-lighting.test.js (pattern bounds, frame mapping), webgpu.test.js (header size, sample uniform fields, shader pattern), surface-browser.cjs (CPU/GPU soft-penumbra parity at low/medium/high, hard-shadow and energy bounds).
- changed: experiments/surface-bench.cjs — softness/quality sweep per config, one machine-format line per (soft, quality).
- validation: node --check on all touched files; full suite 107/107; surface-browser worst rel err 2.77e-4 unchanged (softness 0 is bit-identical to the hard model); soft fixtures pass GPU/CPU parity (medium 0.1318, high 0.0659 at the penumbra pixel); webgpu-browser, webgpu-motion-browser, projected-shadows, png-browser all pass after moving them to the shared chromium launcher.
- perf: SwiftShader 800x600 4 layers x 1 light hard 767 ms GPU; soft sweep and 1920x1080 numbers in experiments/logs. Hardware budget (16.7 ms/frame target) still pending a real-adapter run — no budgets set from software-rasterizer numbers.
- decisions: sample offsets shared verbatim between JS and WGSL so CPU/GPU average the identical set; averaging happens before shading (one BRDF at the centre), matching the plan's "average source visibility before shading"; softness scales the disk radius, so 0 keeps the exact hard point model and existing scenes are unchanged.
- pitfalls: a WGSL uniform struct pads its header to a 16-byte boundary before the plane array — the CPU packer must mirror the padded layout (header 20 floats, sample pair at 16/17) or the buffer is rejected as smaller than the minimum binding size; the projected-shadows launcher now uses the shared chromium-launch.cjs (sparticuz .default exists only on some package versions).
- next: gate 4 — one-bounce diffuse reflection on the reduced-resolution CPU reference and WebGPU, with leak/energy tests and an explicit unavailable state.

# Lighting.5 Gate 4 — one-bounce diffuse reflection and browser evidence

- changed: surface-bounce.js (new) — DOM-free 1/4-resolution direct-only diffuse buffers, eight-point gather with inverse-square/both-cosine/segment visibility, same-plane/empty-texel exclusion and nearest/bilinear sampling. Upsampling uses coverage-premultiplied RGB and interpolated coverage, so transparent neighbours dilute reflected energy instead of bleeding silhouettes.
- changed: surface-lighting.js, renderer.js — bounce-aware CPU shade/compose, direct-diffuse output and per-channel indirect cap against the same receiver's direct diffuse; receiver/background helpers; optional buffers exist only when Bounce is enabled; shared bounce status label.
- changed: renderer-wgpu-bounce.js (new), renderer-wgpu-surface.js, renderer-wgpu.js — matching WGSL direct-diffuse/gather passes, array and per-plane draw views, packed 20-float header (sample count, softness, target count, indirect strength), optional bounce compose pipeline, target allocation/disposal and capability-based `bounce unavailable`. Direct buffers never contain indirect output or the previous frame's bounce.
- changed: index.html, ui/scene-controls.js, tests — dependency order, Bounce status tooltip, seven focused bounce unit tests, WebGPU allocation/order/disposal/limit/packing tests, CPU/GPU bounce-on/off, coloured-bounce, energy-cap and transparent-receiver fixtures, plus lifecycle readbacks after layer delete/reorder/hide.
- changed: surface-smoke.html, surface-smoke.js, run_surface-smoke.py (new) — reusable real-browser parity checks and hardware benchmark with COOP/COEP, linear readbacks, adapter/environment capture, GPU/page-error capture, filmstrip/screenshots and automatic machine-format log/evidence persistence on success or failure. README and AGENTS document usage.
- validation: `node --test tests/*.test.js` 117/117 pass; `node tests/surface-browser.cjs` worst relative error 0.003480190846962647 with zero GPU/page errors and unchanged emission accumulators; webgpu-browser, webgpu-motion-browser, projected-shadows-browser and png-browser pass.
- parity: bounce direct [0.09393, 0.09393, 0.09393], bounce on [0.10431, 0.09424, 0.09403], transparent receiver direct/on both [0.00402, 0.00402, 0.00402]. Linear half-float readback and 1/4-resolution sampling account for the small reduced-resolution error.
- evidence: SwiftShader harness run passes 7/7 checks with page_errors=0, log `experiments/logs/surface-smoke-20261207-063230-747088.log` and three sibling screenshots. This validates the runner/shaders, not hardware performance. Quick benchmark completes but its direct 800×600 budget fails on SwiftShader (GPU mean 1382.96 ms direct, 2591.34 ms bounce); no hardware-adapter claim is made.
- pitfalls: explicit bounce bind-group layouts require `hasDynamicOffset: true` and target resource `size: 16`; texture bindings require `viewDimension: '2d-array'`, not `dimension`; `GPUTextureView` has no `.texture`; reduced-resolution samples use `(p + 0.5) * step`. Keep coverage-weighted premultiplied RGB on both CPU and WGSL paths.
- next: run `python3 run_surface-smoke.py` on a real hardware adapter and record the full matrix, environment, logs, screenshots and budget outcome. SwiftShader timings must not be used as hardware evidence.

# Lighting.5 — benchmark review

- changed: lighting.5-plan.md, README.md, surface-smoke.html — requested 800×400/1920×1080 physical pixels, 2/4 layers, 1/6 lights; maxima remain 6/8.
- changed: surface-smoke.js — deterministic scenes/motion resets, exact DPR-aware dimensions, correctly resized quality sweep, renderer-device timing, incremental screenshots, explicit bounce availability, isolation/fallback logging and budget accounting.
- changed: experiments/surface-bench.cjs — corrected layer counts, dimensions and queue/device ownership.
- changed: run_surface-smoke.py, .gitignore — same-origin JSON evidence writes; local smoke evidence remains saved but ignored by Git.
- changed: tests/surface-smoke.test.js, tests/surface-runner.test.py — full matrix/DPR/sweep, isolation headers and write protection.
- validation: existing Node suite 117/117; new Node tests 3/3; Python tests 2/2. Chromium SwiftShader bounce checks 7/7 at DPR 1 and 1.5; quick all saved 5 screenshots and log, with expected budget failure (software adapter, non-isolated headless launch); injected benchmark failure preserved 3 fixture screenshots.
- decisions: benchmark reports CPU submission plus GPU queue completion, not GPU timestamp-query time; an isolated hardware browser is required for credible budget evidence.
- next: run the full matrix on a real adapter with `python3 run_surface-smoke.py`; inspect adapter, isolation, screenshots and 16.7 ms budget.

# Lighting.5 — hardware log and bounce evidence

- changed: run_surface-smoke.py, surface-smoke.js, surface-smoke.html — save log/screenshots together in archive/logs; canonical evidence path in saved, displayed, copied and downloaded text; concise adapter/browser environment, no repeated adapter per benchmark.
- changed: surface-smoke.js — log CPU/GPU linear bounce probes and raw screenshot delta statistics; save separate ×8 diagnostic differences for fixture and benchmark without altering original screenshots.
- changed: tests/surface-smoke.test.js, tests/surface-runner.test.py — matrix/diff/browser checks and canonical evidence, collision and server checks.
- validation: Node harness 4/4; Python runner 3/3; SwiftShader quick run saved 7 images and exact matching displayed/clipboard/downloaded/file logs; injected setup failure saved matching log and 4 prior images.
- hardware evidence: `archive/logs/surface-smoke-20261207-094444/` NVIDIA Ampere, Chrome 151, isolated=1; 800×400 direct worst mean 3.24 ms, 1920×1080 bounce reaches 20.55 ms in this run. Queue-completion samples vary; these are not GPU timestamp queries.
- finding: hardware benchmark screenshots differ by max 6/255; 95/320000 pixels differ by at least 5 in any RGB channel. The fixture differs mainly in red, at most 5/255. Current per-channel cap prevents bounce from lighting pixels with zero direct diffuse; do not silently remove this planned restriction.
- next: choose whether to replace the direct-diffuse cap with a separately energy-bounded indirect model that can illuminate shadowed receivers, then test CPU/GPU parity and leaks.
