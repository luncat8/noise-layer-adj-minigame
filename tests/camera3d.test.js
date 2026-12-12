// owns: orbit camera matrix, ray, bounds and preset invariants
// edit for: WebGPU NDC and allocation-free camera API regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../camera3d.js');
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const project = (m, p) => {
	const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
	return [0, 1, 2].map(r => (m[r] * p[0] + m[r + 4] * p[1] + m[r + 8] * p[2] + m[r + 12]) / w);
};

test('all presets have orthonormal right-handed view bases and invertible WebGPU matrices', () => {
	const camera = c.createCamera3d({ layers: [{}, {}, {}], lighting: { depthScale: 0.2 } });
	close(camera.target[2], 0.3);
	for (const name of Object.keys(c.CAMERA3D_PRESETS)) {
		c.camera3dPreset(camera, name); c.updateCamera3d(camera, 16 / 9);
		const v = camera.view;
		for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) close(v[i] * v[j] + v[i + 4] * v[j + 4] + v[i + 8] * v[j + 8], i === j ? 1 : 0);
		close(v[0] * (v[5] * v[10] - v[9] * v[6]) - v[4] * (v[1] * v[10] - v[9] * v[2]) + v[8] * (v[1] * v[6] - v[5] * v[2]), 1);
		const out = new Float64Array(3);
		for (const z of [0, 0.4, 1]) {
			c.camera3dUnproject(camera, 0.3, -0.4, z, out);
			const p = project(camera.viewProjection, out);
			close(p[0], 0.3); close(p[1], -0.4); close(p[2], z);
		}
		close(project(camera.projection, [0, 0, c.CAMERA3D_NEAR])[2], 0);
		close(project(camera.projection, [0, 0, c.CAMERA3D_FAR])[2], 1);
	}
});

test('screen center ray passes through target; top view has screen-right and down world axes', () => {
	const camera = c.createCamera3d();
	const hit = new Float64Array(3);
	for (const name of Object.keys(c.CAMERA3D_PRESETS)) {
		c.camera3dPreset(camera, name); c.updateCamera3d(camera, 1.5);
		const ray = c.camera3dRay(camera, 0.5, 0.5);
		assert.equal(c.camera3dPlaneHit(ray, camera.target[2], hit), true);
		for (let i = 0; i < 3; i++) close(hit[i], camera.target[i]);
	}
	c.camera3dPreset(camera, 'top'); c.updateCamera3d(camera, 1);
	assert.ok(c.camera3dRay(camera, 0.8, 0.5).direction[0] > 0);
	assert.ok(c.camera3dRay(camera, 0.5, 0.8).direction[1] > 0);
	assert.equal(c.camera3dPlaneHit({ origin: [0, 0, 0], direction: [1, 0, 0] }, 1, hit), false);
	assert.equal(c.camera3dPlaneHit({ origin: [0, 0, 0], direction: [0, 0, -1] }, 1, hit), false);
});

test('camera clamp, strict capture validation and shortest-path damping', () => {
	const camera = c.createCamera3d();
	camera.pitch = 100; camera.distance = 100; camera.target = [20, -20, 100];
	c.updateCamera3d(camera, 1);
	assert.deepEqual([camera.pitch, camera.distance, ...camera.target], [1.45, 18, 8, -8, 30]);
	camera.yaw = 100 * Math.PI + 3;
	c.camera3dPreset(camera, 'back', true);
	assert.ok(Math.abs(camera.goal[0] - camera.yaw) < Math.PI);
	const old = camera.distance;
	c.updateCamera3d(camera, 1, 0.1);
	assert.ok(camera.distance < old && camera.distance > 1.85);
	const captured = c.captureCamera3d(camera);
	assert.equal(c.validateCamera3d(captured), captured);
	for (const bad of [{ ...captured, yaw: NaN }, { ...captured, distance: 0 }, { ...captured, target: [0, 0, Infinity] }, { ...captured, meshQuality: 'ultra' }]) assert.throws(() => c.validateCamera3d(bad));
});

test('frustum slab tile bounds contain the target and remain capped through grazing and rear views', () => {
	const camera = c.createCamera3d(), range = {};
	for (let yaw = -Math.PI; yaw <= Math.PI; yaw += 0.13) {
		camera.yaw = yaw;
		for (const pitch of [-1.45, 0, 1.45]) {
			camera.pitch = pitch; c.updateCamera3d(camera, 2);
			assert.equal(c.camera3dTileRange(camera, -0.01, 0.01, 0.05, 0, 0, 5, range), range);
			assert.ok(range.count > 0 && range.count <= c.MAX_TILE_INSTANCES);
			assert.ok(range.ixMin <= 0 && range.ixMax >= 0 && range.iyMin <= 0 && range.iyMax >= 0);
		}
	}
	c.camera3dPreset(camera, 'top'); c.updateCamera3d(camera, 1);
	c.camera3dTileRange(camera, -20, -19, 1, 0, 0, 5, range);
	assert.equal(range.count, 0, 'slabs behind camera are culled');
});

test('frustum corners unproject once per camera update and are reused by every slab', () => {
	const camera = c.createCamera3d(), range = {};
	c.updateCamera3d(camera, 1);
	const corners = c.camera3dFrustumCorners(camera);
	assert.equal(c.camera3dFrustumCorners(camera), corners, 'unchanged cameras reuse the cached corners');
	const before = Array.from(corners);
	c.camera3dTileRange(camera, 0, 0.1, 1, 0, 0, 4, range);
	assert.deepEqual(Array.from(corners), before, 'slab culling never mutates the cache');
	camera.yaw += 0.4;
	c.updateCamera3d(camera, 1);
	assert.notDeepEqual(Array.from(c.camera3dFrustumCorners(camera)), before, 'a camera update refreshes the corners');
});

test('hot camera calls reuse all caller-owned buffers', () => {
	const camera = c.createCamera3d(), refs = Object.values(camera).filter(v => ArrayBuffer.isView(v));
	const ray = camera.ray, origin = ray.origin, direction = ray.direction, range = {};
	for (let i = 0; i < 100; i++) {
		assert.equal(c.updateCamera3d(camera, 1, 0.016), camera);
		assert.equal(c.camera3dRay(camera, 0.3, 0.6), ray);
		c.camera3dTileRange(camera, 0, 0.1, 1, 0, 0, 4, range);
	}
	assert.deepEqual(Object.values(camera).filter(v => ArrayBuffer.isView(v)), refs);
	assert.equal(ray.origin, origin); assert.equal(ray.direction, direction);
});
