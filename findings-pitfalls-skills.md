# Findings and pitfalls

- Dim a cached tile with `source-atop`, not a full-canvas overlay: transparent holes must still reveal deeper layers.
- Periodic smoothing must wrap its sample indices; ordinary blur introduces visible tile seams.
- The editor draws wrapped copies of every stroke into the source tile, keeping painted edges consistent across repetitions.
