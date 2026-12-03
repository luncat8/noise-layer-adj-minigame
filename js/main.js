// owns: composition root and boot wiring only
// edit for: feature wiring and startup
const root = document;
const $ = id => root.getElementById(id);
const studioScene = Scene.create(() => root.createElement('canvas'), window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const studioRenderer = Renderer.create($('stage'), studioScene);
const studioEditor = TextureEditor.create($('tile-editor'), studioScene, $, () => studioControls.refreshPreviews());
const studioControls = StudioControls.create(studioScene, $, () => studioEditor.refresh(), () => studioEditor.refresh());
studioEditor.refresh();
studioRenderer.start();
