// owns: phase-3 light-source state, persistence, carrier rules and demo preset
// edit for: lighting defaults, occlusion math, reattachment and round-trip
const test = require('node:test');
const assert = require('node:assert/strict');
const noise = require('../noise.js');
Object.assign(globalThis, noise);
const world = require('../world.js');
Object.assign(globalThis, world);
const lighting = require('../lighting.js');
Object.assign(globalThis, lighting);
const scene = require('../scene.js');
Object.assign(globalThis, scene);
const match = require('../match.js');
Object.assign(globalThis, match);
const presets = require('../presets.js');
Object.assign(globalThis, presets);

function matchState(size = 256, hidden = 'speed') {
	const s = { generated: true, size, hidden, word: 'DRIFT', seed: 12345, angle: 0, speed: 40, target: [0, 0], upperVel: [0, 0], lx: 12.5, ly: 34.25, ux: 20, uy: 8, lower: null, mask: null, upper: null };
	match.pickPuzzle(s, match.seededRandom(77));
	s.lx = 12.5; s.ly = 34.25; s.ux = 20; s.uy = 8;
	match.buildSceneTiles(s, (i) => ((i % size) > 30 && (i % size) < size - 30 ? 1 : 0));
	return s;
}

test('newScene and legacy presets ship all lighting off by default', () => {
	const w = world.newScene();
	assert.deepEqual(w.lighting, { dim: false, background: false, deep: false });
	const built = presets.buildPresetScene('classic', { mode: 'playground', paused: false, world: w, match: matchState(), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } });
	assert.deepEqual(built.world.lighting, { dim: false, background: false, deep: false });
});

test('prepareLighting defaults legacy scenes to all off and rejects malformed values', () => {
	assert.deepEqual(lighting.prepareLighting(undefined), { dim: false, background: false, deep: false });
	assert.deepEqual(lighting.prepareLighting(null), { dim: false, background: false, deep: false });
	assert.deepEqual(lighting.prepareLighting({}), { dim: false, background: false, deep: false });
	assert.deepEqual(lighting.prepareLighting({ dim: true }), { dim: true, background: false, deep: false });
	assert.deepEqual(lighting.prepareLighting({ background: true, deep: true }), { dim: false, background: true, deep: true });
	assert.throws(() => lighting.prepareLighting('on'), /lighting/);
	assert.throws(() => lighting.prepareLighting({ dim: 'yes' }), /lighting/);
	assert.throws(() => lighting.prepareLighting(42), /lighting/);
});

test('pickCarrier reattaches on hide, remove and reorder', () => {
	const w = world.newScene();
	const carrier = lighting.pickCarrier(w);
	assert.equal(carrier.index, w.layers.length - 1);
	assert.equal(carrier.layer, w.layers[w.layers.length - 1]);
	// Hiding every layer removes the carrier entirely.
	w.layers.forEach((l) => (l.visible = false));
	assert.equal(lighting.pickCarrier(w), null);
	// Re-showing a middle layer reattaches to it.
	w.layers[1].visible = true;
	assert.equal(lighting.pickCarrier(w).index, 1);
	w.layers[2].visible = true;
	const deep = w.layers[2];
	assert.equal(lighting.pickCarrier(w).layer, deep);
	w.layers.splice(2, 1);
	assert.equal(lighting.pickCarrier(w).layer, w.layers[1]);
	w.layers.unshift(w.layers.pop());
	assert.equal(lighting.pickCarrier(w).index, 2);
});

test('transmissionProduct multiplies (1 - alpha*opacity) over layers deep-to-front', () => {
	assert.equal(lighting.transmissionProduct([]), 1);
	assert.equal(lighting.transmissionProduct([0, 0, 0]), 1);
	assert.equal(lighting.transmissionProduct([1, 1, 1]), 0);
	assert.ok(Math.abs(lighting.transmissionProduct([0.5, 0.5]) - 0.25) < 1e-9);
	assert.ok(Math.abs(lighting.transmissionProduct([0.5, 0.5, 0.5]) - 0.125) < 1e-9);
	// Blend mode does not exempt a layer from occlusion.
	assert.ok(Math.abs(lighting.transmissionProduct([1]) - 0) < 1e-9);
});

test('background source is screen-fixed and carrier source rides the layer transform', () => {
	const s = lighting.backgroundSource(800, 400);
	assert.equal(s.cx, 400);
	assert.equal(s.cy, 200);
	assert.equal(s.radius, 0.55 * 400);
	const l = { ox: 50, oy: 70, scale: 2 };
	const c = lighting.carrierSource(l);
	assert.equal(c.cx, 50 + 0.5 * (noise.SPAN * 2));
	assert.equal(c.cy, 70 + 0.5 * (noise.SPAN * 2));
	assert.ok(c.radius < 0.5 * (noise.SPAN * 2), 'emitter patch stays inside one tile period');
});

test('scene round-trips lighting and a malformed value throws without partial apply', () => {
	const w = world.newScene();
	w.lighting = { dim: true, background: true, deep: false };
	const captured = scene.captureWorldScene(w);
	assert.deepEqual(captured.lighting, w.lighting);
	const prepared = scene.prepareWorldScene(captured);
	assert.deepEqual(prepared.lighting, w.lighting);
	// Malformed lighting in a scene must throw so restoreScene never swaps a partial object.
	const bad = JSON.parse(JSON.stringify(captured));
	bad.lighting = { dim: 'x' };
	assert.throws(() => scene.prepareWorldScene(bad), /lighting/);
	// Scene file path keeps the value through a full capture/prepare cycle.
	const full = scene.prepareScene(scene.captureScene({ mode: 'playground', paused: true, world: w, match: matchState(), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } }));
	assert.deepEqual(full.world.lighting, { dim: true, background: true, deep: false });
});

test('open-window preset demonstrates all three sources and stays deterministic', () => {
	const recipe = presets.BUILTIN_PRESETS.find((p) => p.id === 'openwindow');
	assert.deepEqual(recipe.lighting, { dim: true, background: true, deep: true });
	const current = { mode: 'playground', paused: false, world: world.newScene(), match: matchState(), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } };
	const a = presets.buildPresetScene('openwindow', current);
	const b = presets.buildPresetScene('openwindow', current);
	assert.deepEqual(a, b, 'deterministic preset');
	assert.deepEqual(a.world.lighting, { dim: true, background: true, deep: true });
	const prepared = scene.prepareScene(a);
	assert.deepEqual(prepared.world.lighting, { dim: true, background: true, deep: true });
});


test('all eight lighting combinations validate independently without aliasing', () => {
	for (let bits = 0; bits < 8; bits++) {
		const data = { dim: !!(bits & 1), background: !!(bits & 2), deep: !!(bits & 4) };
		const prepared = lighting.prepareLighting(data);
		assert.deepEqual(prepared, data);
		assert.notEqual(prepared, data);
	}
	for (const value of [[], true, { deep: 1 }, { background: null }, { dim: {} }]) {
		assert.throws(() => lighting.prepareLighting(value), /lighting/);
	}
});

test('a normalized anchor is deterministic, solid and moves with the carrier', () => {
	const pix = new Uint8ClampedArray(8 * 8 * 4);
	pix[(2 * 8 + 6) * 4 + 3] = 255;
	const anchor = lighting.lightAnchorFor(pix, 8);
	assert.deepEqual(anchor, [6.5 / 8, 2.5 / 8]);
	assert.deepEqual(lighting.lightAnchorFor(pix, 8), anchor);
	assert.equal(lighting.lightAnchorFor(pix, 8, anchor), anchor);
	const l = { ox: 12, oy: -4, scale: 0.5, lightAnchor: anchor };
	const source = lighting.carrierSource(l);
	l.ox += 37;
	l.scale *= 2;
	const moved = lighting.carrierSource(l);
	assert.equal(moved.cx, 49 + noise.SPAN * anchor[0]);
	assert.equal(moved.radius, source.radius * 2);
});
