# arch.1 worklog

## phase 1–2 — shared core, CPU renderer and boot (2026-12-05)
- changed: `noise.js` (fable spectral bytes), `world.js` (DOM-free layer model), `match.js` (correlation core), `renderer.js` (CPU compositing + match patterns), `app.js`/`main.js`/`index.html`/`style.css` (shell), `tests/phase1.test.js`, `tests/phase2.test.js`, `tests/boot.test.js`.
- validation: `node --check` all touched; `node --test tests/*.test.js` 24/24 pass (~10s); snapshot suite 31/31.
- decisions: layers carry `pix` bytes + `dirty` so core runs in Node with zero DOM stubs; `makeLower` keeps main's LCG bytes.
- pitfalls: `vm.runInContext` keeps `const`/`let` lexical; `applySolve` drift is ~1e-14 float noise.
- next: phase 3 — adopt fable GUI/hosts and integrate match instruments, v2 scene persistence, presets and PNG save/open.

## phase 3 — fable GUI baseline + main generators, match instruments, v2 scenes, presets & PNG (2026-12-05)
- changed: fixed `renderer.js` (`world.bg` clear + canvas reuse), `noise.js` (compliance + `squares` window/1px generator), `world.js`/`match.js` (`painted` flag + vector/readout helpers), `scene.js` (DOM-free v2 schema + lossless QOI direct/delta paint codec), `presets.js` (9 presets on fable engine), `ui/ui.js` + `ui/compass.js` + `ui/panel.js` (fable UI baseline + synced generator/hues), `ui/match-controls.js` (fable-hosted dial/scope/meters/adaptive time), `ui/scene-file.js` (PNG I/O), `app.js`/`main.js`/`index.html`/`style.css`, removed dead legacy root files, added `tests/motion-controls.test.js` + `tests/scene.test.js`, updated `tests/boot.test.js`/`tests/phase1.test.js`/`tests/png-browser.cjs`/`arch.1-plan.md`/`AGENTS.md`/`findings-pitfalls-skills.md`, trimmed phase 1–2 worklog entry.
- validation: L0 `node --check` on all 20 JS files; L2 `node --test tests/*.test.js` 37/37 pass (~19s); 5-layer painted 1024px PNG scene serializes to ~41 KB (<16 MiB cap); live HTTP preview checked.
- decisions: started directly from fable's `ui/*` host architecture (`init*(host, act)`) and integrated main's instruments/presets/PNG into fable rather than porting fable into main's static DOM; added `squares` holes to `noise.js` so main's window/pixel-rain presets render natively; `paint: null` + QOI delta/direct stream keeps 4–6 1024px layers well inside `PNG_LIMIT`.
- pitfalls: 4×1024²×4 raw base64 = 21.3 MiB > 16 MiB PNG cap; missing `world.bg` clear left trails at `fade=0`; `qoiPack` index hits must update `pr..pa` — see `findings-pitfalls-skills.md`.
- next: phase 4 — implement `renderer-gl.js` (optional WebGL compositor for playground layers + 50%-alpha correlation match tiles, mip-blurred shadow, premultiplied upload, `?renderer=cpu|gl` parity verification).

## plan split and rendering roadmap review (2026-12-05)
- plan ids: arch.1 subjects, renderer-webgpu.1, lighting.3, text-layers.4.
- changed: `arch.1-plan.md` becomes index; six subject plans own core, CPU, UI, ergo, classic and deferred details.
- changed: `renderer-webgpu.1-plan.md` specifies native HDR vs SDR, linear premultiplied composition, encoded-byte match, async boot/context-safe fallback and GPU lifecycle.
- changed: `lighting.3-plan.md` specifies three independent toggles, alpha transmission and depth-independent emission; `text-layers.4-plan.md` specifies solid-layer fragments and Manual/Auto phase settings.
- changed: `AGENTS.md` refreshes roadmap and planned owners; no runtime files changed.
- review: baseline CPU/match/boot checked; linear blending would break encoded inverse-noise cancellation; acquiring a WebGPU context prevents same-canvas 2D fallback.
- reference: galaxy-star-movement-demo `dec55eff2a1c24f8032a18c72678232ef69a7b84`, `simple/simple-friction-field-webGPU.html`: float extended canvas and peak-preserving shoulder.
- decisions: user chose fragments across layers and both phase variants; common-period three-layer construction bounds difficulty; real material motion replaces score-driven opacity.
- corrections: removed stale GL UI checks, unsupported holographic guarantee and unconditional paint-size guarantee; timer-yield is not concurrent generation.
- validation: local plan links, required controls/variants and whitespace checked; runtime suites not rerun for documentation-only changes.
- next: implement WebGPU stage 0; validate extended/SDR presentation and post-context CPU fallback before composition work.
