# Noise / Field

Open `index.html` in a modern browser, or serve this directory with any static file server.
No installation, build step, or network connection is required.

For real-hardware Surface checks and benchmarks, run `python3 run_surface-smoke.py`.
It opens `surface-smoke.html` and saves logs plus screenshots under `experiments/logs/`.
Use `python3 run_surface-smoke.py --no-open` to serve without launching a browser.
The full benchmark covers both resolutions, 4/6 layers, 1/8 lights, stationary/moving tiles,
bounce off/on, and a quality/softness sweep; append `?quick=1` for a two-config smoke.
Timings measure renderer submission through queue completion and include CPU submission work;
SwiftShader/software adapters are not hardware-budget evidence.
