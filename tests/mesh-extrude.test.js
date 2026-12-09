// owns: periodic extrusion topology, profile, field and cache acceptance tests
// edit for: watertight fixtures, seam attributes, creases and adversarial budgets
const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../mesh-extrude.js');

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

test('flat wall normals face out of islands and into holes; sharp corners stay creased', () => {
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
	const mesh = meshOf(fixture((x, y) => y > 0.3 && x > 0.3 && x + y < 1.1));
	const atPoint = new Map();
	for (let i = 0; i < mesh.vertices.length; i += 8) {
		const v = mesh.vertices;
		if (v[i + 5] !== 0 || v[i + 2] !== 0) continue;
		const key = `${v[i]},${v[i + 1]}`;
		if (!atPoint.has(key)) atPoint.set(key, []);
		atPoint.get(key).push([v[i + 3], v[i + 4]]);
	}
	assert.ok([...atPoint.values()].some(normals => normals.some(a => normals.some(b => dot(a, b) < 0.9))), 'sharp contour corners split normals');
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

test('symmetric shells meet at h=0.5; zero bevel width falls back to flat walls', () => {	for (const edge of ['chamfer', 'rounded']) {
		const mesh = meshOf(fixture(shapes.disk, edge));
		const positions = new Map();
		for (let i = 0; i < mesh.vertices.length; i += 8) {
			const key = [mesh.vertices[i], mesh.vertices[i + 1]].join(',');
			if (!positions.has(key)) positions.set(key, []);
			positions.get(key).push(mesh.vertices[i + 2]);
		}
		for (const heights of positions.values()) for (const h of heights) assert.ok(heights.some(other => Math.abs(other + h - 1) < 1e-7));
		const zero = meshOf(fixture(shapes.disk, edge, 32, 0));
		assert.ok(zero.vertices.some((v, i) => i % 8 === 5 && v === 0));
		topology(zero);
	}
});

test('box downsampling preserves fractional coverage, and sub-pixel field moves with alpha ramps', () => {
	const pix = new Uint8Array(4 * 4 * 4);
	for (let i = 0; i < 16; i++) pix[i * 4 + 3] = i % 4 < 2 ? 255 : 0;
	assert.deepEqual([...m.meshDownsampleAlpha(pix, 4, 2)], [1, 0, 1, 0]);
	assert.ok(Math.abs(m.meshDownsampleAlpha(pix, 4, 1)[0] - 0.5) < 1e-6);
	const alpha = new Float32Array([0, 0.4, 0.8, 1, 0, 0.4, 0.8, 1, 0, 0.4, 0.8, 1, 0, 0.4, 0.8, 1]);
	const sdf = m.meshPeriodicSdf(alpha, 4);
	assert.ok(sdf[1] < 0 && sdf[2] > 0);
	assert.ok(Math.abs(sdf[1]) < Math.abs(sdf[2]), 'sub-pixel crossing is nearer the 0.4 sample');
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

test('layer cache excludes thickness, drift, shading and depth scale; geometry changes invalidate', () => {
	const layer = fixture(shapes.disk);
	const first = m.layerMesh3d(layer, 'low');
	layer.material.thickness = 0.8; layer.material.roughness = 0.2; layer.depthScale = 0.3;
	layer.ox = 99; layer.oy = 20; layer.opacity = 0.5; layer.angle = 2;
	assert.equal(m.layerMesh3d(layer, 'low'), first);
	for (const change of [() => layer.material.edge = 'rounded', () => layer.material.edgeWidth = 3, () => layer.scale *= 2, () => layer.pix = layer.pix.slice(), () => layer.mesh3d = null]) {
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
			assert.ok(Math.abs(v[i + 6] - v[i] - mesh.originOffset) <= 0.5 / 64 + 1e-7);
			assert.ok(Math.abs(v[i + 7] - v[i + 1] - mesh.originOffset) <= 0.5 / 64 + 1e-7);
		}
	}
});

test('regeneration and in-place brush commits clear the mesh cache', () => {
	const vm = require('node:vm'), fs = require('node:fs');
	const layer = fixture(shapes.disk), pixels = layer.pix.slice();
	const context = vm.createContext({ layer, pixels, TILE: 32, generate: () => pixels });
	vm.runInContext(fs.readFileSync(require.resolve('../world.js'), 'utf8'), context);
	layer.mesh3d = { stale: true };
	vm.runInContext('regen(layer)', context);
	assert.equal(layer.mesh3d, null);
	vm.runInContext(fs.readFileSync(require.resolve('../ui/panel.js'), 'utf8'), context);
	layer.mesh3d = { stale: true };
	vm.runInContext('panel.ctx = { getImageData() { return { data: pixels }; } }; commitPix(layer)', context);
	assert.equal(layer.mesh3d, null);
	for (const file of ['surface-geometry.js', 'camera3d.js', 'mesh-extrude.js']) vm.runInContext(fs.readFileSync(require.resolve('../' + file), 'utf8'), context);
	assert.ok(vm.runInContext('buildExtrudedMesh(layer, \'low\', { resolution: 32 }).triCount', context) > 0);
	assert.ok(vm.runInContext('createCamera3d().viewProjection.every(Number.isFinite)', context));
});
