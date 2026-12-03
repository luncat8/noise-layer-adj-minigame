// owns: boot wiring smoke for shared scripts and mode switching
// edit for: load order, boot, and scene dispatch regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function ctxStub() {
	const noop = () => {};
	return new Proxy({
		createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
		getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		measureText: () => ({ width: 100 }),
		createPattern: () => ({})
	}, { get(t, k) { return k in t ? t[k] : noop; }, set() { return true; } });
}

function makeEl(tag) {
	return {
		tagName: tag, style: {}, dataset: {}, value: '', textContent: '', innerHTML: '',
		hidden: false, checked: true, width: 0, height: 0,
		classList: { add() {}, remove() {}, toggle() {} },
		addEventListener() {}, removeEventListener() {}, setAttribute() {}, focus() {},
		showModal() {}, close() {}, appendChild() {}, replaceChildren() {},
		querySelector() { return makeEl('div'); }, querySelectorAll() { return []; },
		getBoundingClientRect() { return { width: 800, height: 400, left: 0, top: 0 }; },
		getContext() { return ctxStub(); },
		hasPointerCapture() { return false; }, setPointerCapture() {}
	};
}

function boot() {
	const byId = {};
	const document = {
		getElementById(id) { return byId[id] || (byId[id] = makeEl('div')); },
		body: makeEl('body'),
		createElement(tag) { return makeEl(tag); },
		querySelectorAll() { return [makeEl('button'), makeEl('button')]; }
	};
	byId.artCanvas = makeEl('canvas');
	const sandbox = { document, window: { addEventListener() {} }, requestAnimationFrame() {}, ResizeObserver: class { observe() {} }, console, Math, Date, btoa, atob };
	sandbox.globalThis = sandbox;
	vm.createContext(sandbox);
	for (const f of ['noise.js', 'renderer.js', 'editor.js', 'ui.js', 'match.js', 'match-controls.js', 'png.js', 'scene.js', 'scene-file.js', 'presets.js', 'main.js']) {
		vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: f });
	}
	return sandbox;
}

test('boot, playground render, match generate+render, and mode switch run clean', () => {
	const sandbox = boot();
	const panel = id => sandbox.document.getElementById(id);
	sandbox.renderFrame(16);
	assert.equal(panel('matchPanel').hidden, true);
	sandbox.setMode('match');
	assert.equal(panel('matchPanel').hidden, false);
	sandbox.renderFrame(32);
	sandbox.renderFrame(48);
	assert.ok(['DRIFT', 'CLOSE', 'HOLD', 'MATCHED', 'LOCKED'].includes(panel('matchStatus').textContent));
	assert.match(panel('driftFill').style.transform, /^scaleX\(/);
	sandbox.setMode('playground');
	assert.equal(panel('matchPanel').hidden, true);
	sandbox.renderFrame(64);
});

test('scene API round-trips settings and match bytes, rejects invalid data atomically', () => {
	const sandbox = boot();
	vm.runInContext(`
		app.paused = true;
		app.depth = 0.37;
		app.layers[0].visible = false;
		app.layers[1].distribution = 'brown';
		app.layers[1].color = 'rgb';
		app.layers[1].holeSize = 64;
		app.layers[2].x = -12.375;
		app.layers[2].vy = -24.25;
	`, sandbox);
	const initial = sandbox.captureScene();
	assert.equal(initial.controls.dial, 'follow');
	assert.equal(initial.controls.autoPrecision, false);
	assert.equal(initial.controls.adaptiveTime, true);
	sandbox.restoreScene(initial);
	assert.deepEqual(sandbox.captureScene(), initial);
	for (const size of [128, 256, 512]) {
		sandbox.setMode('match');
		sandbox.setMatchSize(size);
		sandbox.setMatchHidden('speed');
		sandbox.nudgeMatch(17.25, -3.5);
		sandbox.setDialMode('polar');
		sandbox.setFine(true);
		sandbox.setAssist('distance');
		const before = sandbox.captureScene();
		sandbox.restoreScene(before);
		assert.deepEqual(sandbox.captureScene(), before);
	}
	const before = sandbox.captureScene();
	const legacy = structuredClone(before);
	delete legacy.controls.adaptiveTime;
	delete legacy.controls.dial;
	sandbox.restoreScene(legacy);
	assert.equal(sandbox.captureScene().controls.adaptiveTime, true);
	assert.equal(sandbox.captureScene().controls.dial, 'follow');
	sandbox.restoreScene(before);
	const mutations = [
		data => { data.version = 2; },
		data => { data.mode = 'unknown'; },
		data => { data.depth = NaN; },
		data => { data.paused = 'yes'; },
		data => { data.layers.pop(); },
		data => { data.layers[0].pixels = 'AAAA'; },
		data => { data.layers[3].distribution = 'invalid'; },
		data => { data.layers[3].vx = Infinity; },
		data => { data.match.size = 8192; },
		data => { data.match.target = [0]; },
		data => { data.match.upperVel = [0, 0]; },
		data => { data.match.mask = btoa('x'.repeat(data.match.size ** 2)); },
		data => { data.controls.dial = 'invalid'; },
		data => { data.controls.assist = 'invalid'; },
		data => { data.controls.fine = 1; },
		data => { data.controls.adaptiveTime = 'yes'; }
	];
	for (const mutate of mutations) {
		const data = structuredClone(before);
		mutate(data);
		assert.throws(() => sandbox.restoreScene(data));
		assert.deepEqual(sandbox.captureScene(), before);
	}
});

test('all built-in recipes prepare deterministically, load atomically and preserve the other mode', () => {
	const sandbox = boot();
	const { BUILTIN_PRESETS } = require('../presets.js');
	assert.equal(new Set(BUILTIN_PRESETS.map(preset => preset.id)).size, BUILTIN_PRESETS.length);
	vm.runInContext('app.paused = true', sandbox);
	for (const recipe of BUILTIN_PRESETS) {
		const before = sandbox.captureScene();
		const built = sandbox.buildPresetScene(recipe.id);
		assert.deepEqual(built, sandbox.buildPresetScene(recipe.id));
		assert.deepEqual(sandbox.captureScene(), before);
		sandbox.loadBuiltinPreset(recipe.id);
		const after = sandbox.captureScene();
		assert.equal(after.mode, recipe.mode);
		assert.equal(after.paused, before.paused);
		if (recipe.mode === 'playground') {
			assert.deepEqual(after.match, before.match);
			assert.deepEqual(after.controls, before.controls);
			assert.equal(after.depth, recipe.depth);
			for (let index = 0; index < after.layers.length; index++) {
				const layer = after.layers[index];
				const offset = recipe.offsets ? recipe.offsets[index] : [0, 0];
				assert.equal(layer.visible, true);
				assert.deepEqual([layer.x, layer.y], offset);
				assert.deepEqual([layer.vx, layer.vy], recipe.vectors[index]);
			}
		} else {
			assert.deepEqual(after.layers, before.layers);
			assert.equal(after.depth, before.depth);
			assert.equal(after.match.word, recipe.word);
			assert.equal(after.match.hidden, recipe.hidden);
			assert.equal(after.controls.assist, recipe.assist);
		}
	}
	const before = sandbox.captureScene();
	assert.throws(() => sandbox.loadBuiltinPreset('missing'), /Unknown/);
	assert.deepEqual(sandbox.captureScene(), before);
	vm.runInContext('app.paused = false', sandbox);
	sandbox.loadBuiltinPreset(BUILTIN_PRESETS[0].id);
	assert.equal(sandbox.captureScene().paused, false);
});
