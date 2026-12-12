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
	// Pixel centre 3.5 CSS px inside the contour: u = 3.5 / 8, depth = 0.4 T (1 - u), slope 0.4 T/B = 3.2 (B = 8 / 128).
	const o = solidAt(layer, CENTER + 34 + 0.5, CENTER + 0.5, 'chamfer');
	assert.ok(Math.abs(o.depth - 0.5 * 0.4 * (1 - 3.5 / 8)) < 1e-4, `depth ${o.depth}`);
	assert.ok(o.nx > 0.94 && Math.abs(o.ny) < 1e-6 && o.nz < 0, `normal ${o.nx} ${o.ny} ${o.nz}`);
	assert.ok(Math.abs(unit(o) - 1) < 1e-5);
	assert.ok(Math.abs(o.nx - 3.2 / Math.hypot(3.2, 1)) < 0.01);
});

test('hole walls face into the hole and the bevel depth follows the same profile', () => {
	const hole = { pix: disk(RADIUS, true) };
	// Centre 4.5 CSS px outside the hole contour, inside material: u = 4.5 / 8.
	const o = solidAt(hole, CENTER + 42 + 0.5, CENTER + 0.5, 'chamfer');
	assert.ok(o.nx < -0.94 && o.nz < 0, `hole normal ${o.nx} ${o.nz}`);
	assert.ok(Math.abs(o.depth - 0.5 * 0.4 * (1 - 4.5 / 8)) < 1e-4, `hole depth ${o.depth}`);
});

test('rounded profile is horizontal at the contour and shallower than chamfer mid-bevel', () => {
	const layer = { pix: disk(RADIUS) };
	const contour = solidAt(layer, CENTER + 37.5 + 0.5, CENTER + 0.5, 'rounded');
	assert.ok(contour.nx > 0.99 && Math.abs(contour.nz) < 0.1, `contour normal ${contour.nx} ${contour.nz}`);
	const mid = solidAt(layer, CENTER + 34 + 0.5, CENTER + 0.5, 'rounded');
	// Quarter-ellipse with radii B and 0.4 T: depth = T (1 - sqrt(1 - t^2)) with t = 1 - u.
	const t = 1 - 3.5 / 8;
	assert.ok(Math.abs(mid.depth - 0.5 * 0.4 * (1 - Math.sqrt(1 - t * t))) < 1e-4, `rounded mid depth ${mid.depth}`);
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

test('solid rim follows contour falloff while transmission remains thin-sheet-only', () => {
	const solid = { thickness: 0.5, edge: 'chamfer', edgeWidth: 8 };
	const lit = [light({ x: 0.1, y: 0.5, z: 0, i: 2 })];
	const dry = scene([plane(disk(RADIUS), solid)], lit);
	const wet = scene([plane(disk(RADIUS), { ...solid, rim: 1, transmission: 0.8 })], lit);
	const rimEdge = [CENTER - 37 - 0.5, CENTER + 0.5];
	const interior = [CENTER + 0.5, CENTER + 0.5];
	assert.ok(sample(wet, ...rimEdge)[0] > sample(dry, ...rimEdge)[0], 'solid contour catches a backlight');
	assert.deepEqual(sample(wet, ...interior), sample(dry, ...interior), 'rim stays off solid interiors and transmission stays disabled');
	const thinLit = [light({ x: 0.8, y: 0.5, z: 1, i: 2 })];
	const thin = scene([plane(disk(RADIUS), { rim: 1 })], thinLit);
	const thinOff = scene([plane(disk(RADIUS), { rim: 0 })], thinLit);
	assert.ok(sample(thin, CENTER + 37 + 0.5, CENTER + 0.5)[0] > sample(thinOff, CENTER + 37 + 0.5, CENTER + 0.5)[0], 'thin rim is visible');
	const zero = scene([plane(disk(RADIUS), { ...solid, thickness: 0, rim: 1 })], thinLit);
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

const full = () => {
	const pix = new Uint8ClampedArray(TILE * TILE * 4);
	for (let i = 0; i < pix.length; i += 4) { pix[i] = 200; pix[i + 1] = 120; pix[i + 2] = 60; pix[i + 3] = 255; }
	return pix;
};

const stripe = (u0, u1) => {
	const pix = new Uint8ClampedArray(TILE * TILE * 4);
	for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
		const o = (y * TILE + x) * 4, u = (x + 0.5) / TILE;
		pix[o] = 200; pix[o + 1] = 120; pix[o + 2] = 60; pix[o + 3] = u >= u0 && u < u1 ? 255 : 0;
	}
	return pix;
};

test('a source inside a solid slab is occluded across the slab volume while thin sheets ignore it', () => {
	// layers[0] is front (z = 0.5..1.1 when thickness = 0.6 at depthScale 1); layers[1] is back (z = 1.5).
	// A light at z = 0.8 sits behind the front plane: thin visibility ignores it, a solid slab swallows it.
	const inside = light({ x: 0.5, y: 0.5, z: 0.8, i: 2 });
	const back = plane(full(), {});
	const thinScene = scene([plane(disk(RADIUS), {}), back], [inside]);
	const solidScene = scene([plane(disk(RADIUS), { thickness: 0.6, edge: 'chamfer', edgeWidth: 8 }), back], [inside]);
	const besideThin = sample(thinScene, CENTER + RADIUS + 6.5, CENTER + 0.5);
	const besideSolid = sample(solidScene, CENTER + RADIUS + 6.5, CENTER + 0.5);
	assert.ok(besideThin[0] > 0.05, `thin sheet does not block a light behind its plane, got ${besideThin[0]}`);
	assert.equal(besideSolid[0], 0, `solid slab swallows a light inside its volume, got ${besideSolid[0]}`);
	// Moving the light outside the disk lights the open side and shadows the far side across the slab.
	const outside = light({ x: 0.08, y: 0.5, z: 0.8, i: 2 });
	const sideScene = scene([plane(disk(RADIUS), { thickness: 0.6, edge: 'flat' }), back], [outside]);
	assert.ok(sample(sideScene, 10.5, CENTER + 0.5)[0] > 0.05, 'open side sees light beside slab');
	assert.equal(sample(sideScene, SIZE - 10.5, CENTER + 0.5)[0], 0, 'far side is shadowed by slab');
});

test('vertical rays through a bevel clear the open space above it and block below its height', () => {
	// Disk radius 38, chamfer width 8, thickness 0.6 -> at s = 2 CSS px (x = 64 + 36), u = 0.25, zTop = 0.5 + 0.18 = 0.68; back bevel mirrors it.
	const front = plane(disk(RADIUS), { thickness: 0.6, edge: 'chamfer', edgeWidth: 8 });
	const s = scene([front, plane(full(), {})], []);
	buildSurfaceFrame(s, SIZE, SIZE, scratch, 0, frame);
	const x = (CENTER + 36) / SIZE, y = (CENTER + 0.5) / SIZE;
	assert.equal(shadowOcclusion(x, y, 0.2, x, y, 0.6, frame.planes, SIZE, surfaceAlpha, -1), 1, 'above bevel top clears');
	assert.equal(shadowOcclusion(x, y, 0.2, x, y, 0.8, frame.planes, SIZE, surfaceAlpha, -1), 0, 'below bevel top blocks');
	const rimX = (CENTER + 37.2) / SIZE;
	assert.equal(shadowOcclusion(rimX, y, 1.5, rimX, y, 0.0, frame.planes, SIZE, surfaceAlpha, -1), 0, 'near-rim full crossing blocks');
	// Horizontal coplanar ray across the slab interior is also occluded.
	assert.equal(shadowOcclusion(0.1, 0.5, 0.8, 0.9, 0.5, 0.8, frame.planes, SIZE, surfaceAlpha, -1), 0, 'dz=0 across slab blocks');
});

test('concave hole bevel catches self-shadow from its opposite lip while steep light stays lit', () => {
	const hole = plane(disk(20, true), { thickness: 0.6, edge: 'chamfer', edgeWidth: 8 });
	const rx = CENTER + 21.5, ry = CENTER + 0.5;
	const steep = sample(scene([hole], [light({ x: 0.5, y: 0.5, z: 0, i: 2 })]), rx, ry);
	assert.ok(steep[0] > 0.02, `overhead hole light reaches the bevel, got ${steep[0]}`);
	const grazing = light({ x: 0, y: 0.5, z: 0.45, i: 4 });
	const low = sample(scene([hole], [grazing]), rx, ry);
	assert.equal(low[0], 0, `opposite hole lip self-shadows a grazing light, got ${low[0]}`);
});

test('convex outer bevels never falsely self-shadow under front-facing lights', () => {
	for (const edge of ['chamfer', 'rounded']) {
		const layer = plane(disk(RADIUS), { thickness: 0.15, edge, edgeWidth: 12 });
		const s = scene([layer], []);
		buildSurfaceFrame(s, SIZE, SIZE, scratch, 0, frame);
		const pl = frame.planes[0];
		const out = { depth: 0, nx: 0, ny: 0, nz: -1 };
		const probes = [[0.5, 0.5, 0], [0.1, 0.5, 0], [0.9, 0.2, 0.1], [0.0, 0.5, 0.52]];
		let checked = 0;
		for (let y = 2; y < SIZE; y += 4) for (let x = 2; x < SIZE; x += 4) {
			const fx = (x + 0.5) / SIZE * TILE, fy = (y + 0.5) / SIZE * TILE;
			if (layer.pix[(Math.floor(fy) * TILE + Math.floor(fx)) * 4 + 3] < 255) continue;
			surfaceSolidSurface(pl.sdf, TILE, fx, fy, SIZE / TILE, SIZE, pl, out);
			if (out.depth <= 0) continue;
			const px = (x + 0.5) / SIZE, py = (y + 0.5) / SIZE, pz = pl.z + out.depth;
			for (const [sx, sy, sz] of probes) {
				if (out.nx * (sx - px) + out.ny * (sy - py) + out.nz * (sz - pz) <= 0.05) continue;
				checked++;
				const vis = shadowOcclusion(px, py, pz, sx, sy, sz, frame.planes, SIZE, surfaceAlpha, 0);
				assert.equal(vis, 1, `${edge} false self-shadow at ${x},${y} to ${sx},${sy},${sz}: ${vis}`);
			}
		}
		assert.ok(checked > 50, `checked ${checked} bevel rays`);
	}
});

test('thin casters still cast hard shadows inside mixed thin-and-solid stacks', () => {
	const thinFront = plane(stripe(0.375, 0.625), {});
	const solidBack = plane(full(), { thickness: 0.4, edge: 'chamfer', edgeWidth: 6 });
	const s = scene([thinFront, solidBack], [light({ x: 0.5, y: 0.5, z: 0, i: 2 })]);
	assert.equal(sample(s, 30.5, CENTER + 0.5)[0], 0, 'thin stripe must shadow the solid back layer');
	assert.ok(sample(s, 8.5, CENTER + 0.5)[0] > 0.05, 'unblocked area beside thin stripe stays lit');
});

test('thin stacks keep the plane-stub shadow and never build an SDF', () => {
	const thin = scene([plane(disk(RADIUS), { rim: 1 })], [light({ x: 0.2, y: 0.5, z: 1, i: 2 })]);
	buildSurfaceFrame(thin, SIZE, SIZE, scratch, gatherLights(thin, scratch), frame);
	assert.equal(frame.heightShadows, false);
	assert.equal(frame.planes[0].sdf, null);
	assert.equal(frame.planes[0].z1, frame.planes[0].z);
	const solid = scene([plane(disk(RADIUS), { thickness: 0.4 })], [light({ x: 0.2, y: 0.5, z: 1, i: 2 })]);
	buildSurfaceFrame(solid, SIZE, SIZE, scratch, gatherLights(solid, scratch), frame);
	assert.equal(frame.heightShadows, true);
	assert.ok(frame.planes[0].z1 > frame.planes[0].z);
	assert.ok(frame.planes[0].sdf instanceof Float32Array);
});
