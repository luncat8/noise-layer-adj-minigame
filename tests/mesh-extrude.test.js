// owns: periodic extrusion topology, profile, field and cache acceptance tests
// edit for: watertight fixtures, seam attributes, creases and adversarial budgets
const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../mesh-extrude.js');
const { surfaceSdfSample } = require('../surface-geometry.js');

function fixture(shape, edge = 'flat', n = 32, width = 5) {
	const pix = new Uint8ClampedArray(n * n * 4);
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const i = (y * n + x) * 4;
		pix[i] = 200; pix[i + 1] = 120; pix[i + 2] = 80;
		pix[i + 3] = shape((x + 0.5) / n, (y + 0.5) / n) ? 255 : 0;
	}
	return { pix, scale: n / 512, material: { edge, edgeWidth: width, thickness: 0.5 } };
}
const shapes = {
	disk: (x, y) => Math.hypot(x - 0.5, y - 0.5) < 0.29,
	hole: (x, y) => Math.hypot(x - 0.5, y - 0.5) > 0.22,
	window: (x, y) => !(x > 0.28 && x < 0.72 && y > 0.28 && y < 0.72),
	strut: (x, y) => Math.abs(x - 0.5) < 0.045 || Math.abs(y - 0.5) < 0.045,
	seam: (x, y) => Math.hypot(Math.min(x, 1 - x), y - 0.5) < 0.25
};
const meshOf = (layer, n = 32, options = {}) => m.buildExtrudedMesh(layer, 'low', { resolution: n, ...options });
const xyz = (mesh, index) => Array.from(mesh.vertices.slice(index * 8, index * 8 + 3));
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);

function topology(mesh, periodic = false) {
	const edges = new Map();
	let volume = 0;
	const key = p => p.map((v, i) => Math.round((periodic && i < 2 && v === 1 ? 0 : v) * 1e7)).join(',');
	for (let i = 0; i < mesh.indices.length; i += 3) {
		const p = Array.from(mesh.indices.slice(i, i + 3), index => xyz(mesh, index));
		const normal = cross(sub(p[1], p[0]), sub(p[2], p[0]));
		assert.ok(Math.hypot(...normal) > 1e-13, `degenerate triangle ${i / 3}`);
		volume += dot(p[0], cross(p[1], p[2])) / 6;
		for (let j = 0; j < 3; j++) {
			const a = key(p[j]), b = key(p[(j + 1) % 3]);
			assert.notEqual(a, b, 'edge must not collapse');
			const k = a < b ? a + ':' + b : b + ':' + a;
			const entry = edges.get(k) || [0, 0];
			entry[0]++; entry[1] += a < b ? 1 : -1; edges.set(k, entry);
		}
	}
	for (const [edge, [count, direction]] of edges) assert.ok(count === 2 && direction === 0, `edge ${edge}: count=${count} orientation=${direction}`);
	return volume;
}

for (const edge of ['flat', 'chamfer', 'rounded']) test(`${edge} profiles are watertight on islands, holes, windows, narrow struts and periodic seams`, () => {
	for (const [name, shape] of Object.entries(shapes)) {
		const mesh = meshOf(fixture(shape, edge));
		assert.ok(mesh.triCount > 0 && !mesh.sheet, name);
		assert.ok(mesh.vertices.every(Number.isFinite));
		const volume = topology(mesh, name !== 'disk');
		if (name === 'disk') assert.ok(volume > 0, 'outward signed island volume');
		for (let i = 0; i < mesh.vertices.length; i += 8) {
			const v = mesh.vertices;
			assert.ok(v[i + 2] >= 0 && v[i + 2] <= 1);
			const normal = [v[i + 3], v[i + 4], v[i + 5]];
			const length = Math.hypot(...normal);
			assert.ok(length > 0 && Number.isFinite(length));
			assert.ok(Math.abs(Math.hypot(...normal.map(x => x / length)) - 1) < 1e-4);
		}
	}
});

test('periodic seam heights and shading attributes match exactly', () => {
	for (const edge of ['flat', 'chamfer', 'rounded']) {
		const mesh = meshOf(fixture(shapes.seam, edge));
		for (let axis = 0; axis < 2; axis++) {
			const sides = [new Set(), new Set()];
			for (let i = 0; i < mesh.vertices.length; i += 8) {
				const v = mesh.vertices, side = v[i + axis];
				if (side !== 0 && side !== 1) continue;
				sides[side].add([v[i + 1 - axis], v[i + 2], v[i + 3], v[i + 4], v[i + 5]].join(','));
			}
			assert.deepEqual(sides[0], sides[1], `${edge}, axis ${axis}`);
		}
	}
});

test('full 256 tile caps merge to four triangles and empty tiles emit none', () => {
	const full = meshOf(fixture(() => true, 'rounded', 256), 256);
	assert.equal(full.triCount, 4);
	assert.equal(full.vtxCount, 8);
	const empty = meshOf(fixture(() => false));
	assert.equal(empty.triCount, 0); assert.equal(empty.vtxCount, 0);
});

test('flat wall normals face out of islands and into holes and vary smoothly along curved contours', () => {
	for (const hole of [false, true]) {
		const mesh = meshOf(fixture((x, y) => shapes.disk(x, y) !== hole));
		for (let i = 0; i < mesh.vertices.length; i += 8) {
			const v = mesh.vertices;
			if (v[i + 5] !== 0) continue;
			const radial = (v[i] - 0.5) * v[i + 3] + (v[i + 1] - 0.5) * v[i + 4];
			assert.ok(hole ? radial < 0 : radial > 0);
			assert.ok(Math.abs(Math.hypot(v[i + 3], v[i + 4]) - 1) < 1e-6);
		}
	}
	// Binary EDT gradients inside one texel used to alternate between axis and diagonal directions, which read as
	// comb stripes on near-edge-on sides. The wide smoothed stencil must keep neighbouring wall normals close.
	const mesh = meshOf(fixture(shapes.disk, 'flat', 128, 6), 128);
	const ring = [];
	for (let i = 0; i < mesh.vertices.length; i += 8) {
		const v = mesh.vertices;
		if (v[i + 5] !== 0 || v[i + 2] !== 0) continue;
		ring.push({ angle: Math.atan2(v[i + 1] - 0.5, v[i] - 0.5), nx: v[i + 3], ny: v[i + 4] });
	}
	ring.sort((a, b) => a.angle - b.angle);
	const jumps = [];
	for (let i = 1; i < ring.length; i++) {
		const a = ring[i], b = ring[i - 1];
		if (Math.abs(a.angle - b.angle) > 0.05) continue;
		jumps.push(Math.acos(Math.max(-1, Math.min(1, a.nx * b.nx + a.ny * b.ny))) * 180 / Math.PI);
	}
	jumps.sort((a, b) => a - b);
	assert.ok(jumps.length > 100, 'curved wall samples');
	assert.ok(jumps[Math.floor(jumps.length * 0.9)] < 6, `p90 wall normal jump ${jumps[Math.floor(jumps.length * 0.9)]} deg`);
	assert.ok(jumps[jumps.length - 1] < 12, `max wall normal jump ${jumps[jumps.length - 1]} deg`);
});

test('contour texture coordinates sample opaque alpha so sides never blend into the background', () => {
	const sample = (pix, size, u, v) => {
		const fx = u * size - 0.5, fy = v * size - 0.5;
		const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
		const wrap = (i) => ((i % size) + size) % size;
		const at = (x, y) => pix[(wrap(y) * size + wrap(x)) * 4 + 3] / 255;
		const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
		const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
		return top + (bottom - top) * ty;
	};
	for (const edge of ['flat', 'chamfer', 'rounded']) {
		for (const resolution of [64, 128]) {
			const layer = fixture(shapes.disk, edge, 256, 14);
			const mesh = meshOf(layer, resolution);
			let worst = 1;
			for (let i = 0; i < mesh.vertices.length; i += 8) {
				const alpha = sample(layer.pix, 256, mesh.vertices[i + 6], mesh.vertices[i + 7]);
				if (alpha < worst) worst = alpha;
			}
			assert.ok(worst > 0.98, `${edge} at ${resolution} sampled alpha ${worst}`);
		}
	}
});

test('bevel flank normals point out of the material on both faces', () => {
	for (const edge of ['chamfer', 'rounded']) {
		const mesh = meshOf(fixture(shapes.disk, edge));
		for (let i = 0; i < mesh.vertices.length; i += 8) {
			const v = mesh.vertices;
			if (Math.abs(v[i + 3]) + Math.abs(v[i + 4]) === 0) continue;
			const radial = (v[i] - 0.5) * v[i + 3] + (v[i + 1] - 0.5) * v[i + 4];
			assert.ok(radial > 0, `${edge} flank outward at ${v[i]}, ${v[i + 1]}`);
		}
	}
});

test('chamfer normals use the 40-percent face slope of the symmetric shell', () => {
	const layer = fixture(shapes.disk, 'chamfer', 256, 32);
	const mesh = meshOf(layer, 128);
	const band = layer.material.edgeWidth / (512 * layer.scale);
	const expected = 0.4 / band;
	let samples = 0;
	for (let i = 0; i < mesh.vertices.length; i += 8) {
		const nx = mesh.vertices[i + 3], ny = mesh.vertices[i + 4], nz = mesh.vertices[i + 5];
		if (!(nz < -1e-6) || Math.hypot(nx, ny) < 1e-6) continue;
		const slope = Math.hypot(nx, ny) / -nz;
		assert.ok(Math.abs(slope - expected) < 1e-5, `symmetric chamfer slope ${slope} vs ${expected}`);
		samples++;
	}
	assert.ok(samples > 10, 'chamfer flank samples');
});

test('symmetric shells retain a central wall; zero bevel width falls back to flat walls', () => {	for (const edge of ['chamfer', 'rounded']) {
		const mesh = meshOf(fixture(shapes.disk, edge));
		const positions = new Map();
		for (let i = 0; i < mesh.vertices.length; i += 8) {
			const key = [mesh.vertices[i], mesh.vertices[i + 1]].join(',');
			if (!positions.has(key)) positions.set(key, []);
			positions.get(key).push(mesh.vertices[i + 2]);
		}
		let central = false;
		for (const heights of positions.values()) for (const h of heights) {
			assert.ok(heights.some(other => Math.abs(other + h - 1) < 1e-7));
			if (Math.abs(h - 0.4) < 1e-7 && heights.some(other => Math.abs(other - 0.6) < 1e-7)) central = true;
		}
		assert.ok(central, 'front/back bevels end at 0.4 and 0.6, leaving a wall');
		const zero = meshOf(fixture(shapes.disk, edge, 32, 0));
		assert.ok(zero.vertices.some((v, i) => i % 8 === 5 && v === 0));
		topology(zero);
	}
});

// Independent oracle: the radius where the bilinearly sampled alpha crosses 0.5, per angle.
function alphaRadius(pix, size) {
	const sample = (x, y) => {
		const fx = x * size - 0.5, fy = y * size - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy);
		const tx = fx - x0, ty = fy - y0;
		const g = (i, j) => pix[((((j % size) + size) % size) * size + (((i % size) + size) % size)) * 4 + 3] / 255;
		return (g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx) * (1 - ty) + (g(x0, y0 + 1) * (1 - tx) + g(x0 + 1, y0 + 1) * tx) * ty;
	};
	let max = 0;
	for (let a = 0; a < 720; a++) {
		const angle = (a * Math.PI) / 360, dx = Math.cos(angle), dy = Math.sin(angle);
		let lo = 0.2, hi = 0.4;
		for (let i = 0; i < 30; i++) {
			const mid = (lo + hi) / 2;
			if (sample(0.5 + dx * mid, 0.5 + dy * mid) > 0.5) lo = mid; else hi = mid;
		}
		max = Math.max(max, lo);
	}
	return max;
}

// Vertices live at cell centres, so the rendered (world) position is position + originOffset.
function worldRadius(mesh) {
	const p = mesh.originOffset;
	let max = 0;
	for (let i = 0; i < mesh.vertices.length; i += 8) max = Math.max(max, Math.hypot(mesh.vertices[i] + p - 0.5, mesh.vertices[i + 1] + p - 0.5));
	return max;
}

test('mesh lattice samples match wrapped bilinear texels at even, odd and fractional steps', () => {
	for (const [size, n] of [[64, 32], [96, 32], [64, 64], [64, 128]]) {
		const sdf = new Float32Array(size * size);
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) sdf[y * size + x] = Math.sin(x * 0.3) + Math.cos(y * 0.2);
		const field = m.meshField(size, n, sdf);
		for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
			const expected = surfaceSdfSample(sdf, size, (x + 0.5) * size / n, (y + 0.5) * size / n) / size;
			assert.ok(Math.abs(field[y * n + x] - expected) < 1e-7, `${size}/${n} @${x},${y}`);
		}
	}
});

test('the extruded silhouette follows the alpha-0.5 contour at every mesh resolution', () => {
	const layer = fixture(shapes.disk, 'flat', 64, 6);
	const reference = alphaRadius(layer.pix, 64);
	for (const resolution of [32, 64, 128]) {
		const reached = worldRadius(meshOf(layer, resolution));
		// The downsampled box field bulged up to a full source texel past the edge; one cell of slack is all the
		// marching-squares lattice can be blamed for.
		assert.ok(Math.abs(reached - reference) <= 1 / resolution, `resolution ${resolution} reached ${reached} vs ${reference}`);
	}
	// Thin features keep their contour where the alpha puts it instead of drifting outward.
	const strut = fixture(shapes.strut, 'flat', 128, 6);
	assert.ok(Math.abs(worldRadius(meshOf(strut, 64)) - 0.5) < 0.06, 'two-texel strut contour stays centred');
	const field = m.meshField(64, 32, m.meshLayerSdf(layer, 64));
	assert.ok(field.every(Number.isFinite) && field.some((v) => v > 0) && field.some((v) => v < 0));
});

test('asymptotic decider separates diagonal ties and connects only the dominant saddle', () => {
	assert.equal(m.meshCellPolygons(new Float32Array([1, -2, -2, 1]), 2, 0, 0).length, 2);
	assert.equal(m.meshCellPolygons(new Float32Array([2, -1, -1, 2]), 2, 0, 0).length, 1);
	assert.equal(m.meshCellPolygons(new Float32Array([1, -1, -1, 1]), 2, 0, 0).length, 2);
});

test('checker rain respects the triangle cap; downgrade and sheet fallbacks are explicit', () => {
	const layer = fixture((x, y) => (Math.floor(x * 128) + Math.floor(y * 128)) % 2 === 0, 'flat', 128);
	const mesh = meshOf(layer, 128);
	assert.ok(mesh.triCount <= m.MAX_LAYER_TRIS);
	const fallback = meshOf(layer, 128, { maxTris: 10 });
	assert.equal(fallback.sheet, true); assert.equal(fallback.downgraded, true); assert.equal(fallback.triCount, 2);
	const downgraded = meshOf(fixture(shapes.disk, 'rounded', 256, 30), 256, { maxTris: 15000 });
	assert.ok(downgraded.triCount <= 15000);
	assert.equal(downgraded.downgraded, true);
	assert.equal(downgraded.meshRes, 128);
});

test('layer cache excludes material, pose and depth changes; geometry and normal fields invalidate', () => {
	const layer = fixture(shapes.disk);
	const first = m.layerMesh3d(layer, 'low');
	layer.material.thickness = 0.8; layer.material.roughness = 0.2; layer.depthScale = 0.3;
	layer.ox = 99; layer.oy = 20; layer.opacity = 0.5; layer.angle = 2;
	assert.equal(m.layerMesh3d(layer, 'low'), first);
	const refit = m.layerMesh3d(layer, 'low');
	const version = refit.version;
	layer.material.edge = 'rounded';
	assert.equal(m.layerMesh3d(layer, 'low'), refit, 'profile refits the same mesh');
	assert.ok(refit.version > version);
	layer.material.edgeWidth = 3;
	assert.equal(m.layerMesh3d(layer, 'low'), refit, 'width refits the same mesh');
	assert.equal(refit.edgeWidth, 3);
	for (const change of [() => layer.scale *= 2, () => layer.pix = layer.pix.slice(), () => layer.normalField = new Float32Array(layer.pix.length / 4 * 4), () => layer.mesh3d = null]) {
		const before = layer.mesh3d; change();
		assert.notEqual(m.layerMesh3d(layer, 'low'), before);
	}
});

test('seeded irregular and saddle-rich fields keep opposite half-edge twins', () => {
	let seed = 171;
	const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
	for (const edge of ['flat', 'chamfer', 'rounded']) {
		for (let run = 0; run < 4; run++) {
			const layer = fixture(() => random() > 0.45, edge, 16);
			topology(meshOf(layer, 16), true);
		}
	}
});

test('downsampled antialiased contours remain nondegenerate and aligned with texture coordinates', () => {
	for (const edge of ['flat', 'chamfer', 'rounded']) {
		const layer = fixture(shapes.disk, edge, 64);
		const mesh = meshOf(layer, 32);
		topology(mesh);
		assert.equal(mesh.originOffset, 0.5 / 32);
		for (let i = 0; i < mesh.vertices.length; i += 8) {
			const v = mesh.vertices;
			if (v[i + 5] === 0) continue;
			// Contour texels nudge at most one mesh cell inside the material so the sampled alpha stays opaque.
			const nudge = 1 / 32 + 1e-7;
			assert.ok(Math.abs(v[i + 6] - v[i] - mesh.originOffset) <= nudge);
			assert.ok(Math.abs(v[i + 7] - v[i + 1] - mesh.originOffset) <= nudge);
		}
	}
});

test('regeneration and in-place brush commits clear the mesh cache', () => {
	const vm = require('node:vm'), fs = require('node:fs');
	const layer = fixture(shapes.disk), pixels = layer.pix.slice();
	const contour = new Float32Array(pixels.length / 4).fill(1);
	const context = vm.createContext({ layer, pixels, contour, TILE: 32, generateWithSDF: () => ({ pix: pixels, sdf: contour }) });
	vm.runInContext(fs.readFileSync(require.resolve('../world.js'), 'utf8'), context);
	layer.mesh3d = { stale: true }; layer.normalField = { stale: true }; layer.sdf = { stale: true };
	vm.runInContext('regen(layer)', context);
	assert.equal(layer.mesh3d, null);
	assert.equal(layer.normalField, null);
	assert.equal(layer.sdf, null);
	assert.equal(layer.contourSdf, contour);
	vm.runInContext(fs.readFileSync(require.resolve('../ui/panel.js'), 'utf8'), context);
	layer.mesh3d = { stale: true }; layer.normalField = { stale: true }; layer.sdf = { stale: true };
	vm.runInContext('panel.ctx = { getImageData() { return { data: pixels }; } }; commitPix(layer)', context);
	assert.equal(layer.mesh3d, null);
	assert.equal(layer.normalField, null);
	assert.equal(layer.sdf, null);
	assert.equal(layer.contourSdf, null);
	for (const file of ['surface-geometry.js', 'camera3d.js', 'mesh-extrude.js']) vm.runInContext(fs.readFileSync(require.resolve('../' + file), 'utf8'), context);
	assert.ok(vm.runInContext('buildExtrudedMesh(layer, \'low\', { resolution: 32 }).triCount', context) > 0);
	assert.ok(vm.runInContext('createCamera3d().viewProjection.every(Number.isFinite)', context));
});
