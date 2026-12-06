# hdr-export.1 worklog

## Reference selection and deferred design (2026-12-06)
- reviewed: HDR-gainmap-toys revision `61ce827cf632ee6c75ae80cf0a304d083b4b3a2c`, plugin captureHDR/encodeFromHDR/save, src/ultrahdr.js, calibration demo, source plan and MIT license.
- changed: `hdr-export.1-plan.md` (selected actual HDR→Ultra HDR JPEG base+gain path, pinned source, capture/math/ownership/acceptance; deferred).
- changed: `png-export.1-plan.md`, `renderer-webgpu.1-plan.md`, `arch.1-plan.md`, `arch.1-deferred-plan.md`, `AGENTS.md` (cross-links and planned owners).
- decisions: reuse UHDR builder and adapt HDR-ratio math; no SDR→HDR effect, global prototype/queue hooks, plugin UI, extra device or runtime dependency.
- decisions: capture renderer-owned linear scene with one exposure/vignette before display mapping; fixed H=1 chromaticity-preserving SDR base permits one-channel recovery without display-headroom dependence.
- decisions: JPEG is a lossy image export, not editable PNG scene persistence; retain separate deferral and controls. AVIF/browser encoding out of scope.
- validation: local markdown links and whitespace; no runtime edits, vendoring or implementation; runtime suites not rerun.
- next: keep export deferred; when scheduled, vendor pinned UHDR/license, prove numeric and independently decoded JPEG reconstruction before capture/UI integration.
