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
	assert.deepEqual(w.lighting, { dim: false, background: false, deep: false, mode: 'emission', ambient: 0, depthScale: 1, softness: 0.02, quality: 'medium', indirect: 0, rimWidth: 4 });
	const built = presets.buildPresetScene('classic', { mode: 'playground', paused: false, world: w, match: matchState(), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } });
	assert.deepEqual(built.world.lighting, w.lighting);
});

test('prepareLighting defaults legacy scenes to emission mode and all off, and rejects malformed values', () => {
	const off = { dim: false, background: false, deep: false, mode: 'emission', ambient: 0, depthScale: 1, softness: 0.02, quality: 'medium', indirect: 0, rimWidth: 4 };
	assert.deepEqual(lighting.prepareLighting(undefined), off);
	assert.deepEqual(lighting.prepareLighting(null), off);
	assert.deepEqual(lighting.prepareLighting({}), off);
	assert.deepEqual(lighting.prepareLighting({ dim: true }), { ...off, dim: true });
	assert.deepEqual(lighting.prepareLighting({ background: true, deep: true }), { ...off, background: true, deep: true });
	assert.deepEqual(lighting.prepareLighting({ mode: 'surface', ambient: 0.4, depthScale: 2, softness: 0.5, quality: 'high', indirect: 0.2 }), { ...off, mode: 'surface', ambient: 0.4, depthScale: 2, softness: 0.04, quality: 'high', indirect: 0.2 });
	assert.equal(lighting.prepareLighting({ rimWidth: 12 }).rimWidth, 12);
	assert.throws(() => lighting.prepareLighting('on'), /lighting/);
	assert.throws(() => lighting.prepareLighting({ dim: 'yes' }), /lighting/);
	assert.throws(() => lighting.prepareLighting(42), /lighting/);
	assert.throws(() => lighting.prepareLighting({ mode: 'volume' }), /lighting/);
	assert.throws(() => lighting.prepareLighting({ quality: 'ultra' }), /lighting/);
	assert.throws(() => lighting.prepareLighting({ ambient: 2 }), /lighting/);
	assert.throws(() => lighting.prepareLighting({ depthScale: 0.01 }), /lighting/);
	assert.throws(() => lighting.prepareLighting({ softness: -1 }), /lighting/);
	assert.throws(() => lighting.prepareLighting({ softness: 1.01 }), /lighting/);
	for (const [legacy, expected] of [[0.18, 0.016], [0.2, 0.018], [0.25, 0.022], [0.3, 0.027], [0.35, 0.031], [0.4, 0.036], [0.45, 0.04]]) assert.equal(lighting.prepareLighting({ softness: legacy }).softness, expected);
	assert.equal(lighting.prepareLighting({ softness: 0.02 }).softness, 0.02, 'tuned gilded orbit 2 value stays exact');
	for (const near of [0.041, 0.05, 0.1]) assert.equal(lighting.prepareLighting({ softness: near }).softness, 0.04, 'near-range saved values clamp instead of becoming hard');
	assert.throws(() => lighting.prepareLighting({ indirect: 1.5 }), /lighting/);
	assert.throws(() => lighting.prepareLighting({ rimWidth: -0.1 }), /lighting/);
	assert.throws(() => lighting.prepareLighting({ rimWidth: 24.1 }), /lighting/);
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
	assert.deepEqual(prepared.lighting, { ...lighting.prepareLighting(), dim: true, background: true, deep: false });
	// Malformed lighting in a scene must throw so restoreScene never swaps a partial object.
	const bad = JSON.parse(JSON.stringify(captured));
	bad.lighting = { dim: 'x' };
	assert.throws(() => scene.prepareWorldScene(bad), /lighting/);
	// Scene file path keeps the value through a full capture/prepare cycle.
	const full = scene.prepareScene(scene.captureScene({ mode: 'playground', paused: true, world: w, match: matchState(), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } }));
	assert.deepEqual(full.world.lighting, { ...lighting.prepareLighting(), dim: true, background: true, deep: false });
});

test('open-window preset demonstrates all three sources and stays deterministic', () => {
	const recipe = presets.BUILTIN_PRESETS.find((p) => p.id === 'openwindow');
	assert.deepEqual(recipe.lighting, { dim: true, background: true, deep: true });
	const current = { mode: 'playground', paused: false, world: world.newScene(), match: matchState(), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } };
	const a = presets.buildPresetScene('openwindow', current);
	const b = presets.buildPresetScene('openwindow', current);
	assert.deepEqual(a, b, 'deterministic preset');
	assert.deepEqual(a.world.lighting, { ...lighting.prepareLighting(), dim: true, background: true, deep: true });
	const prepared = scene.prepareScene(a);
	assert.deepEqual(prepared.world.lighting, { ...lighting.prepareLighting(), dim: true, background: true, deep: true });
});


test('all eight lighting combinations validate independently without aliasing', () => {
	const off = { dim: false, background: false, deep: false, mode: 'emission', ambient: 0, depthScale: 1, softness: 0.02, quality: 'medium', indirect: 0, rimWidth: 4 };
	for (let bits = 0; bits < 8; bits++) {
		const data = { dim: !!(bits & 1), background: !!(bits & 2), deep: !!(bits & 4) };
		const prepared = lighting.prepareLighting(data);
		assert.deepEqual(prepared, { ...off, ...data });
		assert.notEqual(prepared, data);
		assert.notEqual(prepared, off);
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

test('spawned lights carry bounded color and radius, and cap at MAX_LIGHTS', () => {
	const w = world.newScene();
	const l = lighting.spawnLight(w, 0.25, 0.75, 2, 0.5, [1, 0.5, 0.25], 0.4);
	assert.deepEqual(l.color, [1, 0.5, 0.25]);
	assert.equal(l.radius, 0.4);
	assert.equal(w.lights.length, 1);
	const defaulted = lighting.spawnLight(w, 0.1, 0.2, 1, 0.8);
	assert.deepEqual(defaulted.color, lighting.DEFAULT_LIGHT_COLOR);
	assert.equal(defaulted.radius, lighting.DEFAULT_LIGHT_RADIUS);
	for (let i = 0; i < lighting.MAX_LIGHTS; i++) lighting.spawnLight(w, 0.5, 0.5, 0, 0.5);
	assert.equal(w.lights.length, lighting.MAX_LIGHTS);
	lighting.spawnLight(w, 0.5, 0.5, 0, 0.5);
	assert.equal(w.lights.length, lighting.MAX_LIGHTS);
});

test('prepareLights and captureLights bound and round-trip light records', () => {
	assert.deepEqual(lighting.prepareLights(undefined), []);
	const bounded = lighting.prepareLights([{ x: 0.2, y: 0.8, z: 2, i: 0.5 }]);
	assert.deepEqual(bounded[0], { x: 0.2, y: 0.8, z: 2, i: 0.5, color: lighting.DEFAULT_LIGHT_COLOR, radius: lighting.DEFAULT_LIGHT_RADIUS });
	const custom = lighting.prepareLights([{ x: 0.5, y: 0.5, z: -1, i: 2, color: [2, 1, 0.5], radius: 1.2 }]);
	assert.deepEqual(custom[0], { x: 0.5, y: 0.5, z: -1, i: 2, color: [2, 1, 0.5], radius: 1.2 });
	for (const bad of [{}, 1, [1, 2], { x: -1, y: 0, z: 0, i: 0 }, { x: 0, y: 0, z: 0, i: 0, color: [1, 2] }, { x: 0, y: 0, z: 0, i: 0, radius: 0.01 }, { x: 0, y: 0, z: 0, i: 0, color: [1, 0, 0, 9] }]) {
		assert.throws(() => lighting.prepareLights([bad]), /light/);
	}
	assert.throws(() => lighting.prepareLights([{ ...custom[0], sourceRadius: 0 }]), /light/);
	assert.throws(() => lighting.prepareLights([{}, {}, {}, {}, {}, {}, {}, {}, {}]), /light/);
	const w = world.newScene();
	lighting.spawnLight(w, 0.3, 0.4, 1.5, 1, [1, 0.8, 0.4], 0.6);
	const captured = lighting.captureLights(w);
	assert.deepEqual(captured, w.lights.map((l) => ({ x: l.x, y: l.y, z: l.z, i: l.i, color: l.color.slice(), radius: l.radius })));
	assert.deepEqual(lighting.prepareLights(captured), captured);
});

test('cycleSceneLight stages ambient, sources and restore', () => {
	const w = world.newScene();
	w.lighting.ambient = 0.5;
	w.lighting.background = true;
	lighting.spawnLight(w, 0.5, 0.5, 0, 0.5);
	cursorLight.on = true;
	lighting.cycleSceneLight(w);
	assert.equal(w.lighting.ambient, 0);
	lighting.cycleSceneLight(w);
	assert.equal(w.lights.length, 0);
	assert.equal(cursorLight.on, false);
	assert.equal(w.lighting.background, false);
	lighting.cycleSceneLight(w);
	assert.equal(w.lighting.ambient, 0.5);
	assert.equal(w.lighting.background, true);
	assert.equal(w.lights.length, 1);
	assert.equal(cursorLight.on, true);
});
