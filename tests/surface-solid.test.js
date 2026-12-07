// owns: solid receiver geometry, layer SDF lifecycle and CPU solid shading tests
// edit for: bevel normals on outer and hole contours, profile limits, solid-vs-thin shading gates
const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(globalThis, require('../noise.js'), require('../world.js'), require('../lighting.js'), require('../surface-lighting.js'), require('../surface-bounce.js'), require('../surface-geometry.js'));

const SIZE = 128;
const CENTER = 64;
const RADIUS = 38;
const frame = createSurfaceFrame();
const scratch = new Array(MAX_LIGHTS + 1);
const disk = (radiusCss, hole = false) => {
	const pix = new Uint8ClampedArray(TILE * TILE * 4);
	const c = TILE / 2, r = radiusCss / SIZE * TILE;
	for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
		const inside = (Math.hypot(x + 0.5 - c, y + 0.5 - c) < r) !== hole;
		const o = (y * TILE + x) * 4;
		pix[o] = 200; pix[o + 1] = 120; pix[o + 2] = 60; pix[o + 3] = inside ? 255 : 0;
	}
	return pix;
};
const plane = (pix, material) => ({ pix, visible: true, opacity: 1, scale: SIZE / SPAN, ox: 0, oy: 0, lightAnchor: [0.5, 0.5], material: { ...defaultMaterial(), ...material } });
const scene = (layers, lights = [], lighting = {}) => ({ layers, bg: '#000000', lights, lighting: { ...defaultLighting(), mode: 'surface', ambient: 0, ...lighting } });
const light = (o) => ({ x: 0.5, y: 0.5, z: 0, i: 1, color: [1, 1, 1], radius: 0.02, ...o });
const sample = (s, x, y) => {
	buildSurfaceFrame(s, SIZE, SIZE, scratch, gatherLights(s, scratch), frame);
	return shadeSurfaceSample(frame, x, y, [0, 0, 0]).slice();
};
const solidAt = (layer, x, y, profile, edgeWidth = 8, thickness = 0.5) => {
	const out = { depth: 0, nx: 0, ny: 0, nz: 0 };
	surfaceSolidSurface(surfaceLayerSdf(layer), TILE, x / SIZE * TILE, y / SIZE * TILE, SIZE / TILE, SIZE, { profile, edgeWidth, thickness }, out);
	return out;
};
const unit = (o) => Math.hypot(o.nx, o.ny, o.nz);

test('chamfer bevel on an outer contour leans outward with the analytic depth and normal', () => {
	const layer = { pix: disk(RADIUS) };
	// Pixel centre 3.5 CSS px inside the contour: u = 3.5 / 8, depth = T (1 - u), slope T/B = 8 (B = 8 / 128).
	const o = solidAt(layer, CENTER + 34 + 0.5, CENTER + 0.5, 'chamfer');
	assert.ok(Math.abs(o.depth - 0.5 * (1 - 3.5 / 8)) < 1e-4, `depth ${o.depth}`);
	assert.ok(o.nx > 0.97 && Math.abs(o.ny) < 1e-6 && o.nz < 0, `normal ${o.nx} ${o.ny} ${o.nz}`);
	assert.ok(Math.abs(unit(o) - 1) < 1e-5);
	assert.ok(Math.abs(o.nx - 8 / Math.hypot(8, 1)) < 0.01);
});

test('hole walls face into the hole and the bevel depth follows the same profile', () => {
	const hole = { pix: disk(RADIUS, true) };
	// Centre 4.5 CSS px outside the hole contour, inside material: u = 4.5 / 8.
	const o = solidAt(hole, CENTER + 42 + 0.5, CENTER + 0.5, 'chamfer');
	assert.ok(o.nx < -0.97 && o.nz < 0, `hole normal ${o.nx} ${o.nz}`);
	assert.ok(Math.abs(o.depth - 0.5 * (1 - 4.5 / 8)) < 1e-4, `hole depth ${o.depth}`);
});

test('rounded profile is horizontal at the contour and shallower than chamfer mid-bevel', () => {
	const layer = { pix: disk(RADIUS) };
	const contour = solidAt(layer, CENTER + 37.5 + 0.5, CENTER + 0.5, 'rounded');
	assert.ok(contour.nx > 0.99 && Math.abs(contour.nz) < 0.1, `contour normal ${contour.nx} ${contour.nz}`);
	const mid = solidAt(layer, CENTER + 34 + 0.5, CENTER + 0.5, 'rounded');
	// Quarter-ellipse with radii B and T: depth = T (1 - sqrt(1 - t^2)) with t = 1 - u.
	const t = 1 - 3.5 / 8;
	assert.ok(Math.abs(mid.depth - 0.5 * (1 - Math.sqrt(1 - t * t))) < 1e-4, `rounded mid depth ${mid.depth}`);
	assert.ok(Math.abs(unit(mid) - 1) < 1e-5 && mid.nz < 0);
});

test('flat edges and the interior keep the front face with no bevel', () => {
	const layer = { pix: disk(RADIUS) };
	for (const profile of ['flat', 'chamfer', 'rounded']) {
		const interior = solidAt(layer, CENTER, CENTER, profile);
		assert.deepEqual([interior.depth, interior.nx, interior.ny, interior.nz], [0, 0, 0, -1], profile);
	}
	const flat = solidAt(layer, CENTER + 34 + 0.5, CENTER + 0.5, 'flat');
	assert.deepEqual([flat.depth, flat.nx, flat.ny, flat.nz], [0, 0, 0, -1]);
	const zeroWidth = solidAt(layer, CENTER + 34 + 0.5, CENTER + 0.5, 'chamfer', 0);
	assert.deepEqual([zeroWidth.depth, zeroWidth.nz], [0, -1], 'zero bevel width is a sharp wall, invisible top-down');
});

test('a front light lights the bevel that faces it and leaves the far bevel dark', () => {
	const s = scene([plane(disk(RADIUS), { thickness: 0.5, edge: 'chamfer', edgeWidth: 8 })], [light({ x: -0.3, y: 0.5, z: 0, i: 4 })]);
	const left = sample(s, CENTER - 34 + 0.5, CENTER + 0.5);
	const right = sample(s, CENTER + 34 + 0.5, CENTER + 0.5);
	assert.ok(left[0] > 0.05, `lit bevel ${left[0]}`);
	assert.equal(right[0], 0, 'far bevel faces away from the source');
});

test('solid receivers ignore the thin-sheet rim and transmission, and thickness zero keeps them', () => {
	const solid = { thickness: 0.5, edge: 'chamfer', edgeWidth: 8 };
	const lit = [light({ x: 0.5, y: 0.5, z: 2, i: 2 })];
	const dry = scene([plane(disk(RADIUS), solid)], lit);
	const wet = scene([plane(disk(RADIUS), { ...solid, rim: 1, transmission: 0.8 })], lit);
	for (const [x, y] of [[CENTER + 37 + 0.5, CENTER + 0.5], [CENTER + 30.5, CENTER + 0.5], [CENTER + 0.5, CENTER + 0.5]]) {
		assert.deepEqual(sample(wet, x, y), sample(dry, x, y), `solid at ${x},${y}`);
	}
	const thin = scene([plane(disk(RADIUS), { rim: 1 })], lit);
	const thinOff = scene([plane(disk(RADIUS), { rim: 0 })], lit);
	assert.ok(sample(thin, CENTER + 37 + 0.5, CENTER + 0.5)[0] > sample(thinOff, CENTER + 37 + 0.5, CENTER + 0.5)[0], 'thin rim is visible');
	const zero = scene([plane(disk(RADIUS), { ...solid, thickness: 0, rim: 1 })], lit);
	assert.deepEqual(sample(zero, CENTER + 37 + 0.5, CENTER + 0.5), sample(thin, CENTER + 37 + 0.5, CENTER + 0.5));
});

test('solid normals are finite unit vectors over every covered pixel of outer and hole fixtures', () => {
	for (const hole of [false, true]) {
		const layer = { pix: disk(RADIUS, hole) };
		for (const profile of ['chamfer', 'rounded']) {
			let covered = 0;
			for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
				const a = layer.pix[(Math.floor((y + 0.5) / SIZE * TILE) * TILE + Math.floor((x + 0.5) / SIZE * TILE)) * 4 + 3];
				if (a < 128) continue;
				covered++;
				const o = solidAt(layer, x + 0.5, y + 0.5, profile);
				assert.ok(Number.isFinite(o.depth) && o.depth >= 0 && o.depth <= 0.5 + 1e-9, `${profile} depth ${o.depth}`);
				assert.ok(Math.abs(unit(o) - 1) < 1e-5 && o.nz <= 1e-9, `${profile} normal ${o.nx} ${o.ny} ${o.nz}`);
			}
			assert.ok(covered > 1000);
		}
	}
});

test('layer SDF is cached until a writer clears it, then reflects the new alpha', () => {
	const layer = { pix: disk(RADIUS) };
	const first = surfaceLayerSdf(layer);
	assert.equal(surfaceLayerSdf(layer), first, 'cached reference');
	const centre = (CENTER / SIZE * TILE) * TILE + CENTER / SIZE * TILE;
	assert.ok(first[centre] > 0);
	layer.pix = disk(20);
	assert.equal(surfaceLayerSdf(layer), first, 'stale until cleared');
	layer.sdf = null;
	const second = surfaceLayerSdf(layer);
	assert.notEqual(second, first);
	assert.ok(second[centre] > 0);
	const outside = (CENTER / SIZE * TILE) * TILE + (CENTER + 30) / SIZE * TILE;
	assert.ok(second[outside] < 0);
});

test('regenerated and new layers start without an SDF and build one only when solid', () => {
	const w = newScene();
	const layer = w.layers[0];
	assert.equal(layer.sdf, null);
	buildSurfaceFrame(scene([layer], []), SIZE, SIZE, scratch, 0, frame);
	assert.equal(layer.sdf, null, 'thin layers never compute an SDF');
	layer.material = { ...defaultMaterial(), thickness: 0.3, edge: 'rounded', edgeWidth: 6 };
	buildSurfaceFrame(scene([layer], []), SIZE, SIZE, scratch, 0, frame);
	assert.ok(layer.sdf instanceof Float32Array, 'solid layers cache their SDF on first frame');
});

test('wrapped bilinear SDF sampling agrees across the seam and at texel centres', () => {
	const sdf = Float32Array.from({ length: 16 }, (_, i) => i - 7);
	assert.equal(surfaceSdfSample(sdf, 4, 1.5, 2.5), sdf[2 * 4 + 1]);
	assert.equal(surfaceSdfSample(sdf, 4, 0, 1.5), surfaceSdfSample(sdf, 4, 4, 1.5));
	assert.equal(surfaceSdfSample(sdf, 4, 0.25, 1.5), surfaceSdfSample(sdf, 4, 4.25, 1.5));
});
