// owns: CPU one-bounce buffers, gather weights, energy cap, visibility and silhouette regressions
// edit for: lighting.5 gate 4 reference fixtures
const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(globalThis, require('../noise.js'), require('../world.js'), require('../lighting.js'), require('../surface-lighting.js'), require('../surface-bounce.js'));

const SIZE = 128;
const tile = (fill) => {
	const pix = new Uint8ClampedArray(TILE * TILE * 4);
	for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) fill(x / TILE, (y * TILE + x) * 4, pix);
	return pix;
};
const solid = (r, g, b, a = 255) => tile((u, o, p) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = a; });
const stripe = (r, g, b) => tile((u, o, p) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = u >= 0.375 && u < 0.625 ? 255 : 0; });
const plane = (pix, material) => ({ pix, visible: true, opacity: 1, scale: SIZE / SPAN, ox: 0, oy: 0, lightAnchor: [0.5, 0.5], material: { ...defaultMaterial(), ...material } });
const scene = (layers, lights = [], lighting = {}) => ({ layers, bg: '#000000', lights, lighting: { ...defaultLighting(), mode: 'surface', ...lighting } });
const light = (o = {}) => ({ x: 0.5, y: 0.5, z: 0, i: 1, color: [1, 1, 1], radius: 0.02, ...o });
const frame = createSurfaceFrame();
const bounce = createSurfaceBounce();
const lights = new Array(MAX_LIGHTS + 1);
const prepare = (s) => {
	buildSurfaceFrame(s, SIZE, SIZE, lights, gatherLights(s, lights), frame);
	resizeSurfaceBounce(bounce, SIZE, SIZE);
	buildSurfaceBounce(frame, bounce);
};
const sample = (s, x = 8, y = 64, withBounce = false) => {
	prepare(s);
	return shadeSurfaceSample(frame, x, y, [0, 0, 0], withBounce ? bounce : null).slice();
};
const pixel = (index, cx = 16, cy = 16) => Array.from(bounce.buffers[index].slice((cy * bounce.width + cx) * 4, (cy * bounce.width + cx) * 4 + 4));
const close = (a, b, eps = 1e-6) => { for (let c = 0; c < 3; c++) assert.ok(Math.abs(a[c] - b[c]) <= eps * Math.max(1, Math.abs(b[c])), `ch${c}: ${a[c]} != ${b[c]}`); };

test('bounce buffers are bounded, reduced-resolution and reused until resize', () => {
	const b = createSurfaceBounce();
	assert.equal(b.step, 4);
	assert.equal(SURFACE_BOUNCE_SAMPLES, 8);
	assert.equal(resizeSurfaceBounce(b, SIZE, SIZE), true);
	assert.deepEqual([b.width, b.height, b.buffers.length], [32, 32, MAX_LAYERS + 1]);
	assert.equal(b.buffers[0].length, 32 * 32 * 4);
	const first = b.buffers[0];
	assert.equal(resizeSurfaceBounce(b, SIZE, SIZE), false);
	assert.equal(b.buffers[0], first);
	assert.equal(resizeSurfaceBounce(b, 256, 128), true);
	assert.deepEqual([b.width, b.height], [64, 32]);
	assert.notEqual(b.buffers[0], first);
	assert.equal(resizeSurfaceBounce(b, 0, 0), true);
	assert.deepEqual(b.buffers, []);
});

test('direct bounce buffers exclude ambient, emissive and specular radiance', () => {
	const p = plane(solid(255, 0, 0), { emissive: '#ffffff', emissiveStrength: 5 });
	const s = scene([p], [light({ x: 66 / SIZE, y: 66 / SIZE })], { ambient: 1 });
	prepare(s);
	const albedo = [1, 0, 0], P = { x: 66 / SIZE, y: 66 / SIZE, z: 0.5 };
	const S = { x: 66 / SIZE, y: 66 / SIZE, z: 0 };
	const d = Math.hypot(S.x - P.x, S.y - P.y, S.z - P.z);
	const incident = Math.PI * distanceFalloff(d, 0.02);
	const expected = surfaceDiffuse(albedo, 0, 0, 0, 0, -1, [incident, incident, incident], [0, 0, 0]);
	close(pixel(0), [...expected, 1]);
	p.material.metallic = 1;
	prepare(s);
	assert.deepEqual(pixel(0), [0, 0, 0, 1], 'metallic direct diffuse is zero even with a specular highlight');
});

test('bounce off is exact and a plane never bounces from itself', () => {
	const s = scene([plane(solid(180, 120, 60))], [light()]);
	const direct = sample(s);
	s.lighting.indirect = 1;
	assert.deepEqual(sample(s, 8, 64, true), direct);
});

test('one bounce adds the lower plane colour and stays within the direct diffuse budget', () => {
	const top = plane(solid(60, 60, 60), { roughness: 1 });
	const bottom = plane(solid(220, 40, 20), { roughness: 1 });
	const s = scene([top, bottom], [light(), light({ z: 1 })]);
	const direct = sample(s);
	s.lighting.indirect = 0.5;
	const half = sample(s, 8, 64, true);
	s.lighting.indirect = 1;
	const full = sample(s, 8, 64, true);
	assert.ok(full[0] > direct[0] && half[0] > direct[0] && full[0] > half[0]);
	assert.ok(full[0] > full[1] * 1.05 && full[1] > full[2], 'the lower red albedo tints the bounce');
	prepare(s);
	const budget = [0, 0, 0];
	shadeSurfaceReceiver(frame, 8, 64, 1, [0, 0, 0], budget);
	for (let c = 0; c < 3; c++) assert.ok(full[c] - direct[c] <= budget[c] + 1e-6, 'indirect energy never exceeds direct diffuse');
});

test('empty receiver texels stay empty and upsampling weights by coverage', () => {
	const top = plane(stripe(60, 60, 60));
	const bottom = plane(solid(0, 0, 0));
	const s = scene([top, bottom], [light()]);
	const direct = sample(s, 8, 64);
	s.lighting.indirect = 1;
	assert.deepEqual(sample(s, 8, 64, true), direct);
	assert.equal(pixel(1, 2, 16)[3], 0);
	const empty = [0, 0, 0];
	surfaceBounceSample(bounce, 1, 8, 64, empty);
	assert.deepEqual(empty, [0, 0, 0]);
	const buffer = bounce.buffers[1], o = (16 * bounce.width + 2) * 4;
	buffer[o] = 0.2; buffer[o + 1] = 0.1; buffer[o + 2] = 0; buffer[o + 3] = 1;
	buffer[o + 4] = 0; buffer[o + 5] = 0; buffer[o + 6] = 0; buffer[o + 7] = 0;
	surfaceBounceSample(bounce, 1, 11, 66, empty);
	close(empty, [0.15, 0.075, 0], 1e-6);
});

test('an intervening opaque caster blocks bounce; a transparent caster does not', () => {
	const source = plane(solid(255, 0, 0));
	const caster = plane(solid(255, 255, 255));
	const target = plane(solid(255, 255, 255));
	const s = scene([source, caster, target]);
	prepare(s);
	const buffer = bounce.buffers[0];
	for (let i = 0; i < buffer.length; i += 4) { buffer[i] = 1; buffer[i + 1] = 0; buffer[i + 2] = 0; buffer[i + 3] = 1; }
	let gathered = [0, 0, 0];
	surfaceBounceGather(frame, bounce, 64, 64, 2, gathered);
	assert.deepEqual(gathered, [0, 0, 0]);
	caster.pix = solid(255, 255, 255, 0);
	prepare(s);
	const transparent = bounce.buffers[0];
	for (let i = 0; i < transparent.length; i += 4) { transparent[i] = 1; transparent[i + 1] = 0; transparent[i + 2] = 0; transparent[i + 3] = 1; }
	surfaceBounceGather(frame, bounce, 64, 64, 2, gathered);
	assert.ok(gathered[0] > 0 && gathered[1] === 0 && gathered[2] === 0);
});

test('bounce gather is deterministic and reports unavailable buffers as zero', () => {
	const s = scene([plane(solid(80, 80, 80)), plane(solid(200, 100, 50))], [light(), light({ z: 1 })], { indirect: 1 });
	prepare(s);
	const a = [0, 0, 0], b = [0, 0, 0];
	surfaceBounceGather(frame, bounce, 20, 40, 1, a);
	surfaceBounceGather(frame, bounce, 20, 40, 1, b);
	assert.deepEqual(a, b);
	assert.ok(a[0] > 0);
	resizeSurfaceBounce(bounce, 0, 0);
	surfaceBounceGather(frame, bounce, 20, 40, 1, b);
	assert.deepEqual(b, [0, 0, 0]);
});
