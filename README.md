# Drift — layered noise studio
Open `index.html` in a modern browser. Works offline with `file://`; no build or runtime dependencies.
Select a layer to generate noise, paint/erase a wrapping tile, or drag its motion arrow.
Generating textures or changing tile size replaces painted edits. Hide Studio gives an unobstructed view.
Optional local preview: `python3 -m http.server 8000 --bind 0.0.0.0`.
Development checks (Node 22+): `npm ci`, then `npm run check` and `npm test`.
Browser checks: `npm run test:browser` (bundled Linux Chromium); set `CHROMIUM_PATH` for another installed Chromium.
On minimal Linux without NSS/NSPR, extract the bundled libraries: `node -e "require('@sparticuz/chromium').inflate('node_modules/@sparticuz/chromium/bin/al2023.tar.br')"`.
Then run `LD_LIBRARY_PATH=/tmp/al2023/lib npm run test:browser`.
