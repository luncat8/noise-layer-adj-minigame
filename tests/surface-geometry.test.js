// owns: solid edge-profile math tests
// edit for: profile endpoints, gradients, and normal invariants
const test = require('node:test');
const assert = require('node:assert/strict');
const geometry = require('../surface-geometry.js');

function profile(edge, u, thickness = 0.4, width = 0.2, nx = 0.6, ny = 0.8) {
	const out = { depth: 0, nx: 0, ny: 0, nz: 0 };
	assert.equal(geometry.surfaceGeometryProfile(edge, u, thickness, width, nx, ny, out), true);
	return out;
}

test('profile names are stable and rejected geometry does not mutate output', () => {
	assert.deepEqual(geometry.SURFACE_EDGE_PROFILES, { flat: 0, chamfer: 1, rounded: 2 });
	const out = { depth: 7, nx: 2, ny: 3, nz: 4 };
	assert.equal(geometry.surfaceGeometryProfile('unknown', 0.5, 0.4, 0.2, 1, 0, out), false);
	assert.deepEqual(out, { depth: 7, nx: 2, ny: 3, nz: 4 });
	assert.equal(geometry.surfaceGeometryProfile('rounded', 0.5, 0, 0.2, 1, 0, out), false);
	assert.equal(geometry.surfaceGeometryProfile('rounded', 1.1, 0.4, 0.2, 1, 0, out), false);
});

test('flat edge is a sharp horizontal wall with a normalized outward normal', () => {
	const p = profile('flat', 0.3);
	assert.equal(p.depth, 0.2);
	assert.deepEqual([p.nx, p.ny, p.nz], [0.6, 0.8, 0]);
});

test('chamfer is a constant-slope bevel and its normal follows the height gradient', () => {
	const a = profile('chamfer', 0);
	const b = profile('chamfer', 0.37);
	const c = profile('chamfer', 1);
	assert.equal(a.depth, 0.4);
	assert.equal(b.depth, 0.4 * 0.63);
	assert.equal(c.depth, 0);
	for (const p of [a, b, c]) assert.ok(Math.abs(Math.hypot(p.nx, p.ny, p.nz) - 1) < 1e-12);
	assert.ok(b.nx > 0 && b.ny > 0 && b.nz < 0);
	assert.ok(Math.abs(b.nx / -b.nz - 2 * 0.6) < 1e-12);
	assert.ok(Math.abs(b.ny / -b.nz - 2 * 0.8) < 1e-12);
});

test('rounded quarter profile has the correct endpoint limits and unit normals', () => {
	const contour = profile('rounded', 0);
	const front = profile('rounded', 1);
	assert.equal(contour.depth, 0.4);
	assert.deepEqual([contour.nx, contour.ny, contour.nz], [0.6, 0.8, 0]);
	assert.equal(front.depth, 0);
	assert.deepEqual([front.nx, front.ny, front.nz], [0, 0, -1]);
	for (let i = 1; i < 100; i++) {
		const p = profile('rounded', i / 100);
		assert.ok(Number.isFinite(p.depth) && Number.isFinite(p.nx) && Number.isFinite(p.ny) && Number.isFinite(p.nz));
		assert.ok(Math.abs(Math.hypot(p.nx, p.ny, p.nz) - 1) < 1e-12);
	}
});

test('profile normals agree with finite-difference depth gradients', () => {
	const width = 0.37;
	const thickness = 0.23;
	const h = 1e-5;
	for (const edge of ['chamfer', 'rounded']) {
		for (let i = 4; i <= 96; i += 4) {
			const u = i / 100;
			const lo = profile(edge, u - h, thickness, width);
			const hi = profile(edge, u + h, thickness, width);
			const p = profile(edge, u, thickness, width);
			const dqds = (hi.depth - lo.depth) / (2 * h * width);
			const expected = -dqds;
			assert.ok(Math.abs(p.nx / -p.nz - expected * 0.6) < 2e-5, `${edge} x normal at ${u}`);
			assert.ok(Math.abs(p.ny / -p.nz - expected * 0.8) < 2e-5, `${edge} y normal at ${u}`);
		}
	}
});
