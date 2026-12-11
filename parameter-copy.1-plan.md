# parameter-copy.1 — compact GUI parameter handoff

## Goal

Make current GUI settings easy to paste into a discussion, and make later edits concise to describe against an explicit starting point.

## Snapshot

- `Copy params` writes one-line JSON using the `noise-field/gui-parameters` format, version 1.
- Include scene, ordered layer, generator, material, lighting, light, cursor-light, brush, match, and camera settings exposed by the GUI.
- Keep the snapshot small: omit texture pixels, animation offsets, phase readouts, hidden match targets and cursor-follow coordinates. Round floating-point values to five decimal places.
- Use one-based layer/light indexes in changed-parameter paths; simple scalar values use `name=value` lines.

## Checkpoint and changes

- `Set checkpoint` captures the current GUI parameter snapshot in memory. A later click replaces it.
- `Copy changed` is disabled until a checkpoint exists, then copies only changed paths and their current values. It does not move the checkpoint; setting a new checkpoint starts a fresh comparison.
- No-change copies leave the clipboard untouched and report that the checkpoint still matches.

## Consistency

- Every snapshot first flushes deferred GUI work: a queued brush tile sync and the newest queued busy job (preset load, new scene, solid build). A checkpoint taken in the same frame as a preset pick must describe the loaded scene, not the outgoing one.
- Busy jobs are a single slot: a second request replaces the first, so a superseded rebuild never lands after the user already edited the scene.
- Snapshot sections that live outside the world — cursor light, light preset, keep-lighting, brush, match and camera — are captured even when no world is present. Omitting them would report whole blocks as added or removed and make the diff unreadable.

## Clipboard and validation

- Prefer the browser Clipboard API from the user gesture; use a temporary selected textarea and `execCommand("copy")` as the file-friendly fallback.
- Unit coverage checks snapshot scope, stable numeric formatting, readable paths, array changes and world-less snapshots that keep non-scene blocks out of the diff. Boot coverage exercises all buttons, the slider-to-clipboard workflow, a checkpoint taken while a preset swap is still queued, and collapsing two queued preset jobs into one rebuild.
- Manual: copy the full settings and paste as one JSON line; set a checkpoint, move a generator slider, copy changed and confirm one `layer[n].generator.*=value` line; re-checkpoint and confirm changed is empty; repeat with lighting and camera controls. Then pick a preset and press `Set checkpoint` immediately: copying changes must report nothing.

## Out of scope

Importing copied text, serializing painted pixels, and recording continuously changing animation or pointer positions.
