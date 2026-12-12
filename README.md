# 2D 3D figures from Noise / Field

![screenshot](screenshot.avif)

Open `index.html`; webGPU = good 3D

adjust how few layers or generative geometry moving.

few possible minigames implemented

---

For Surface checks and real-hardware benchmarks, run `python3 run_surface-smoke.py` (or add `--no-open`).
Logs and screenshots are saved together under `archive/logs/`; the clipboard and downloaded log match the saved log.
The full benchmark covers 800×400 and 1920×1080 pixels, 2/4 layers, 1/6 lights, motion, bounce, and a quality/softness sweep.
Use `surface-smoke.html?run=all&quick=1` for a quick smoke. Difference screenshots are amplified ×8; log metrics are not.
Timings include CPU submission and GPU queue completion. Check `isolated=1`; software adapters are not hardware-budget evidence.
