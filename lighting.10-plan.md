# lighting.10 — Width-controlled rim and quick-light dock

## Goal and boundary

Give Surface rim lighting a useful width control, keep its first boundary pixel bright, and expose
mode, cursor, rim and backlight settings without opening the Scene/Light or layer editor panels.
The quick controls act on every layer; the existing per-layer Material controls remain available.

A zero rim width disables the rim. Narrow widths keep a constant-bright covered-side boundary;
wider widths fade from the border using the positive centre-minus-ring alpha deficit as a bounded
screen-space distance estimate. Rim remains source-gated, material-side and independent of flat
transmission. The coefficient limit and existing directional bias remain unchanged. WebGPU keeps
the result in linear `rgba16float`, so bright edge radiance remains available to extended-range
presentation; the CPU reference still applies its existing SDR shoulder only when encoding bytes.

## Width and sampling

- Persist `lighting.rimWidth` as a number of CSS pixels, from 0 to 24, default 4. The range keeps
the previous desktop-scale default while making width predictable as viewport size and DPR vary.
- Use eight wrapped unit-circle ring taps, at offsets scaled by the selected width. For width up
to 2 CSS pixels, a positive covered-side alpha deficit yields a constant edge mask of 1. For wider
rims, multiply that deficit by `8/3` and clamp to `[0, 1]`; this normalizes the three-of-eight
outside taps at a straight boundary to full rim strength, then fades as the ring becomes covered
farther inside the sheet.
- Keep cardinal deltas for source-facing bias. CPU samples nearest alpha; WebGPU uses the current
mipmapped layer sampler. Pack width and DPR into existing spare Surface uniform header floats;
no additional pass, plane field or layer texture is required.

## Quick-light dock

- Mount a compact left-side panel in the main page. Open it by default at viewport widths of at
least 1100 CSS pixels; start closed on smaller screens, with a persistent HUD toggle on all sizes.
The panel remains hidden in Match mode and when the UI is hidden.
- Provide a Surface/Emission mode segment, cursor-light toggle, all-layer Rim slider, all-layer
Backlight slider, all-layer Rim width slider, and a Keep on scene change checkbox.
- The keep checkbox snapshots world lighting and point lights, cursor-light parameters, shadow
mode and each layer's rim/transmission values. Apply the snapshot after built-in, imported and new
scene swaps, mapping saved layer material values by depth order and reusing the last saved value
for extra layers. Other scene content such as textures, colors and motion continues to load from
the target scene. User edits made through the existing Light panel, cursor wheel, spawned lights
and layer Material controls refresh the kept snapshot while enabled.
- Keep is session-only and defaults off. Turning it off does not retroactively restore a scene's
previous values; subsequent scene changes use their own lighting.

## Persistence and ownership

`prepareLighting` validates the optional width and fills legacy scenes with the default. Existing
v3/v4/v5 scene files remain loadable; v5 scene captures include the new lighting setting. CPU
reference math stays in `surface-lighting.js`, mirrored in shared WGSL by
`renderer-wgpu-surface.js`. The dock is owned by `ui/light-dock.js`; `app.js` applies its saved
snapshot only at scene replacement boundaries.

## Validation

- Unit: validate width bounds and legacy defaults; confirm width round-trips through v5 scene
  capture/prepare.
- CPU frame: narrow boundary mask is constant and bright, zero width is neutral, wider width
  fades inward, opaque interiors and transparent hole sides remain unlit, and rim remains bounded.
- WebGPU contract: header packing includes CSS width scaled by DPR; shared direct and bounce WGSL
  uses the same width profile and preserves extended-range radiance.
- UI/boot: large viewport opens the dock, small viewport starts collapsed but the HUD toggle opens
  it, controls update all layers, and keep preserves light state through built-in and new scenes.
- Full suite: `node --test tests/*.test.js`.
- Manual: on a wide viewport, inspect the dock on the left without opening another panel. In
  Surface mode, set rim to 1, Backlight to 0 and width to 1 px; move a cursor light behind a
  high-contrast layer and confirm the first covered edge pixel is bright while opaque interiors
  stay dark. Increase width and verify the highlight fades inward; test at DPR 1 and 2, then use
  an extended-range WebGPU display to confirm the bright edge is not clipped before presentation.
  Enable Keep, load a different built-in scene and generate a new scene; confirm lighting and
  rim/backlight values persist. Disable Keep and load the rim preset; confirm preset values return.
