# arch.1-classic — Standalone classic page and snapshot

## Classic page

`classic/` holds the historical main GUI as a fully self-contained page: `classic/index.html`
plus the current feature files (noise, renderer, editor, ui, match, match-controls, scene,
png, scene-file, presets, style.css), copied from the historical snapshot and unchanged in
behavior. It shares nothing with the new core at first — it is the standalone CPU reference
and the fallback for the v1 scene format. README documents both pages.

## Historical snapshot

`prototype/noise-layers/a1-main-247d194/` holds the historical main implementation
(code, tests, plans, archive) as a read-only reference. The prototypes remain untouched.

## Validation

Run the standalone page tests and manually verify its original playground, correlation match, controls and v1 PNG round trip. Update run instructions only when the page exists. The snapshot remains read-only.
