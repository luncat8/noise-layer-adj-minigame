# Findings and pitfalls

- Dim a cached tile with `source-atop`, not a full-canvas overlay: transparent holes must still reveal deeper layers.
- Periodic smoothing must wrap its sample indices; ordinary blur introduces visible tile seams.
- The editor draws wrapped copies of every stroke into the source tile, keeping painted edges consistent across repetitions.
- Phase matching: make the upper tile copy the lower inside a word mask and invert it outside, then draw it at 50% alpha. Aligned, the outside averages to mid-grey (uniform) while the word keeps noise contrast; any displacement breaks the correlation and dissolves the word. The mask needs a margin so the word never clips across the tile seam.
- Correlation is driven by displacement, not velocity: matching velocity only holds alignment if the current displacement is also cleared, so solve sets velocity to the target and resets displacement.
- Never round puzzle velocities to integers: with integer components an exact match needs a ~1° window, and LOCKED becomes luck.
- White-noise correlation gives no visual gradient beyond ~1px, so feedback must come from indicators. Compute drift from velocities, not observed displacement, so it reacts on the same frame, and use log scales so both far and near read clearly.
- Rotary controls: use relative jog (delta of pointer angle), not jump-to-pointer, so grabbing never destroys a fine setting.
- Circular vector pads: incremental Cartesian `(dx, dy)` with per-step fixed-speed normalization drops radial motion on chords and reverses across quadrants when gain `< 1`; use polar `atan2(x0*y1 - y0*x1, x0*x1 + y0*y1)` deltas or bounded-slew polar pursuit toward pointer aim. Endpoint-only hub checks (`r0 >= hub && r1 >= hub`) still flip by `±π` when a single pointer step crosses `(0, 0)` with `dot <= 0`; guard segment closest-approach `< hub || dot <= 0` and damp leverage inside an inner core radius.
- Log-scaled radar scopes (`log1p(dist / k)`) magnify near-centre motion by `1 / (k + dist)` (up to ~30–130× faster near `0px`); scaling simulation `dt` by `clamp((k + dist) / (k + span), min, 1)` cancels that derivative so the mark crosses inner rings at uniform visual speed.
- `roundRect(x, y, 1, 1, 0.25)` with `destination-out` antialiases all four corners of a 1px hole so alpha never reaches `0` and issues 65k path fills per 256px tile; write `alpha = 0` directly in `ImageData` when `holeSize === 1`.
- Headless check without the Playwright CDN: npm `@sparticuz/chromium` + `playwright-core`. Extract `bin/al2.tar.br` (brotli) and set LD_LIBRARY_PATH to its lib/ plus /tmp for libnss3.
- Canvas2D stores pixels premultiplied: `putImageData` followed by `getImageData` is lossless for `alpha = 0` or `255`, but semi-transparent pixels (`0 < alpha < 255`) can quantize unpremultiplied RGB by `±1` LSB while keeping premultiplied rendered output identical.
