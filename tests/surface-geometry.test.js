// owns: solid edge-profile math tests
// edit for: profile endpoints, gradients, and normal invariants
const test = require('node:test');
const assert = require('node:assert/strict');
const geometry = require('../surface-geometry.js');
const noise = require('../noise.js');

function profile(edge, u, thickness = 0.4, width = 0.2, nx = 0.6, ny = 0.8) {
	const out = { depth: 0, nx: 0, ny: 0, nz: 0 };
	assert.equal(geometry.surfaceGeometryProfile(edge, u, thickness, width, nx, ny, out), true);
	return out;
}

test('wrapped signed distance has inside/outside signs, half-pixel contour offsets and seam continuity', () => {
	const alpha = new Uint8Array([255, 255, 0, 0, 0]);
	const out = new Float32Array(alpha.length);
	assert.equal(geometry.surfaceSignedDistance(alpha, 5, 1, out), out);
	assert.deepEqual([...out], [0.5, 0.5, -0.5, -1.5, -0.5]);
	assert.equal(out[4], -0.5, 'the first/last samples see the same wrapped contour');
	assert.deepEqual([...geometry.surfaceSignedDistance(new Float32Array([1, 1, 0, 0]), 2, 2)], [0.5, 0.5, -0.5, -0.5]);
	assert.deepEqual([...geometry.surfaceSignedDistance(new Uint8Array(4).fill(255), 2, 2)], [64, 64, 64, 64]);
	assert.deepEqual([...geometry.surfaceSignedDistance(new Uint8Array(4), 2, 2)], [-64, -64, -64, -64]);
});

test('wrapped distance matches an analytic circle within half a pixel around the contour', () => {
	const size = 31;
	const center = 15;
	const radius = 8.5;
	const alpha = new Uint8Array(size * size);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			if (Math.hypot(x - center, y - center) < radius) alpha[y * size + x] = 255;
		}
	}
	const sdf = geometry.surfaceSignedDistance(alpha, size, size, undefined, 16);
	let maxError = 0;
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const expected = radius - Math.hypot(x - center, y - center);
			if (Math.abs(expected) > 3) continue;
			maxError = Math.max(maxError, Math.abs(sdf[y * size + x] - expected));
		}
	}
	assert.ok(maxError <= 0.5, `circle contour band error ${maxError}px`);
});

test('procedural SDF hook preserves generated pixels and exposes signed hole distance', () => {
	const gen = { seed: 717, mode: 'duo', slope: 2, smooth: 0, dist: 'uniform', contrast: 1, a: '#ffffff', b: '#000000', holes: 'blobs', amount: 0.55, hslope: 1, hsize: 0.6, edge: 0, rim: 0 };
	const plain = noise.generate(gen);
	const withSdf = noise.generateWithSDF(gen);
	assert.deepEqual(withSdf.pix, plain);
	assert.equal(withSdf.sdf.length, noise.TILE * noise.TILE);
	assert.ok(withSdf.sdf.some(value => value > 0));
	assert.ok(withSdf.sdf.some(value => value < 0));
	for (let i = 0; i < withSdf.sdf.length; i++) {
		const alpha = plain[i * 4 + 3];
		if (alpha > 128) assert.ok(withSdf.sdf[i] >= 0, `material sign at ${i}`);
		if (alpha < 127) assert.ok(withSdf.sdf[i] <= 0, `hole sign at ${i}`);
	}
	for (const hsize of [0, 0.5]) {
		const squares = { ...gen, seed: 99, holes: 'squares', amount: 0.45, hsize };
		const bytes = noise.generate(squares);
		const result = noise.generateWithSDF(squares);
		assert.deepEqual(result.pix, bytes);
		for (let i = 0; i < result.sdf.length; i++) {
			const alpha = bytes[i * 4 + 3];
			if (alpha > 128) assert.ok(result.sdf[i] >= 0, `square material sign at ${i}`);
			if (alpha < 127) assert.ok(result.sdf[i] <= 0, `square hole sign at ${i}`);
		}
	}
	const flat = noise.generateWithSDF({ ...gen, holes: 'none', amount: 0 });
	assert.ok(flat.sdf.every(value => value === 64));
});

test('shading field separates smooth normals from the metric distance and stays periodic', () => {
	const size = 64, center = 31.5, radius = 19;
	const alpha = new Uint8Array(size * size);
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) alpha[y * size + x] = Math.hypot(x - center, y - center) < radius ? 255 : 0;
	const sdf = geometry.surfaceSignedDistance(alpha, size, size);
	const field = geometry.surfaceNormalField(null, sdf, size);
	assert.equal(field.length, size * size * 4);
	assert.ok(field.every(Number.isFinite));
	const at = (x, y) => (y * size + x) * 4;
	assert.ok(field[at(center | 0, center | 0) + 2] > 10, 'blurred distance retains material depth');
	assert.ok(field[at(0, 0) + 2] < -10, 'blurred distance retains exterior sign');
	assert.equal(field[at(center | 0, center | 0) + 3], 64, 'wide disk interior is not a narrow feature');
	const edgeX = Math.round(center + radius), edgeY = center | 0;
	assert.ok(field[at(edgeX, edgeY)] > 0.99, 'painted fallback normal points out of the disk');
	assert.ok(Math.abs(field[at(edgeX, edgeY) + 1]) < 0.05);
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
		const i = at(x, y);
		if (Math.abs(sdf[y * size + x]) > 3) continue;
		assert.ok(Math.abs(Math.hypot(field[i], field[i + 1]) - 1) < 1e-5, `unit normal at ${x},${y}`);
	}
	const seam = geometry.surfaceNormalField(null, geometry.surfaceSignedDistance(new Uint8Array(size * size).fill(255), size, size), size);
	assert.equal(seam[at(0, 0) + 2], seam[at(size - 1, 0) + 2], 'wrapped blur meets the periodic seam');
	const contour = sdf.slice();
	const procedural = geometry.surfaceNormalField(contour, sdf, size);
	assert.equal(procedural[at(0, 0) + 2], field[at(0, 0) + 2], 'normal source does not change the profile distance');
});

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
	assert.equal(a.depth, 0.4 * 0.4);
	assert.equal(b.depth, 0.4 * 0.4 * 0.63);
	assert.equal(c.depth, 0);
	for (const p of [a, b, c]) assert.ok(Math.abs(Math.hypot(p.nx, p.ny, p.nz) - 1) < 1e-12);
	assert.ok(b.nx > 0 && b.ny > 0 && b.nz < 0);
	assert.ok(Math.abs(b.nx / -b.nz - 0.8 * 0.6) < 1e-12);
	assert.ok(Math.abs(b.ny / -b.nz - 0.8 * 0.8) < 1e-12);
});

test('rounded quarter profile has the correct endpoint limits and unit normals', () => {
	const contour = profile('rounded', 0);
	const front = profile('rounded', 1);
	assert.equal(contour.depth, 0.4 * 0.4);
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

test('bevel normal stencil suppresses the comb on binary curved contours', () => {
	const size = 128, radius = 38;
	const alpha = Uint8Array.from({ length: size * size }, (_, i) => Math.hypot(i % size + 0.5 - 64, Math.floor(i / size) + 0.5 - 64) < radius ? 255 : 0);
	const sdf = geometry.surfaceSignedDistance(alpha, size, size);
	const out = { x: 0, y: 0 };
	let oldError = 0, error = 0;
	for (let i = 0; i < 1000; i++) {
		const angle = i * Math.PI * 2 / 1000, cx = Math.cos(angle), cy = Math.sin(angle);
		const x = 64 + 35 * cx, y = 64 + 35 * cy;
		const dx = geometry.surfaceSdfSample(sdf, size, x + 1, y) - geometry.surfaceSdfSample(sdf, size, x - 1, y);
		const dy = geometry.surfaceSdfSample(sdf, size, x, y + 1) - geometry.surfaceSdfSample(sdf, size, x, y - 1);
		const length = Math.hypot(dx, dy);
		oldError += (dx / length + cx) ** 2 + (dy / length + cy) ** 2;
		assert.equal(geometry.surfaceSdfGradient(sdf, size, x, y, out), true);
		error += (out.x + cx) ** 2 + (out.y + cy) ** 2;
	}
	assert.ok(error < oldError * 0.15, `normal error squared ${error / oldError} of old stencil`);
});

test('narrow stripes cap bevel width and a broad disk interior stays uncapped', () => {
	const size = 64, alpha = new Uint8Array(size * size);
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) alpha[y * size + x] = x >= 30 && x <= 34 ? 255 : 0;
	const sdf = geometry.surfaceSignedDistance(alpha, size, size);
	const field = geometry.surfaceNormalField(null, sdf, size);
	const at = (x, y) => (y * size + x) * 4;
	assert.equal(field[at(32, 32) + 3], 2.5, 'stripe centre is capped at its half-width');
	assert.equal(geometry.surfaceProfileBand(8, field[at(32, 32) + 3]), 2.5);
	assert.equal(geometry.surfaceProfileDistance(sdf[32 * size + 32], field[at(32, 32) + 2], field[at(32, 32) + 3]), 2.5);
	const disk = new Uint8Array(size * size);
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) disk[y * size + x] = Math.hypot(x - 31.5, y - 31.5) < 19 ? 255 : 0;
	const broad = geometry.surfaceNormalField(null, geometry.surfaceSignedDistance(disk, size, size), size);
	assert.equal(broad[at(31, 31) + 3], 64);
});
