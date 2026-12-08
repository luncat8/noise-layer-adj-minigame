# observation

Ceramic lattice very low and pixelated. Maybe becauseOnly CPU works, 

env isolated=1 fallback_adapter=false adapter=nvidia/ampere browser=Chrome/151 dpr=1.25 viewport=1862x946
result page_errors=0 pass=0
error=Error:_WebGPU_Surface_renderer_setup_failed.__at_smokeGpu_(http://127.0.0.1:8000/surface-smoke.js:69:24)__at_async_smokeChecks_(http://127.0.0.1:8000/surface-smoke.js:150:14)__at_a
evidence file=archive\logs\surface-smoke-20261208-044924\surface-smoke.log frames=0

# agent report

Fixed — the 3D engine existed but had no way to turn it on. It's now in the GUI, plus Stage 4 shadows/sprites.

**Where to find it (live preview above):**
- **3D button** in the top mode selector: `Playground | 3D | Match`, right next to **Solid**. On CPU / `?renderer=cpu` it's disabled with a "Requires WebGPU" tooltip; on WebGPU it switches modes.
- **Camera** button appears beside Solid only in 3D mode — opens the Camera panel (Hero/Top/Side/Back, FOV, Fog, Detail, 4× MSAA, Wireframe).
- **New presets** under a `3D` group in the Presets dropdown: Ceramic lattice, Chamfer vault, Flat canyon, Gilded orbit. On CPU they load into Playground with a note.
- Canvas: drag to orbit, Shift/right-drag to pan, wheel to zoom, `R` to reset, click to spawn a light, Alt+wheel for cursor-light depth. Orbit works while paused.

**Stage 4 (as suggested):** periodic `r16float` SDF slab shadow march with symmetric front/back bevel intervals, thin-sheet casters, 5-tap finite-source soft shadows, and depth-tested additive point-light billboards that hide behind struts and peek through holes.

**Also:** scene format bumped to v7 with a validated camera block (v3–v6 files migrate with the default camera), and device loss in 3D drops cleanly back to Playground/CPU.

**Validation:** `node --test tests/*.test.js` — 187/187 pass (boot, scene, WebGPU 3D, surface-lighting, light-presets). No real-adapter browser check in this sandbox, so hardware/DPR/HDR passes are still open.

**Next:** real-hardware pass + the `surface-smoke.js` 3D benchmark fixture, or `text-layers.4-plan.md`.