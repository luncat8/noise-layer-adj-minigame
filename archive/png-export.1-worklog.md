# png-export.1 — PNG save/load completion (2026-12-06)
- review: file-picker selection during a pending save could leave the input unchanged, preventing the same file from triggering another change event.
- changed: `ui/scene-file.js` (fix: clear the picker when an open is skipped while busy); `tests/scene-file.test.js` (regression: select again after saving).
- changed: archived implemented PNG, scene-file, shared core, CPU renderer and UI contracts; retained deferred candidates and hardware validation separately.
- validation: user reports PNG save/load works; `node --check` on both changed JS files and `node --test tests/scene-file.test.js` pass (6/6).
- coverage: user report does not establish every manual pass; physical GPU/HDR display and remaining interaction checks remain open.
- next: phase 3 lighting per `lighting.3-plan.md`; complete outstanding real-device checks when available.
