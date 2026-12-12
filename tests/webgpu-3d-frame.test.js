// owns: CPU 3D frame packing regressions for lighting parity and draw slots
// edit for: quality budgets, emission flags, carrier selection and drop-shadow records
const test = require('node:test');
const assert = require('node:assert/strict');
const frameMath = require('../renderer-wgpu-3d-frame.js');
const surfaceLighting = require('../surface-lighting.js');
Object.assign(globalThis, require('../camera3d.js'), surfaceLighting, frameMath);

function installTileRange() {
	globalThis.camera3dTileRange = (_camera, _z0, _z1, _period, _ox, _oy, _fog, out) => {
		out.ixMin = 0; out.ixMax = 0; out.iyMin = 0; out.iyMax = 0; out.count = 1; return out;
	};
}

function layer(slot) {
	return {
		visible: true, scale: 1, ox: 0, oy: 0, opacity: 1, slot, lightAnchor: [0.5, 0.5],
		material: { thickness: 0.4, roughness: 0.4, metallic: 0, emissive: '#000000', emissiveStrength: 0, transmission: 0, rim: 0, edge: 'rounded', edgeWidth: 8 },
	};
}

test('fog must not cull the visible tile under an off-centre ray on the narrow-screen stage', () => {
	const width = 420, height = 199, period = 512 / height;
	const world = { layers: [layer(0)], lights: [], lighting: { mode: 'surface', depthScale: 0.3 } };
	world.layers[0].material.thickness = 0;
	const camera = createCamera3d(world);
	const state = frameMath.createWgpu3dFrameState(6, 256);
	for (const fog of [0, 0.05, 0.35]) {
		camera.fog = fog;
		updateCamera3d(camera, width / height);
		assert.ok(camera3dPlaneHit(camera3dRay(camera, 0.14, 0.12), 0.15, camera.hit));
		const tx = Math.floor((camera.hit[0] + width / (2 * height)) / period);
		const ty = Math.floor((camera.hit[1] + 0.5) / period);
		assert.deepEqual([tx, ty], [-1, -1]);
		frameMath.updateWgpu3dFrame(state, world, camera, width, height, 1, (l) => l.slot);
		const offsets = state.tiles.subarray(0, state.draws[0].instanceCount * 2);
		assert.ok(offsets.some((x, i) => i % 2 === 0 && x === Math.fround(tx * period) && offsets[i + 1] === Math.fround(ty * period)), `missing upper-left instance at fog ${fog}`);
	}
});

test('3D tile culling uses layer origins relative to the centered render viewport', () => {
	const offsets = [];
	globalThis.camera3dTileRange = (_camera, _z0, _z1, _period, ox, oy, _fog, out) => {
		offsets.push([ox, oy]);
		out.ixMin = 0; out.ixMax = 0; out.iyMin = 0; out.iyMax = 0; out.count = 1; return out;
	};
	const layers = [layer(0)];
	layers[0].ox = 120; layers[0].oy = -90;
	fixture({ mode: 'surface' }, layers);
	assert.equal(offsets.length, 1);
	assert.ok(Math.abs(offsets[0][0] - (120 / 600 - 800 / (2 * 600))) < 1e-12);
	assert.ok(Math.abs(offsets[0][1] - (-90 / 600 - 600 / (2 * 600))) < 1e-12);
});

function fixture(lighting, layers = [layer(2), layer(4), layer(5)]) {
	const world = { layers, bg: '#101820', fade: 0.4, shadow: 0.3, lights: [], lighting };
	const camera = { viewProjection: new Float32Array(16), position: [0, 0, 2], yaw: 0.4, pitch: 0.5, fog: 0.35, distance: 2, meshQuality: 'medium' };
	const state = frameMath.createWgpu3dFrameState(6, 256);
	const slotOf = (l) => l.slot;
	const meshOf = () => ({ mesh: { originOffset: 0.002 } });
	frameMath.updateWgpu3dFrame(state, world, camera, 800, 600, 1, slotOf, meshOf);
	return { state, world };
}

test('3D frame honors zero lighting controls and packs the shared rim control for solids', () => {
	installTileRange();
	const solidLayer = layer(0);
	solidLayer.material.thickness = 0.8;
	solidLayer.material.rim = 1;
	const { state } = fixture({ mode: 'surface', ambient: 0, depthScale: 0.05, softness: 0 }, [solidLayer]);
	const solid = state.draws[0];
	assert.equal(state.frame[23], 0, 'zero ambient stays zero');
	assert.equal(state.frame[100], 0, 'zero softness stays hard');
	assert.ok(Math.abs(state.layerData[solid.layerSlot + 2] - 0.025) < 1e-8, 'the exact depth scale controls the slab position');
	assert.equal(state.layerData[solid.layerSlot + 21], 1, 'solid edges use the same saved rim control');

	const sheetLayer = layer(1);
	sheetLayer.material.thickness = 0;
	sheetLayer.material.rim = 0.7;
	const sheetState = fixture({ mode: 'surface', depthScale: 0.05 }, [sheetLayer]).state;
	assert.ok(Math.abs(sheetState.layerData[sheetState.draws[0].layerSlot + 21] - 0.7) < 1e-7, 'thin sheets retain their rim setting');
});

test('visible tiles pack back to back across layers in one instance upload', () => {
	installTileRange();
	const { state } = fixture({ mode: 'surface', depthScale: 0.3 });
	assert.equal(state.count, 3);
	assert.equal(state.instances, 3, 'one visible tile per layer packs into three instances total');
	assert.deepEqual(state.draws.slice(0, 3).map((draw) => draw.instanceOffset), [0, 8, 16]);
	assert.ok(state.draws.slice(0, 3).every((draw) => draw.instanceCount === 1));
	const offsets = Array.from(state.tiles.subarray(0, state.instances * 2));
	assert.deepEqual(offsets, [0, 0, 0, 0, 0, 0], 'each layer keeps its own tile origin in the packed range');
});

test('3D Quality selects bounded march steps and Softness/Shadows keep independent slots', () => {
	installTileRange();
	for (const [quality, steps] of [['low', 3], ['medium', 6], ['high', 12]]) {
		const { state } = fixture({ mode: 'surface', quality, softness: 0.45, indirect: 0.6, ambient: 0.2, depthScale: 0.3 });
		assert.ok(Math.abs(state.frame[100] - 0.04) < 1e-6);
		assert.equal(state.frame[101], 3);
		assert.equal(state.frame[102], 1);
		assert.equal(state.frame[103], 0);
		assert.equal(state.frame[104], steps);
		assert.ok(Math.abs(state.frame[105] - 0.6) < 1e-6);
		assert.equal(state.frame[106], 0);
		assert.equal(state.frame[107], -1);
		assert.ok(Math.abs(state.frame[108] - 0.4) < 1e-6, 'the shared depth fade drives Solid layers too');
		assert.ok(Math.abs(state.frame[112] - Math.cos(0.4)) < 1e-6);
		assert.ok(Math.abs(state.frame[114] - Math.sin(0.4)) < 1e-6);
		assert.equal(state.frame[115], 0);
		assert.equal(state.frame[119], 0);
	}
	const { state, world } = fixture({ mode: 'surface', quality: 'high' });
	world.lightShadow = 'off';
	frameMath.updateWgpu3dFrame(state, world, { viewProjection: new Float32Array(16), position: [0, 0, 2], yaw: 0, pitch: 0, fog: 0, distance: 2, meshQuality: 'medium' }, 800, 600, 1, (l) => l.slot, () => ({ mesh: { originOffset: 0 } }));
	assert.equal(state.frame[102], 0);
	assert.equal(state.frame[104], 12);
});

test('Emission parity selects the deepest visible carrier, depth fade and paired drop-shadow slots', () => {
	installTileRange();
	const layers = [layer(2), layer(4), layer(5)];
	layers[1].visible = false;
	const { state } = fixture({ mode: 'emission', quality: 'low', background: true, deep: true, indirect: 1 }, layers);
	assert.equal(state.count, 2);
	assert.equal(state.frame[103], 1);
	assert.equal(state.frame[104], 3);
	assert.equal(state.frame[105], 0, 'bounce is Solid-only');
	assert.equal(state.frame[106], 1);
	assert.equal(state.frame[107], 5, 'carrier follows the deepest visible world layer');
	assert.ok(Math.abs(state.frame[108] - 0.4) < 1e-6);
	const front = state.draws[0], back = state.draws[1];
	assert.equal(state.layerData[front.layerSlot + 24], 0);
	assert.equal(state.layerData[back.layerSlot + 24], 1);
	assert.equal(state.layerData[front.layerSlot + 25], 0);
	assert.ok(Math.abs(state.layerData[front.shadowSlot + 25] - 0.3) < 1e-6);
	assert.equal(state.layerData[back.layerSlot + 25], 0);
	assert.ok(Math.abs(state.layerData[back.shadowSlot + 25] - 0.3) < 1e-6);
	assert.equal(front.dropShadow, true);
	assert.equal(back.dropShadow, true);
	assert.equal(front.shadowSlot - front.layerSlot, 64);
	assert.ok(state.layerData[front.shadowSlot + 2] < state.layerData[front.layerSlot + 2]);
	assert.ok(Math.abs(state.layerData[front.layerSlot + 26] - 7 / 600) < 1e-8);
	assert.ok(Math.abs(state.layerData[front.layerSlot + 27] - 11 / 600) < 1e-8);
	assert.ok(Math.abs(state.layerData[front.layerSlot + 30] - 512 / 600 * 0.35) < 1e-7);
});

test('Solid mode shares background, deep and fade with emission while keeping drop shadows emission-only', () => {
	installTileRange();
	const { state } = fixture({ mode: 'surface', background: true, deep: true, indirect: 0.7 });
	assert.equal(state.frame[103], 0, 'the emission flag stays off');
	assert.ok(Math.abs(state.frame[105] - 0.7) < 1e-6, 'bounce still runs in Solid mode');
	assert.equal(state.frame[106], 1, 'background light reaches the Solid backdrop');
	assert.equal(state.frame[107], 5, 'the deepest visible layer carries the deep emitter');
	assert.ok(Math.abs(state.frame[108] - 0.4) < 1e-6, 'depth fade drives Solid layers');
	assert.ok(state.draws.slice(0, state.count).every((draw) => !draw.dropShadow));
	assert.ok(state.layerData[state.draws[0].layerSlot + 25] === 0);
});

test('all eight placed lights and the cursor fit without overwriting shadow or camera uniforms', (t) => {
	installTileRange();
	const lights = Array.from({ length: 8 }, (_, i) => ({ x: i / 8, y: 0.25, z: i, i: 1, color: [1, 0.9, 0.7], radius: 0.3 }));
	const { state, world } = fixture({ mode: 'surface', depthScale: 0.2 });
	world.lights = lights;
	globalThis.cursorLight = { on: true, x: 0.5, y: 0.75, z: 2, i: 1.5, color: [0.2, 0.4, 0.6], radius: 0.4 };
	const camera = { viewProjection: new Float32Array(16), position: [0, 0, 2], yaw: 0, pitch: 0, fog: 0, distance: 2, meshQuality: 'medium' };
	t.after(() => { delete globalThis.cursorLight; });
	const update = () => frameMath.updateWgpu3dFrame(state, world, camera, 800, 600, 1, (l) => l.slot, () => ({ mesh: { originOffset: 0 } }));
	update();
	assert.equal(state.lightCount, 9);
	assert.equal(state.frame[26], 9);
	const cursor = 28 + 8 * 8;
	assert.deepEqual(Array.from(state.frame.slice(cursor, cursor + 8)), [0, 0.25, 0.4, 0.4, 6, 12, 18, 0.05].map(Math.fround));
	const controls = state.frame.slice(cursor + 8);
	const placed = state.frame.slice(28, cursor);
	globalThis.cursorLight.on = false;
	update();
	assert.equal(state.lightCount, 8);
	assert.deepEqual(state.frame.slice(28, cursor), placed);
	assert.deepEqual(state.frame.slice(cursor + 8), controls);
});
