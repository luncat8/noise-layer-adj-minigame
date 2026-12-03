# Findings and pitfalls

- Dim a cached tile with `source-atop`, not a full-canvas overlay: transparent holes must still reveal deeper layers.
- Periodic smoothing must wrap its sample indices; ordinary blur introduces visible tile seams.
- The editor draws wrapped copies of every stroke into the source tile, keeping painted edges consistent across repetitions.
- Phase matching: make the upper tile copy the lower inside a word mask and invert it outside, then draw it at 50% alpha. Aligned, the outside averages to mid-grey (uniform) while the word keeps noise contrast; any displacement breaks the correlation and dissolves the word. The mask needs a margin so the word never clips across the tile seam.
- Correlation is driven by displacement, not velocity: matching velocity only holds alignment if the current displacement is also cleared, so solve sets velocity to the target and resets displacement.
