# Scene and Light panels

- changed: ui/scene-controls.js — move scene/light groups into a dedicated panel owner.
- changed: ui/panel.js — remove scene/light sections; notify light tools of layer-count changes.
- changed: index.html, main.js, app.js — feature separate Scene/Light toolbar buttons and exclusive side panels; preserve hide/match behavior.
- changed: tests/boot.test.js — cover panel switching, hide/show, editor separation and match visibility.
- changed: AGENTS.md — update control ownership map.
- validation: node --check on edited JavaScript; node --test tests/*.test.js: 77 passed, 0 failed; git diff --check clean.
- decisions: one right-side panel at a time avoids overlapping controls; scene/light controls resolve the current world after swaps.
- manual pass: open each toolbar panel, close it, hide/show, switch modes, generate/open a scene, change layer count and inspect light-depth stops; browser visual pass pending.
- next: design receiver-based surface lighting independently of the existing emission mode.
