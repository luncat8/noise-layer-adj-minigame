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
