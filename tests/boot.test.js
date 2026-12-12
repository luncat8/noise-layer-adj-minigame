// owns: boot wiring smoke for the fable-based CPU-first page
// edit for: load order, boot, UI hosts, texture upload, match and scene restore regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const SCRIPTS = [
	'noise.js', 'world.js', 'lighting.js', 'surface-lighting.js', 'surface-geometry.js', 'surface-bounce.js', 'match.js', 'png.js', 'scene.js', 'light-presets.js', 'presets.js',
	'text-mask.js', 'renderer.js', 'renderer-wgpu-surface.js', 'renderer-wgpu-bounce.js', 'camera3d.js', 'mesh-extrude.js', 'renderer-wgpu-3d-frame.js', 'renderer-wgpu-3d.js', 'renderer-wgpu.js', 'ui/ui.js', 'ui/view-switch.js', 'ui/quick-access.js', 'ui/compass.js', 'ui/panel.js', 'ui/scene-controls.js',
	'ui/camera-controls.js', 'ui/match-controls.js', 'ui/scene-file.js', 'app.js', 'ui/parameter-copy.js', 'main.js',
];

function ctxStub(counter) {
	const noop = () => {};
	return new Proxy({
		createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
		getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		measureText: () => ({ width: 100 }),
		createPattern: () => { if (counter) counter.count++; return {}; },
		createRadialGradient: () => ({ addColorStop() {} }),
	}, { get(t, k) { return k in t ? t[k] : noop; }, set() { return true; } });
}

function makeEl(tag, counter) {
	const classes = new Set();
	const children = [];
	let html = '';
	return {
		tagName: tag.toUpperCase(),
		className: '',
		style: {},
		dataset: {},
		value: '',
		textContent: '',
		title: '',
		type: '',
		checked: false,
		open: false,
		hidden: false,
		disabled: false,
		width: 0,
		height: 0,
		clientWidth: 800,
		clientHeight: 400,
		parentNode: null,
		children,
		listeners: {},
		get innerHTML() { return html; },
		set innerHTML(v) { html = v; children.length = 0; },
		classList: {
			add(c) { classes.add(c); },
			remove(c) { classes.delete(c); },
			toggle(c, on) {
				const next = on === undefined ? !classes.has(c) : Boolean(on);
				if (next) classes.add(c); else classes.delete(c);
				return next;
			},
			contains(c) { return classes.has(c); },
		},
		append(...nodes) {
			for (const n of nodes) {
				if (n && typeof n === 'object') n.parentNode = this;
				children.push(n);
			}
		},
		addEventListener(type, handler) { this.listeners[type] = handler; },
		removeEventListener(type) { delete this.listeners[type]; },
		setAttribute() {},
		focus() {},
		querySelector(selector) {
			const view = /data-view="([^"]+)"/.exec(selector);
			return view ? children.find((n) => n && n.dataset && n.dataset.view === view[1]) ?? null : null;
		},
		querySelectorAll(selector) {
			const view = /data-view="([^"]+)"/.exec(selector);
			const buttons = children.filter((n) => n && typeof n === 'object' && n.tagName === 'BUTTON');
			return view ? buttons.filter((b) => b.dataset.view === view[1]) : buttons;
		},
		getBoundingClientRect() { return { width: 800, height: 400, left: 0, top: 0 }; },
		getContext() { return ctxStub(counter); },
	};
}

class ImageDataStub {
	constructor(a, b, c) {
		if (typeof a === 'number') {
			this.width = a;
			this.height = b;
			this.data = new Uint8ClampedArray(a * b * 4);
		} else {
			this.data = a;
			this.width = b;
			this.height = c;
		}
	}
}

function boot(options = {}) {
	const byId = {};
	const raf = [];
	const timers = [];
	const patterns = { count: 0 };
	const document = {
		getElementById(id) {
			if (byId[id]) return byId[id];
			const el = makeEl('div', patterns);
			if (id === 'view-switch') {
				for (const view of ['flat', 'solid', '3d']) {
					const button = makeEl('button', patterns);
					button.dataset.view = view;
					el.append(button);
				}
			}
			if (id === 'canv') {
				el.cloneNode = () => { const clone = makeEl('canvas', patterns); clone.cloneNode = el.cloneNode; clone.replaceWith = el.replaceWith; return clone; };
				el.replaceWith = (next) => { byId[id] = next; };
			}
			return byId[id] = el;
		},
		body: makeEl('body', patterns),
		createElement(tag) { return makeEl(tag, patterns); },
		createElementNS(_ns, tag) { return makeEl(tag, patterns); },
	};
	const sandbox = {
		document,
		window: { innerWidth: options.innerWidth ?? 1280, addEventListener() {} },
		requestAnimationFrame(fn) { raf.push(fn); return raf.length; },
		cancelAnimationFrame() {},
		setTimeout(fn) { timers.push(fn); return timers.length; },
		clearTimeout() {},
		ImageData: ImageDataStub,
		btoa,
		atob,
		TextEncoder,
		TextDecoder,
		URLSearchParams,
		location: { search: options.search || "" },
		navigator: options.navigator,
		console,
	};
	sandbox.globalThis = sandbox;
	vm.createContext(sandbox);
	for (const f of SCRIPTS) {
		if (f === 'main.js' && options.setup) options.setup(sandbox);
		vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: f });
	}
	return { sandbox, byId, raf, timers, patterns };
}

// Deferred work rides a rAF frame and then a timer. The render loop re-arms itself
// every frame, so the drain is bounded instead of waiting for empty queues.
function drain(raf, timers, frames = 4) {
	for (let i = 0; i < frames; i++) {
		const frame = raf.shift();
		if (frame) frame(16 * (i + 1));
		while (timers.length) timers.shift()();
	}
}

test('page loads local scripts in dependency order', () => {
	const html = fs.readFileSync('index.html', 'utf8');
	const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
	assert.deepEqual(scripts, SCRIPTS);
	for (const path of scripts) assert.ok(fs.existsSync(path));
	assert.doesNotMatch(html, /https?:\/\//);
});

test('boot renders playground, caches textures, opens editor, runs match and restores scenes atomically', () => {
	const html = fs.readFileSync('index.html', 'utf8');
	const { sandbox, byId, raf, patterns } = boot();
	for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) {
		if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(id)) continue;
		assert.equal(vm.runInContext(`typeof ${id}`, sandbox), 'undefined', 'HTML id collides with global: ' + id);
	}
	const g = (code) => vm.runInContext(code, sandbox);
	const app = g('app');
	const matchScene = g('matchScene');
	const driftSpeed = g('driftSpeed');

	assert.equal(app.world.layers.length, 4);
	assert.equal(byId['compass-box'].hidden, false);
	assert.equal(byId['quick-access'].hidden, false, 'wide screens open the quick-access dock by default');
	assert.equal(byId['panel-box'].hidden, true);
	raf[0](16);
	assert.notEqual(app.world.layers[0].ox, 0);
	assert.equal(patterns.count, 8);
	raf[1](32);
	assert.equal(patterns.count, 8);

	app.toggleEditor(true);
	assert.equal(byId['panel-box'].hidden, false);
	app.selectLayer(2);
	assert.equal(app.sel, 2);

	const editorText = JSON.stringify(byId['panel-box'].children, (key, value) => key === 'parentNode' ? undefined : value);
	assert.doesNotMatch(editorText, /Depth fade|Dim scene light/);
	app.toggleControls('scene');
	assert.equal(byId['panel-box'].hidden, true);
	assert.equal(byId['scene-panel'].hidden, false);
	assert.equal(byId['light-panel'].hidden, true);
	assert.equal(app.edit, false);
	app.toggleControls('light');
	assert.equal(byId['scene-panel'].hidden, true);
	assert.equal(byId['light-panel'].hidden, false);
	assert.equal(g('sceneControls.world'), app.world);
	const lightRefs = g('sceneControls.lightRefs');
	assert.equal(lightRefs.status.hidden, true, 'Surface status stays hidden in Emission mode');
	app.world.lighting.mode = 'surface';
	app.world.lighting.quality = 'low';
	g('refreshLighting()');
	assert.equal(lightRefs.status.hidden, false);
	assert.equal(lightRefs.status.textContent, 'Surface: CPU reference · 1/8 resolution · hard shadows · bounce off');
	app.renderer.render(app.world);
	app.world.lighting.mode = 'emission';
	g('refreshLighting()');
	assert.equal(lightRefs.status.hidden, true);
	app.toggleUi(false);
	assert.equal(byId['light-panel'].hidden, true);
	app.toggleUi(true);
	assert.equal(byId['light-panel'].hidden, false);
	app.toggleControls('light');
	assert.equal(byId['light-panel'].hidden, true);
	app.toggleEditor(true);
	assert.equal(byId['panel-box'].hidden, false);

	app.setMode('match');
	assert.equal(matchScene.generated, true);
	assert.equal(matchScene.lower.length, 256 * 256);
	assert.equal(byId['match-dial'].hidden, false);
	assert.equal(byId['match-panel'].hidden, false);
	assert.equal(byId['compass-box'].hidden, true);
	assert.equal(byId['panel-box'].hidden, true);
	assert.equal(byId['scene-panel'].hidden, true);
	assert.equal(byId['light-panel'].hidden, true);
	assert.equal(byId['btn-scene'].hidden, true);
	assert.equal(byId['btn-light'].hidden, true);

	const lx = matchScene.lx;
	raf[2](48);
	assert.notEqual(matchScene.lx, lx);
	app.matchSolve();
	assert.equal(matchScene.ux, matchScene.lx);
	assert.ok(driftSpeed(matchScene) < 1e-9);
	raf[3](64);

	// Load a preset and verify atomic failure leaves live state untouched.
	g("loadBuiltinPreset('velocity')");
	assert.equal(app.mode, 'match');
	assert.equal(matchScene.word, 'WAVE');
	const snap = g('captureScene()');
	assert.throws(() => g("restoreScene({ format: 'noise-field/scene', version: 1 })"), /version/);
	assert.equal(matchScene.word, 'WAVE');
	g('restoreScene')(snap);
	assert.equal(matchScene.word, 'WAVE');

	app.togglePause(true);
	const oldWorld = app.world;
	const oldLower = matchScene.lower;
	g('app.applyImageTextures(new Uint8ClampedArray(TILE * TILE * 4).fill(123))');
	assert.equal(app.mode, 'playground');
	assert.equal(app.paused, true);
	assert.equal(matchScene.lower, oldLower);
	assert.notEqual(app.world, oldWorld);
	assert.equal(g('panel.world'), app.world);
	assert.equal(app.world.layers[0].pix[0], 123);
	assert.equal(app.world.layers[0].angle, oldWorld.layers[0].angle);
	assert.equal(byId['match-dial'].hidden, true);
	assert.equal(byId['compass-box'].hidden, false);
	raf[4](80);
});


test('GPU loss replaces canvas and renderer without restarting session or loop', async () => {
	let notify, disposed = 0, rendered = 0;
	const fake = { presentation: 'hdr', displayHint: true, render() { rendered++; }, renderMatch() {}, refreshMatch() {}, wordMask() {}, dispose() { disposed++; }, canSnapshot: false };
	const { sandbox, byId, raf } = boot({ navigator: { gpu: {} }, setup: (s) => {
		s.createWgpuRenderer = async (_canvas, onLost) => { notify = onLost; return fake; };
	} });
	await new Promise(setImmediate);
	const app = vm.runInContext('app', sandbox);
	assert.equal(app.renderer, fake);
	assert.equal(byId['btn-save'].disabled, true);
	assert.doesNotMatch(byId['renderer-status'].textContent, /CPU scene/);
	const gpuCanvas = byId.canv;
	const world = app.world;
	app.paused = true;
	world.layers[0].ox = 73;
	assert.equal(raf.length, 1);
	raf[0](16);
	assert.equal(rendered, 1);
	notify({ message: 'lost' });
	assert.notEqual(byId.canv, gpuCanvas);
	byId.canv.listeners.pointermove({ clientX: 200, clientY: 300 });
	byId.canv.listeners.wheel({ deltaY: 100, preventDefault() {} });
	byId.canv.listeners.click({ clientX: 200, clientY: 300 });
	const light = world.lights.at(-1);
	assert.deepEqual([light.x, light.y, light.z], [0.25, 0.75, 0.25], 'the replacement CPU canvas still receives light gestures');
	assert.equal(disposed, 1);
	assert.equal(app.renderer.presentation, 'cpu');
	assert.equal(byId['btn-save'].disabled, false);
	assert.equal(app.world, world);
	assert.equal(app.paused, true);
	assert.equal(world.layers[0].ox, 73);
	assert.equal(raf.length, 2);
	notify({ message: 'again' });
	assert.equal(disposed, 1);
	raf[1](32);
	assert.equal(raf.length, 3);
	assert.equal(byId['renderer-status'].textContent, 'CPU · SDR');
});

test('forced CPU never probes WebGPU', () => {
	let probes = 0;
	const { sandbox } = boot({ search: '?renderer=cpu', navigator: { gpu: {} }, setup: (s) => {
		s.createWgpuRenderer = () => { probes++; };
	} });
	assert.equal(probes, 0);
	assert.equal(vm.runInContext('app.renderer.presentation', sandbox), 'cpu');
});

test('parameter clipboard copies compact settings and checkpoint-relative arg=value changes', async () => {
	let copied = '';
	const { sandbox, byId } = boot({ navigator: { clipboard: { async writeText(text) { copied = text; } } } });
	const g = code => vm.runInContext(code, sandbox);
	const copyAll = byId['btn-copy-params'];
	const checkpoint = byId['btn-param-checkpoint'];
	const copyChanged = byId['btn-copy-changed'];
	assert.equal(copyChanged.disabled, true);

	await copyAll.listeners.click();
	const initial = JSON.parse(copied);
	assert.equal(initial.format, 'noise-field/gui-parameters');
	assert.equal(initial.scene.layers.length, 4);
	assert.equal(initial.scene.layers[0].opacity, 1);
	assert.ok(copied.length < 10000);
	assert.equal(initial.scene.layers[0].ox, undefined);

	checkpoint.listeners.click();
	assert.equal(copyChanged.disabled, false);
	g('app.toggleEditor(true)');
	const slope = g('panel.genRefs.slopeSlider.input');
	slope.value = '2.35';
	slope.listeners.input();
	await copyChanged.listeners.click();
	assert.equal(copied, 'layer[1].generator.slope=2.35');
	checkpoint.listeners.click();
	await copyChanged.listeners.click();
	assert.equal(copied, 'layer[1].generator.slope=2.35', 'an unchanged checkpoint leaves the clipboard alone');
	assert.match(byId['hud-status'].textContent, /No parameters changed/);
});

test('checkpoint and copy changed flush a preset swap that is still yielding to the paint frame', async () => {
	let copied = '';
	const { sandbox, byId, raf, timers } = boot({ navigator: { clipboard: { async writeText(text) { copied = text; } } } });
	const g = code => vm.runInContext(code, sandbox);
	const checkpoint = byId['btn-param-checkpoint'];
	const copyChanged = byId['btn-copy-changed'];
	g("loadBuiltinPreset('3d-gilded-orbit')");

	// The preset picker defers the swap; the user checkpoints in that same frame.
	byId['preset-select'].value = '3d-gilded-orbit-2';
	byId['preset-select'].listeners.change();
	assert.equal(g('app.world.lighting.softness'), 0.016, 'the swap has not landed yet');
	checkpoint.listeners.click();
	assert.equal(g('app.world.lighting.softness'), 0.02, 'the checkpoint flushed the queued swap');
	assert.equal(g('app.pendingWork'), null);
	drain(raf, timers);
	assert.equal(g('app.world.lighting.softness'), 0.02, 'the stale frame callback does not swap again');

	await copyChanged.listeners.click();
	assert.match(byId['hud-status'].textContent, /No parameters changed/);

	// An edit made after the flush still diffs against the landed gilded orbit 2 scene.
	g('app.world.lighting.softness = 0.03, app.world.layers[1].material.thickness = 0.12');
	await copyChanged.listeners.click();
	assert.equal(copied, 'layer[2].material.thickness=0.12\nlighting.softness=0.03');
});

test('queued scene jobs collapse so only the newest one rebuilds the world', () => {
	const { sandbox, byId, raf, timers } = boot();
	const g = code => vm.runInContext(code, sandbox);
	byId['preset-select'].value = '3d-gilded-orbit';
	byId['preset-select'].listeners.change();
	byId['preset-select'].value = '3d-gilded-orbit-2';
	byId['preset-select'].listeners.change();
	drain(raf, timers);
	assert.equal(g('app.world.name'), '3D · gilded orbit');
	drain(raf, timers);
	assert.equal(g('app.world.name'), '3D · gilded orbit', 'the superseded swap never rebuilds the world');
	assert.equal(g('app.world.layers.length'), 3);
	assert.equal(g('app.world.lights.length'), 0);
	assert.equal(g('cursorLight.z'), 0);
});


test('failed GPU setup keeps the untouched CPU canvas and reports fallback', async () => {
	let candidate;
	const { sandbox, byId } = boot({ search: '?renderer=wgpu', navigator: { gpu: {} }, setup: (s) => {
		s.createWgpuRenderer = async (canvas) => { candidate = canvas; return null; };
	} });
	const original = byId.canv;
	await new Promise(setImmediate);
	assert.notEqual(candidate, original);
	assert.equal(byId.canv, original);
	assert.equal(vm.runInContext('app.renderer.presentation', sandbox), 'cpu');
	assert.match(byId['hud-status'].textContent, /WebGPU unavailable/);
});

test('light override follows built-in scenes and restores each scene lighting', () => {
	const { sandbox, byId } = boot();
	const g = code => vm.runInContext(code, sandbox);
	g("loadBuiltinPreset('classic-lit')");
	assert.equal(g('app.world.lighting.mode'), 'surface');
	const sceneLights = JSON.stringify(g('captureLights(app.world)'));
	g("selectLightPreset('off', app.world)");
	assert.equal(g('app.world.lights.length'), 0);
	g("selectLightPreset('scene', app.world)");
	assert.equal(JSON.stringify(g('captureLights(app.world)')), sceneLights);
	g("selectLightPreset('duo', app.world)");
	g("loadBuiltinPreset('soft-lit')");
	assert.equal(g('app.world.lights.length'), 2);
	g("selectLightPreset('scene', app.world)");
	assert.equal(g('app.world.lights.length'), 1);
	assert.equal(g('app.world.lights[0].color[0]'), 0.55);
	g('app.newScene()');
	assert.equal(byId['light-preset-select'].value, 'scene');
});

test('rim presets select background-only or cursor-only light and restore cursor state after overrides', () => {
	const { sandbox } = boot();
	const g = code => vm.runInContext(code, sandbox);
	g("cursorLight.on = true; loadBuiltinPreset('rim-amber-glass')");
	assert.equal(g('cursorLight.on'), false);
	assert.equal(g('app.world.lighting.background'), true);
	assert.equal(g('app.world.lighting.ambient'), 0);
	assert.equal(g('app.world.lights.length'), 0);
	g("loadBuiltinPreset('rim-cursor-veil')");
	assert.equal(g('cursorLight.on'), true);
	assert.equal(g('cursorLight.z'), 3);
	assert.equal(g('app.world.lighting.background'), false);
	assert.equal(g('app.world.lighting.ambient'), 0);
	assert.equal(g('app.world.lights.length'), 0);
	g("selectLightPreset('warm', app.world)");
	assert.equal(g('cursorLight.on'), false);
	g("selectLightPreset('scene', app.world)");
	assert.equal(g('cursorLight.on'), true);
	assert.equal(g('app.world.lights.length'), 0);
	g("loadBuiltinPreset('rim-amber-glass')");
	assert.equal(g('cursorLight.on'), false);
});

test('quick access dock applies global rim controls and keeps light settings across scene changes', () => {
	const { sandbox, byId } = boot({ innerWidth: 500 });
	const g = code => vm.runInContext(code, sandbox);
	const refs = g('quickAccessState.refs');
	const input = (slider, value) => { slider.input.value = String(value); slider.input.listeners.input(); };
	assert.equal(byId['quick-access'].hidden, true, 'narrow screens keep the dock closed until requested');
	g('app.toggleQuickAccess()');
	assert.equal(byId['quick-access'].hidden, false, 'the header control opens it on narrow screens');

	// Solid shading keeps the shared rim controls available; Backlight is thin-sheet only.
	g('app.switchView("solid")');
	refs.cursor.input.checked = true;
	refs.cursor.input.listeners.change();
	input(refs.rim, 0.8);
	input(refs.backlight, 0.65);
	input(refs.rimWidth, 9);
	assert.ok(g('app.world.layers.every(layer => layer.material.rim === 0.8 && layer.material.transmission === 0.65)'));
	assert.equal(g('app.viewKey()'), 'solid');
	assert.equal(g('app.world.lighting.mode'), 'surface');
	assert.equal(g('app.world.lighting.rimWidth'), 9);

	g('app.world.lighting.ambient = 0.41; app.world.lighting.background = true; app.world.lightShadow = "off"; cursorLight.z = 2; cursorLight.i = 1.8; cursorLight.color = [0.2, 0.4, 1]; cursorLight.radius = 0.45; spawnLight(app.world, 0.3, 0.6, 1, 0.7)');
	refs.keep.input.checked = true;
	refs.keep.input.listeners.change();
	g("loadBuiltinPreset('rim-amber-glass')");
	assert.equal(g('app.world.lighting.mode'), 'surface');
	assert.equal(g('app.world.lighting.ambient'), 0.41);
	assert.equal(g('app.world.lighting.background'), true);
	assert.equal(g('app.world.lighting.rimWidth'), 9);
	assert.equal(g('app.world.lightShadow'), 'off');
	assert.equal(g('app.world.lights.length'), 2, 'kept lights keep the Solid key light plus the scene light');
	assert.equal(g('cursorLight.on'), true);
	assert.equal(g('cursorLight.z'), 2);
	assert.equal(g('cursorLight.color[2]'), 1);
	assert.ok(g('app.world.layers.every(layer => layer.material.rim === 0.8 && layer.material.transmission === 0.65)'));

	g('app.newScene()');
	assert.equal(g('app.world.lighting.rimWidth'), 9, 'new scenes retain the quick-access width');
	assert.ok(g('app.world.layers.every(layer => layer.material.rim === 0.8 && layer.material.transmission === 0.65)'));

	// Solid extrudes the kept world and keeps the rim/backlight values for Flat.
	g('app.switchView("solid")');
	assert.equal(g('app.viewKey()'), 'solid');
	assert.ok(g("app.world.layers.every(layer => layer.material.thickness > 0 && layer.material.rim === 0.8)"));
	g('app.switchView("flat")');
	assert.equal(g('app.world.lighting.mode'), 'emission');
	assert.ok(g("app.world.layers.every(layer => layer.material.thickness === 0 && layer.material.rim === 0.8)"));
	g('app.switchView("solid")');
	assert.equal(g('app.world.lighting.mode'), 'surface');
	assert.ok(g("app.world.layers.every(layer => layer.material.thickness > 0 && layer.material.rim === 0.8)"));

	refs.keep.input.checked = false;
	refs.keep.input.listeners.change();
	g("loadBuiltinPreset('rim-amber-glass')");
	assert.equal(g('app.world.layers[0].material.rim'), 1, 'turning keep off restores the next scene recipe');
	assert.equal(g('app.world.layers[0].material.transmission'), 0.72);
	assert.equal(g('lightKeepState.enabled'), false);

	g('app.toggleQuickAccess()');
	assert.equal(byId['quick-access'].hidden, true);
	g('app.toggleQuickAccess()');
	assert.equal(byId['quick-access'].hidden, false);

	g('cursorLight.z = 3; app.toggleEditor(true)');
	g('panel.rowRefs[0].el.children.find(b => b.title === "Remove").listeners.click({ stopPropagation() {} })');
	assert.equal(g('cursorLight.z'), 2, 'removing a layer clamps the cursor before the next size gesture');
	g('setKeepLightSettings(true, app.world); app.toggleEditor(false)');
	g('const oneLayer = captureScene(); oneLayer.world.layers.length = 1; restoreScene(oneLayer)');
	assert.equal(g('cursorLight.z'), 1, 'restoring a smaller stack bounds the kept cursor immediately');
	g('cursorLightGesture(-50, 0, false, true, app.world.layers.length)');
	assert.equal(g('cursorLight.z'), 1, 'resizing does not shift the source in depth');
});

test('solid material controls keep rim active and disable thin-sheet backlight, mirror visible layers and toggle from HUD', () => {
	const { sandbox, byId } = boot();
	const g = code => vm.runInContext(code, sandbox);
	const input = (slider, value) => { slider.input.value = String(value); slider.input.listeners.input(); };
	let renders = 0;
	g('app.renderer').render = () => { renders++; };

	// Preset selector lists a dedicated Solid optgroup and every preset option.
	const optgroups = byId['preset-select'].children.map(n => n.label);
	assert.deepEqual(optgroups, ['Playground', 'Solid', '3D', 'Match']);
	const optionCount = byId['preset-select'].children.reduce((n, grp) => n + grp.children.length, 0);
	assert.equal(optionCount, g('BUILTIN_PRESETS.length'));

	// Per-layer Editor controls: rim applies to contours; only Backlight disables while solid.
	g('app.toggleEditor(true)');
	const mat = g('panel.matRefs');
	input(mat.rim, 0.75);
	input(mat.transmission, 0.4);
	assert.equal(mat.rim.input.disabled, false);
	assert.equal(mat.transmission.input.disabled, false);
	assert.equal(mat.edgeWidth.input.disabled, true, 'bevel disabled at thickness 0');
	assert.match(mat.edgeNote.textContent, /sharp.*shadow-only/i);
	assert.equal(mat.thinNote.hidden, true);
	assert.equal(g('app.viewKey()'), 'flat');

	input(mat.thickness, 0.5);
	assert.equal(mat.rim.input.disabled, false, 'rim remains available for solid contours');
	assert.equal(mat.transmission.input.disabled, true, 'backlight remains thin-sheet only');
	assert.equal(mat.thinNote.hidden, false);
	assert.equal(mat.edgeWidth.input.disabled, true, 'bevel stays disabled for the Flat edge profile');
	assert.equal(g('app.world.layers[0].material.rim'), 0.75, 'saved rim retained while solid');
	assert.equal(g('app.world.layers[0].material.transmission'), 0.4, 'saved backlight retained while solid');
	assert.equal(g('app.viewKey()'), 'solid');

	// Switch to Chamfer (<) and Rounded; bevel unlocks and updates width.
	assert.deepEqual(Array.from(mat.edgeSeg.el.children, b => b.textContent), ['Flat', '<', 'Rounded']);
	mat.edgeSeg.el.children[1].listeners.click();
	assert.equal(g('app.world.layers[0].material.edge'), 'chamfer');
	assert.equal(mat.edgeWidth.input.disabled, false);
	input(mat.edgeWidth, 14);
	assert.equal(g('app.world.layers[0].material.edgeWidth'), 14);

	// Returning thickness to 0 enables thin-sheet Backlight with its saved value.
	input(mat.thickness, 0);
	assert.equal(mat.rim.input.disabled, false);
	assert.equal(mat.transmission.input.disabled, false);
	assert.equal(+mat.rim.input.value, 0.75);
	assert.equal(+mat.transmission.input.value, 0.4);
	assert.equal(mat.edgeWidth.input.disabled, true);
	assert.equal(g('app.viewKey()'), 'flat');

	// The top-bar Solid view extrudes every visible layer, turns on Surface lighting with a
	// spotlight for unlit scenes, and Flat puts the emission look back.
	assert.equal(g('app.world.lighting.mode'), 'emission');
	const out = { ok: true };
	g('app.switchView("solid")');
	assert.equal(g('app.viewKey()'), 'solid');
	assert.equal(g('app.world.lighting.mode'), 'surface');
	assert.ok(g('app.world.lights.length') > 0);
	assert.ok(g('app.world.layers.every(l => l.material.thickness > 0)'));
	assert.equal(g('app.world.layers[0].material.rim'), 0.75);
	g('app.switchView("flat")');
	assert.equal(g('app.viewKey()'), 'flat');
	assert.equal(g('app.world.lighting.mode'), 'emission');
	assert.equal(g('app.world.lights.length'), 0);
	assert.ok(g('app.world.layers.every(l => l.material.thickness === 0)'));
	assert.equal(g('app.world.layers[0].material.rim'), 0.75);
	assert.equal(out.ok, true);

	// Light dock mirrors visible layers only and never overwrites per-layer recipes on load.
	g("loadBuiltinPreset('solid-cursor-relief')");
	const dock = g('quickAccessState.refs');
	assert.equal(JSON.stringify(g('app.world.layers.map(l => l.material.edge)')), JSON.stringify(['rounded', 'chamfer', 'rounded']));
	assert.equal(JSON.stringify(g('app.world.layers.map(l => l.material.thickness)')), JSON.stringify([0.2, 0.2, 0.2]));
	assert.ok(dock.edge.el.children.every(b => !b.classList.contains('on')), 'mixed edge profiles leave no false highlight');
	assert.equal(dock.rim.input.disabled, false);
	assert.equal(dock.backlight.input.disabled, true);
	assert.equal(g('app.viewKey()'), 'solid');

	g('app.world.layers[1].visible = false');
	input(dock.thickness, 0.35);
	dock.edge.el.children[1].listeners.click();
	input(dock.edgeWidth, 16);
	assert.equal(g('app.world.layers[0].material.thickness'), 0.35);
	assert.equal(g('app.world.layers[2].material.thickness'), 0.35);
	assert.equal(g('app.world.layers[0].material.edge'), 'chamfer');
	assert.equal(g('app.world.layers[2].material.edgeWidth'), 16);
	assert.equal(g('app.world.layers[1].material.thickness'), 0.2, 'hidden layer stays untouched');
	assert.equal(g('app.world.layers[1].material.edgeWidth'), 9, 'hidden layer bevel stays untouched');

	// Flat remembers per-layer slab settings; Solid restores them, and a preset keeps the active view.
	g("loadBuiltinPreset('solid-flat-slabs')");
	assert.equal(g('app.viewKey()'), 'solid');
	g('app.switchView("flat")');
	assert.ok(g('app.world.layers.every(l => l.material.thickness === 0)'));
	g('app.switchView("solid")');
	assert.equal(JSON.stringify(g('app.world.layers.map(l => [l.material.thickness, l.material.edge])')), JSON.stringify([[0.2, 'flat'], [0.2, 'flat'], [0.2, 'flat']]));
	g("app.setMode('match')");
	assert.equal(g('app.viewKey()'), null);
	g('app.switchView("flat")');
	assert.equal(g('app.mode'), 'playground');
	assert.equal(g('app.viewKey()'), 'flat');
});

test('3D radio sits by Solid, stays disabled without WebGPU, and opens the Camera panel with a 3D renderer', async () => {
	const { sandbox, byId } = boot();
	const g = code => vm.runInContext(code, sandbox);
	const radio3d = () => g('viewSwitchState.pressed["3d"]');
	// CPU renderer: no 3D, radio disabled, the switch reports why and stays put.
	assert.equal(g('app.renderer.has3D'), false);
	assert.equal(radio3d().disabled, true);
	assert.equal(radio3d().title, 'Requires WebGPU');
	assert.equal(byId['btn-camera'].hidden, true);
	assert.equal(g('app.switchView("3d")'), false);
	assert.equal(g('app.mode'), 'playground');
	assert.equal(g('app.viewKey()'), 'flat');
	assert.match(byId['hud-status'].textContent, /WebGPU/);
	// A 3D preset on CPU loads its layers into Playground; their thickness reads as Solid.
	g("loadBuiltinPreset('3d-flat-canyon')");
	assert.equal(g('app.mode'), 'playground');
	assert.equal(g('app.viewKey()'), 'solid');
	assert.ok(g("app.world.layers.every(l => l.material.thickness > 0)"));
	g('app.switchView("flat")');
	assert.equal(g('app.viewKey()'), 'flat');
	assert.ok(g("app.world.layers.every(l => l.material.thickness === 0)"));

	// WebGPU renderer: radio enabled, the switch routes to render3D, Camera panel opens.
	const gpu = boot({ navigator: { gpu: {} }, setup: (s) => {
		s.createWgpuRenderer = async () => ({ presentation: 'sdr', has3D: true, render() {}, render3D() {}, renderMatch() {}, refreshMatch() {}, wordMask() {}, dispose() {}, surfaceStatus: () => '' });
	} });
	await new Promise(setImmediate);
	const gg = code => vm.runInContext(code, gpu.sandbox);
	const gb = gpu.byId;
	const gpuRadio = () => gg('viewSwitchState.pressed["3d"]');
	gg('app.switchView("3d")');
	assert.equal(gg('app.mode'), 'scene3d');
	assert.equal(gg('app.viewKey()'), '3d');
	assert.equal(gpuRadio().disabled, false);
	assert.equal(gpuRadio().classList.contains('on'), true);
	assert.ok(gg('app.world.layers.every(l => l.material.thickness > 0)'), '3D extrudes the stack');
	assert.equal(gb['btn-camera'].hidden, false);
	assert.equal(gb['camera-panel'].hidden, true);
	gg('app.toggleControls("camera")');
	assert.equal(gb['camera-panel'].hidden, false);
	assert.equal(gb['btn-camera'].classList.contains('on'), true);
	gg('app.toggleControls("camera")');
	assert.equal(gb['camera-panel'].hidden, true);
	gg('app.switchView("solid")');
	assert.equal(gg('app.mode'), 'playground');
	assert.equal(gb['btn-camera'].hidden, true);
	assert.equal(gb['camera-panel'].hidden, true);
	gg("loadBuiltinPreset('3d-ceramic-lattice')");
	assert.equal(gg('app.mode'), 'scene3d', 'a 3D preset opens its own orbit');
	assert.equal(gg('app.camera.yaw'), 0.42);
	gg('app.switchView("3d")');
	assert.equal(gg('app.mode'), 'scene3d');
	assert.equal(gg('app.camera.meshQuality'), 'medium', 'entering 3D restores the Camera-panel detail');
	// A Flat preset loads its own top-down look; one 3D click orbits it in place.
	gg("loadBuiltinPreset('classic-lit')");
	assert.equal(gg('app.mode'), 'playground');
	assert.equal(gg('app.viewKey()'), 'flat');
	gg('app.switchView("3d")');
	assert.equal(gg('app.mode'), 'scene3d');
	assert.ok(gg('app.world.layers.every(l => l.material.thickness > 0)'));
});

test('Quick access switches the Wireframe view and keeps it a 3D presentation', async () => {
	const gpu = boot({ navigator: { gpu: {} }, setup: (s) => {
		s.createWgpuRenderer = async () => ({ presentation: 'sdr', has3D: true, render() {}, render3D() {}, renderMatch() {}, refreshMatch() {}, wordMask() {}, dispose() {}, surfaceStatus: () => '' });
	} });
	await new Promise(setImmediate);
	const g = code => vm.runInContext(code, gpu.sandbox);
		// Wide screens open the dock at boot; a renderer swap resyncs it.
	g('app.syncUi()');
	const refs = g('quickAccessState.refs');
	assert.equal(gpu.byId['quick-access'].hidden, false);
	assert.equal(refs.wire.input.disabled, false);
	assert.equal(refs.wire.input.checked, false);

	refs.wire.input.checked = true;
	refs.wire.input.listeners.change();
	drain(gpu.raf, gpu.timers);
	assert.equal(g('app.mode'), 'scene3d');
	assert.equal(g('app.viewKey()'), 'wire');
	assert.equal(g('app.cameraOptions.wireOnly'), true);
	assert.equal(g('viewSwitchState.pressed["3d"].classList.contains("on")'), true, 'the 3D radio stays pressed for its wireframe presentation');

	// The radio group still leaves the presentation: Wireframe is 3D-only, not a fourth mode.
	g('app.switchView("solid")');
	assert.equal(g('app.viewKey()'), 'solid');
	assert.equal(g('app.cameraOptions.wireOnly'), false);
	refs.wire.input.checked = true;
	refs.wire.input.listeners.change();
	drain(gpu.raf, gpu.timers);
	assert.equal(g('app.viewKey()'), 'wire');
	g('app.switchView("3d")');
	assert.equal(g('app.viewKey()'), '3d', 'a plain 3D switch drops the edges-only presentation');
	assert.equal(g('app.cameraOptions.wireOnly'), false);
	g('app.switchView("wire")');
	assert.equal(g('app.viewKey()'), 'wire');
	g('app.setMode("playground")');
	assert.equal(g('app.cameraOptions.wireOnly'), false, 'leaving 3D never keeps a hidden wireframe mode');
});

test('Wireframe view is unreachable without WebGPU', () => {
	const { sandbox, byId } = boot();
	const g = code => vm.runInContext(code, sandbox);
	g('app.syncUi()');
	const refs = g('quickAccessState.refs');
	assert.equal(refs.wire.input.disabled, true, 'the dock disables the view instead of failing on click');
	assert.equal(g('app.switchView("wire")'), false);
	assert.notEqual(g('app.mode'), 'scene3d');
	assert.equal(byId['quick-access'].hidden, false);
});

test('3D wheel defaults to light depth and Ctrl+wheel zooms the camera', async () => {
	const gpu = boot({ navigator: { gpu: {} }, setup: (s) => {
		s.createWgpuRenderer = async () => ({ presentation: 'sdr', has3D: true, render() {}, render3D() {}, renderMatch() {}, refreshMatch() {}, wordMask() {}, dispose() {}, surfaceStatus: () => '' });
	} });
	await new Promise(setImmediate);
	const g = code => vm.runInContext(code, gpu.sandbox);
	g('app.switchView("3d")');
	g('app.cameraDolly = factor => { app.cameraDollyFactor = factor; }; app.lightWheel = (delta, shift) => { app.lightWheelCall = [delta, shift]; };');
	const wheel = gpu.byId.canv.listeners.wheel;
	const fire = (modifiers) => {
		let prevented = false;
		wheel({ deltaMode: 0, deltaY: 100, ctrlKey: false, altKey: false, shiftKey: false, preventDefault() { prevented = true; }, ...modifiers });
		assert.equal(prevented, true);
	};
	fire({});
	assert.equal(JSON.stringify(g('app.lightWheelCall')), '[1,false]');
	fire({ shiftKey: true });
	assert.equal(JSON.stringify(g('app.lightWheelCall')), '[1,true]');
	fire({ ctrlKey: true });
	assert.ok(Math.abs(g('app.cameraDollyFactor') - Math.exp(0.14)) < 1e-12);
	assert.equal(JSON.stringify(g('app.lightWheelCall')), '[1,true]', 'Ctrl+wheel does not adjust the light');
	const move = gpu.byId.canv.listeners.pointermove;
	g('updateCamera3d(app.camera, 2); cursorLight.z = 1; cursorLight.i = 1; cursorLight.radius = 0.3;');
	move({ clientX: 200, clientY: 120 });
	move({ clientX: 240, clientY: 160, shiftKey: true });
	const { x, y, z } = g('cursorLight');
	assert.ok(Math.abs(z - (1 + g('app.world.layers.length') / 10)) < 1e-9);
	const hit = [];
	const ray = g('camera3dRay(app.camera, 240 / 800, 120 / 400)');
	assert.ok(g('camera3dPlaneHit')(ray, z * g('effectiveDepthScale(app.world)'), hit));
	assert.ok(Math.abs(x - (hit[0] / 2 + 0.5)) < 1e-9, 'Shift follows screen X through the tilted camera');
	assert.ok(Math.abs(y - (hit[1] + 0.5)) < 1e-9, 'Shift holds screen Y even as depth changes');
	move({ clientX: 280, clientY: 140, ctrlKey: true });
	assert.equal(g('cursorLight.x'), x, 'Ctrl hover freezes position while changing size');
	assert.equal(g('cursorLight.y'), y);
	assert.ok(Math.abs(g('cursorLight.radius') - 0.3 * Math.exp(0.24)) < 1e-9);
	assert.ok(Math.abs(g('cursorLight.i') - 1.145) < 1e-9, 'vertical motion brightens independently of the horizontal size change');
	move({ clientX: 280, clientY: 120, ctrlKey: true });
	assert.equal(g('cursorLight.radius'), 0.3 * Math.exp(0.24), 'vertical movement does not change size');
	assert.ok(Math.abs(g('cursorLight.i') - 1.29) < 1e-9, 'upward vertical movement brightens');
});

test('view switches keep the render loop alive for subsequent quick-access edits', async () => {
	const cancelled = new Set();
	let renders = 0;
	const { sandbox, raf } = boot({ navigator: { gpu: {} }, setup: (s) => {
		s.cancelAnimationFrame = id => cancelled.add(id);
		s.createWgpuRenderer = async () => ({ presentation: 'sdr', has3D: true,
			render() { renders++; }, render3D() { renders++; }, renderMatch() {},
			refreshMatch() {}, wordMask() {}, dispose() {}, surfaceStatus: () => '' });
	} });
	await new Promise(setImmediate);
	const g = code => vm.runInContext(code, sandbox);
	for (const view of ['solid', '3d', 'flat']) {
		g(`app.switchView('${view}')`);
		const scheduled = g('app.anim');
		assert.equal(cancelled.has(scheduled), false, `${view} must not cancel the render loop`);
		const before = renders;
		const refs = g('quickAccessState.refs');
		refs.rimWidth.input.value = '7';
		refs.rimWidth.input.listeners.input();
		assert.equal(g('app.world.lighting.rimWidth'), 7);
		raf[scheduled - 1](100);
		assert.equal(renders, before + 1, `quick-access edits render in ${view}`);
	}
});
