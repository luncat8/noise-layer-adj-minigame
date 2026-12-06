// owns: dynamic light state, placement, shadow geometry and persistence
// edit for: defaults, random seeding, occlusion ratios and round-trip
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

const fresh = () => ({ on: true, cursor: true, points: [], cx: -1, cy: -1 });

test('newScene and legacy presets default to the lit dynamic rig', () => {
	const w = world.newScene();
	assert.deepEqual(w.lighting, fresh());
	const built = presets.buildPresetScene('classic', { mode: 'playground', paused: false, world: w, match: matchState(), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } });
	assert.deepEqual(built.world.lighting, fresh());
});

test('prepareLighting defaults legacy scenes, drops old sources and rejects malformed values', () => {
	assert.deepEqual(lighting.prepareLighting(undefined), fresh());
	assert.deepEqual(lighting.prepareLighting(null), fresh());
	assert.deepEqual(lighting.prepareLighting({}), fresh());
	// Phase-3 scenes migrate to defaults: ambient dim and static sources are gone.
	assert.deepEqual(lighting.prepareLighting({ dim: true, background: true, deep: true }), fresh());
	assert.deepEqual(lighting.prepareLighting({ on: false }), { ...fresh(), on: false });
	assert.deepEqual(lighting.prepareLighting({ cursor: false }), { ...fresh(), cursor: false });
	const points = [{ id: 2, x: 0.25, y: 0.75, r: 0.1, color: '#ffd9a6' }];
	const prepared = lighting.prepareLighting({ on: false, points });
	assert.deepEqual(prepared.points, points);
	assert.notEqual(prepared.points, points);
	assert.notEqual(prepared.points[0], points[0]);
	for (const value of ['on', 42, [], { on: 'x' }, { cursor: 1 }, { points: 'x' }, { points: {} }]) {
		assert.throws(() => lighting.prepareLighting(value), /lighting/);
	}
	for (const value of [
		{ points: [{}] },
		{ points: [{ id: 6, x: 0.5, y: 0.5, r: 0.1, color: '#ffd9a6' }] },
		{ points: [{ id: -1, x: 0.5, y: 0.5, r: 0.1, color: '#ffd9a6' }] },
		{ points: [{ id: 1, x: 2, y: 0.5, r: 0.1, color: '#ffd9a6' }] },
		{ points: [{ id: 1, x: 0.5, y: 0.5, r: -0.1, color: '#ffd9a6' }] },
		{ points: [{ id: 1, x: 0.5, y: 0.5, r: 0.1, color: 'red' }] },
		{ points: Array(lighting.MAX_LIGHTS + 1).fill({ id: 1, x: 0.5, y: 0.5, r: 0.1, color: '#ffd9a6' }) },
	]) assert.throws(() => lighting.prepareLighting(value), /lighting/);
});

test('addRandomLights seeds visible layers up to the cap and dropLayerLights prunes', () => {
	const w = world.newScene();
	assert.equal(lighting.addRandomLights(w, lighting.LIGHT_ADD), lighting.LIGHT_ADD);
	assert.equal(w.lighting.points.length, lighting.LIGHT_ADD);
	for (const p of w.lighting.points) {
		assert.ok(w.layers.some((l) => l.id === p.id && l.visible));
		assert.ok(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
		assert.ok(p.r >= 0.07 && p.r < 0.16);
		assert.ok(lighting.LIGHT_TINTS.includes(p.color));
	}
	assert.equal(lighting.addRandomLights(w, lighting.LIGHT_ADD), lighting.LIGHT_ADD);
	assert.equal(lighting.addRandomLights(w, 99), lighting.MAX_LIGHTS - 2 * lighting.LIGHT_ADD);
	assert.equal(lighting.addRandomLights(w, 1), 0, 'cap holds');
	w.layers.forEach((l) => (l.visible = false));
	assert.equal(lighting.addRandomLights(w, 1), 0, 'no visible layers');
	w.layers[0].visible = true;
	const keep = w.lighting.points.filter((p) => p.id !== w.layers[0].id).length;
	lighting.dropLayerLights(w, w.layers[0].id);
	assert.equal(w.lighting.points.length, keep);
	assert.ok(w.lighting.points.every((p) => p.id !== w.layers[0].id));
});

test('light depth and occluder ratios model the viewer-facing stack', () => {
	assert.equal(lighting.lightDepth(-1, 4), 5, 'cursor sits behind a four-layer stack');
	assert.equal(lighting.lightDepth(0, 4), 1, 'a lamp on the top layer');
	assert.equal(lighting.lightDepth(2, 4), 3);
	// A lamp on layer 2: the top layer crosses at 2/3 of the ray, layer 1 at 1/3.
	assert.equal(lighting.occluderRatio(3, 0), 2 / 3);
	assert.equal(lighting.occluderRatio(3, 1), 1 / 3);
	// The cursor lamp behind four layers: deepest occluder at 1/5, top at 4/5.
	assert.equal(lighting.occluderRatio(5, 3), 1 / 5);
	assert.equal(lighting.occluderRatio(5, 0), 4 / 5);
	assert.ok(lighting.occluderRatio(3, 0) > lighting.occluderRatio(3, 1), 'nearer lamps magnify more');
});

test('pointLightPos rides the layer offset, scale and repeat period', () => {
	const layer = { ox: 10, oy: 20, scale: 2 };
	const point = { x: 0.25, y: 0.75, r: 0.1, color: '#ffd9a6' };
	const pos = lighting.pointLightPos(layer, point, {});
	assert.equal(pos.period, noise.SPAN * 2);
	assert.equal(pos.x, 10 + 0.25 * noise.SPAN * 2);
	assert.equal(pos.y, 20 + 0.75 * noise.SPAN * 2);
	layer.ox += 37;
	assert.equal(lighting.pointLightPos(layer, point, {}).x, pos.x + 37);
	layer.scale = 4;
	const scaled = lighting.pointLightPos(layer, point, {});
	assert.equal(scaled.period, noise.SPAN * 4);
	assert.equal(scaled.x, 47 + 0.25 * noise.SPAN * 4, 'tile coordinates keep their fraction under rescale');
});

test('scene round-trips dynamic lighting; malformed values throw without partial apply', () => {
	const w = world.newScene();
	w.lighting = { on: false, cursor: true, points: [{ id: 1, x: 0.4, y: 0.6, r: 0.12, color: '#a8e4ff' }], cx: 80, cy: 90 };
	const captured = scene.captureWorldScene(w);
	assert.deepEqual(captured.lighting, { ...w.lighting, cx: -1, cy: -1 }, 'pointer position is runtime-only');
	const prepared = scene.prepareWorldScene(captured);
	assert.deepEqual(prepared.lighting, captured.lighting);
	// Malformed lighting in a scene must throw so restoreScene never swaps a partial object.
	const bad = JSON.parse(JSON.stringify(captured));
	bad.lighting = { on: 'x' };
	assert.throws(() => scene.prepareWorldScene(bad), /lighting/);
	const full = scene.prepareScene(scene.captureScene({ mode: 'playground', paused: true, world: w, match: matchState(), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } }));
	assert.deepEqual(full.world.lighting, captured.lighting);
	// A saved phase-3 scene loads as the new default instead of failing.
	const legacy = JSON.parse(JSON.stringify(captured));
	legacy.lighting = { dim: true, background: true, deep: false };
	assert.deepEqual(scene.prepareWorldScene(legacy).lighting, fresh());
});

test('open-window preset ships explicit lamps and stays deterministic', () => {
	const recipe = presets.BUILTIN_PRESETS.find((p) => p.id === 'openwindow');
	assert.equal(recipe.lighting.on, true);
	assert.equal(recipe.lighting.points.length, 3);
	const current = { mode: 'playground', paused: false, world: world.newScene(), match: matchState(), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } };
	const a = presets.buildPresetScene('openwindow', current);
	const b = presets.buildPresetScene('openwindow', current);
	assert.deepEqual(a, b, 'deterministic preset');
	assert.deepEqual(a.world.lighting.points, recipe.lighting.points);
	const prepared = scene.prepareScene(a);
	assert.deepEqual(prepared.world.lighting, { ...fresh(), ...recipe.lighting });
});
