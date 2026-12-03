# Findings and pitfalls

- Dim a cached tile with `source-atop`, not a full-canvas overlay: transparent holes must still reveal deeper layers.
- Periodic smoothing must wrap its sample indices; ordinary blur introduces visible tile seams.
- The editor draws wrapped copies of every stroke into the source tile, keeping painted edges consistent across repetitions.
- Phase matching: make the upper tile copy the lower inside a word mask and invert it outside, then draw it at 50% alpha. Aligned, the outside averages to mid-grey (uniform) while the word keeps noise contrast; any displacement breaks the correlation and dissolves the word. The mask needs a margin so the word never clips across the tile seam.
- Correlation is driven by displacement, not velocity: matching velocity only holds alignment if the current displacement is also cleared, so solve sets velocity to the target and resets displacement.
- Never round puzzle velocities to integers: with integer components an exact match needs a ~1° window, and LOCKED becomes luck.
- White-noise correlation gives no visual gradient beyond ~1px, so feedback must come from indicators. Compute drift from velocities, not observed displacement, so it reacts on the same frame, and use log scales so both far and near read clearly.
- Rotary controls: use relative jog (delta of pointer angle), not jump-to-pointer, so grabbing never destroys a fine setting.
- Headless check without the Playwright CDN: npm `@sparticuz/chromium` + `playwright-core`. Extract `bin/al2.tar.br` (brotli) and set LD_LIBRARY_PATH to its lib/ plus /tmp for libnss3.
