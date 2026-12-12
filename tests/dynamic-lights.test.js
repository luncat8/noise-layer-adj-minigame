// owns: dynamic light state — spawn cap, z stops, staged-off cycle, gather and shadow math
// edit for: light caps, wheel clamps, stage semantics, offset and punch formulas
const test = require('node:test');
const assert = require('node:assert/strict');
const lighting = require('../lighting.js');
Object.assign(globalThis, lighting);

function world(layerCount = 4) {
	return {
		lighting: { dim: false, background: false, deep: false },
		layers: Array.from({ length: layerCount }, () => ({ visible: true, opacity: 1, ox: 0, oy: 0, scale: 1 })),
	};
}

test('z stops map to labelled stack positions for any layer count', () => {
	assert.equal(lighting.lightStopZ('above', 4), 0);
	assert.equal(lighting.lightStopZ('under', 4), 4);
	assert.equal(lighting.lightStopZ('gap:3', 4), 3);
	assert.equal(lighting.lightStopZ('gap:9', 4), 4, 'a removed layer clamps the stop to the back');
	assert.equal(lighting.lightStopZ('random', 4, () => 0.5), 2);
	assert.deepEqual(
		lighting.lightRangeOptions(4).map((o) => o.label),
		['random z', 'under all', 'between 3-4', 'between 2-3', 'between 1-2', 'above all'],
	);
	assert.deepEqual(lighting.lightRangeOptions(2).map((o) => o.value), ['random', 'under', 'gap:1', 'above']);
});

test('spawn caps the list and keeps x/y/z/intensity', () => {
	const w = world();
	for (let i = 0; i < 12; i++) lighting.spawnLight(w, i / 10, 0.2, i % 5, 1.5);
	assert.equal(w.lights.length, lighting.MAX_LIGHTS);
	assert.equal(w.lights[0].x, 0.4, 'the oldest lights are dropped first');
	assert.equal(w.lights.at(-1).z, 11 % 5);
	assert.equal(w.lights.at(-1).i, 1.5);
});

test('perspective hits outside the viewport place lights that pass scene validation', () => {
	const w = world();
	lighting.spawnLight(w, 1.55, -0.43, 0, 1);
	lighting.spawnLight(w, -0.2, 1.3, 1, 0.5);
	const saved = lighting.captureLights(w);
	assert.deepEqual(saved.map(l => [l.x, l.y]), [[1, 0], [0, 1]]);
	assert.deepEqual(lighting.prepareLights(saved), w.lights);
	assert.throws(() => lighting.prepareLights([{ ...saved[0], x: 1.55 }]), /Invalid light/);
});

test('gather sorts deep-first, adds the cursor light once and reuses the scratch', () => {
	const w = world();
	w.lights = [{ x: 0, y: 0, z: 1, i: 1 }, { x: 0, y: 0, z: 3, i: 1 }];
	const out = new Array(lighting.MAX_LIGHTS + 1).fill(null);
	assert.equal(lighting.gatherLights(w, out), 2);
	assert.deepEqual(out.slice(0, 2).map((l) => l.z), [3, 1]);
	lighting.cursorLight.on = true;
	lighting.cursorLight.z = 4;
	assert.equal(lighting.gatherLights(w, out), 3);
	assert.equal(out[0], lighting.cursorLight);
	assert.equal(lighting.gatherLights(w, out), 3, 'repeat calls overwrite the same slots');
	lighting.cursorLight.on = false;
});

test('staged off button removes ambient, then sources, then restores the snapshot', () => {
	const w = world();
	w.lighting.background = true;
	w.lights = [{ x: 0.1, y: 0.1, z: 2, i: 1 }];
	lighting.cursorLight.on = true;

	lighting.cycleSceneLight(w);
	assert.equal(w.lighting.dim, true, 'first click removes ambient');
	assert.equal(w.lighting.background, true, 'sources survive the first click');
	assert.equal(w.lights.length, 1);

	lighting.cycleSceneLight(w);
	assert.deepEqual(w.lighting, { dim: true, background: false, deep: false, ambient: 0 });
	assert.equal(w.lights.length, 0);
	assert.equal(lighting.cursorLight.on, false);

	lighting.cycleSceneLight(w);
	assert.deepEqual(w.lighting, { dim: false, background: true, deep: false, ambient: 0 });
	assert.equal(w.lights.length, 1);
	assert.equal(lighting.cursorLight.on, true);

	// Reset drops the cycle; the next click snapshots whatever is live now.
	lighting.cycleSceneLight(w);
	lighting.resetLightOff();
	lighting.cursorLight.on = false;
	assert.equal(w.lighting.dim, true);
	lighting.cycleSceneLight(w);
	assert.equal(w.lighting.background, true);
	lighting.cycleSceneLight(w);
	assert.equal(w.lighting.background, false);
	lighting.cycleSceneLight(w);
	assert.equal(w.lighting.background, true);
	assert.equal(w.lighting.dim, true);
});

test('wheel adjustments clamp cursor depth to the stack and intensity to 0.1..3', () => {
	lighting.cursorLight.z = 0;
	lighting.cursorLight.i = 1;
	lighting.adjustCursorLight(-1, -1, 4);
	assert.equal(lighting.cursorLight.z, 0);
	assert.equal(lighting.cursorLight.i, 0.1);
	lighting.adjustCursorLight(99, 99, 4);
	assert.equal(lighting.cursorLight.z, 4);
	assert.equal(lighting.cursorLight.i, 3);
	lighting.adjustCursorLight(-99, 0, 4);
	assert.equal(lighting.cursorLight.z, 0);
});

test('offset shadow swings away from the light, scales with intensity and stays bounded', () => {
	const w = world();
	const out = { dx: 0, dy: 0 };
	const strength = lighting.lightShadowVec(w, { z: 0, x: 0.2, y: 0.2, i: 1 }, 2, 800, 600, out);
	assert.equal(strength, 0.6);
	assert.ok(out.dx > 0 && out.dy > 0, 'light up-left pushes the shadow down-right');
	assert.equal(lighting.lightShadowVec(w, { z: 3, x: 0.2, y: 0.2, i: 1 }, 2, 800, 600, out), 0, 'no shadow behind the light');
	assert.equal(lighting.lightShadowVec(w, { z: 0, x: 0.2, y: 0.2, i: 0.01 }, 2, 800, 600, out), 0, 'a dead light casts nothing');
	const near = lighting.lightShadowVec(w, { z: 2.49, x: 0.6, y: 0.5, i: 1 }, 2, 800, 600, out);
	assert.ok(near > 0 && Math.hypot(out.dx, out.dy) <= 80, 'the near-light projection is clamped');
	assert.ok(out.dx < 0, 'light right of centre pushes the shadow left');
});

test('punch factor is clamped near the light and zero for casters in front of it', () => {
	const w = world();
	assert.equal(lighting.lightPunchFactor(w, { z: 0 }, 0), 6);
	assert.equal(lighting.lightPunchFactor(w, { z: 0 }, 1), 3);
	assert.equal(lighting.lightPunchFactor(w, { z: 3 }, 1), 0);
});

test('relative cursor hover nudges depth, size and brightness without changing position', () => {
	const prior = { x: lighting.cursorLight.x, y: lighting.cursorLight.y, z: lighting.cursorLight.z, i: lighting.cursorLight.i, radius: lighting.cursorLight.radius };
	Object.assign(lighting.cursorLight, { x: 0.37, y: 0.61, z: 1, i: 1, radius: 0.3 });
	assert.equal(lighting.cursorLightGesture(0, 0, true, false, 4), 'depth');
	assert.equal(lighting.cursorLight.z, 1, 'pressing the modifier alone does not jump');
	lighting.cursorLightGesture(100, 100, true, false, 4);
	assert.equal(lighting.cursorLight.z, 2);
	assert.deepEqual([lighting.cursorLight.x, lighting.cursorLight.y, lighting.cursorLight.i, lighting.cursorLight.radius], [0.37, 0.61, 1, 0.3]);
	lighting.cursorLightGesture(100, -50, false, true, 4);
	assert.ok(Math.abs(lighting.cursorLight.radius - 0.3 * Math.exp(0.6)) < 1e-12, 'horizontal movement changes size proportionally');
	assert.ok(Math.abs(lighting.cursorLight.i - 1.3625) < 1e-12, 'vertical movement brightens independently of size');
	lighting.cursorLightGesture(10, -100, false, true, 4);
	assert.ok(Math.abs(lighting.cursorLight.radius - 0.3 * Math.exp(0.66)) < 1e-12, 'horizontal jitter during a Y gesture still changes size');
	assert.ok(Math.abs(lighting.cursorLight.i - 2.0875) < 1e-12, 'each move adds brightness without touching size');
	assert.equal(lighting.cursorLight.z, 2);
	assert.equal(lighting.cursorLightGesture(0, 0, false, false, 4), '');
	assert.equal(lighting.cursorLightGesture(9999, -1, true, true, 4), 'size-brightness');
	assert.equal(lighting.cursorLight.radius, 2, 'size clamps at the documented maximum');
	assert.ok(Math.abs(lighting.cursorLight.i - 2.09475) < 1e-12, 'Ctrl wins over Shift and both axes still apply');
	lighting.cursorLightGesture(1, -9999, false, true, 4);
	assert.equal(lighting.cursorLight.radius, 2);
	assert.equal(lighting.cursorLight.i, 3, 'brightness clamps at the documented maximum');
	lighting.cursorLightGesture(-9999, 1, false, true, 4);
	assert.equal(lighting.cursorLight.radius, 0.02, 'size clamps at the documented minimum');
	assert.ok(Math.abs(lighting.cursorLight.i - (3 - 0.00725)) < 1e-12, 'a downward tick dims without touching size');
	lighting.cursorLightGesture(1, 9999, false, true, 4);
	assert.equal(lighting.cursorLight.i, 0.1);
	assert.ok(Math.abs(lighting.cursorLight.radius - 0.02 * Math.exp(0.006)) < 1e-12, 'a positive tick grows size even at the floor clamp');
	Object.assign(lighting.cursorLight, prior);
});
