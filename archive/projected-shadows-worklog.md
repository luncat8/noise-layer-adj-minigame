# Source-local projected shadows

- changed: renderer.js — fix projected masks to attenuate one reusable source canvas before adding it into E.
- changed: renderer-wgpu.js — fix projected masks with one reusable HDR source target, destination-attenuation punches and an additive merge; release on resize/disposal.
- changed: tests/projected-shadows-browser.cjs — feature CPU/WebGPU pixel regressions for independent sources, equal-depth order, coverage/opacity, blend, movement, hide and resize at DPR 1/2; actual Scene/Light button interaction.
- changed: tests/webgpu.test.js — coverage for source-local targets, no attachment feedback, worst-case 60/64 uniform slots, target reuse and cleanup.
- changed: experiments/dynlights-smoke.cjs, experiments/lighting-smoke.cjs — fix optional browser checks to use the standalone Light panel.
- changed: lighting.4-plan.md — specify independent projected sources and current control ownership.
- validation: touched JavaScript syntax; full Node suite 78/78; new Chromium 158/SwiftShader CPU/GPU pixel checks at DPR 1/2 pass; replacing CPU renderer with pre-fix source fails (background 0 instead of 0.890196).
- validation: dynamic-light interaction smoke CPU/HDR pass; phase-3 CPU/SDR GPU alpha checks pass (18 cases, 8 combinations); WebGPU browser suite passes with zero validation errors, match max difference 1 byte and GPU PNG round-trip pass.
- decisions: projection remains onto the background plane in Emission mode; each light's transmission multiplies only that source, preserving all other emissions and foreground-depth attenuation. Surface receivers belong to lighting.5.
- pitfalls: software GPU checks need Vulkan without --in-process-gpu and bundled NSS libraries; real HDR display appearance remains a hardware check.
- next: implement lighting.5 gate 1 (reference math, bounded material/settings schema and mode control).
