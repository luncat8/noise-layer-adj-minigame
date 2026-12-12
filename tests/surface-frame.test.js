// owns: Surface frame build and CPU per-sample reference fixtures, CPU renderer Surface path isolation
// edit for: lighting.5 gate 2 direct Surface numeric fixtures
const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(globalThis, require('../noise.js'), require('../world.js'), require('../lighting.js'), require('../surface-lighting.js'), require('../surface-bounce.js'), require('../text-mask.js'));
const { createRenderer } = require('../renderer.js');

const SIZE = 128;
const tile = (fill) => {
	const pix = new Uint8ClampedArray(TILE * TILE * 4);
	for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) fill(x / TILE, (y * TILE + x) * 4, pix);
	return pix;
};
const solid = (r, g, b, a = 255) => tile((u, o, p) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = a; });
// Vertical stripe u in [0.375, 0.625): 32 CSS px wide at a 128 px period.
const stripe = (r, g, b, a = 255) => tile((u, o, p) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = u >= 0.375 && u < 0.625 ? a : 0; });
const plane = (pix, material) => ({ pix, visible: true, opacity: 1, scale: SIZE / SPAN, ox: 0, oy: 0, lightAnchor: [0.5, 0.5], material: { ...defaultMaterial(), ...material } });
const scene = (layers, lighting, lights = []) => ({ layers, bg: '#000000', lights, lighting: { ...defaultLighting(), mode: 'surface', ...lighting } });
const light = (o) => ({ x: 0.5, y: 0.5, z: 0, i: 1, color: [1, 1, 1], radius: 0.02, ...o });
const frame = createSurfaceFrame();
const scratch = new Array(MAX_LIGHTS + 1);
const sample = (s, x, y) => {
	buildSurfaceFrame(s, SIZE, SIZE, scratch, gatherLights(s, scratch), frame);
	return shadeSurfaceSample(frame, x, y, [0, 0, 0]).slice();
};
const close = (a, b, eps, label) => {
	for (let c = 0; c < 3; c++) assert.ok(Math.abs(a[c] - b[c]) <= eps * Math.max(1, Math.abs(b[c])), `${label}: ch${c} ${a[c]} != ${b[c]}`);
};
const linear = (v) => srgbToLinear(v / 255);

test('explicit depth scale is honored regardless of slab thickness', () => {
	const w = scene([plane(solid(80, 90, 100), { thickness: 0.8 })], { depthScale: 0.05 });
	assert.equal(effectiveDepthScale(w), 0.05);
});

test('an opaque receiver reflects albedo with Lambert angle and inverse-square distance; off is black', () => {
	const albedo = [linear(200), linear(120), linear(60)];
	const back = plane(solid(200, 120, 60));
	const s = scene([back], {}, [light()]);
	const x = 100.5, y = 64.5;
	const P = { x: x / SIZE, y: y / SIZE, z: 0.5 };
	const dx = 0.5 - P.x, dy = 0.5 - P.y, dz = -0.5;
	const d = Math.hypot(dx, dy, dz);
	const incident = Math.PI * distanceFalloff(d, 0.02);
	const expected = surfaceRadiance(albedo, 0.5, 0, [0, 0, 0], 0, dx / d, dy / d, dz / d, [incident, incident, incident], [0, 0, 0]);
	close(sample(s, x, y), expected, 1e-6, 'analytic off-axis response (float32 albedo table)');
	const onAxis = sample(s, 64.5 + 2, 64.5);
	assert.ok(onAxis[0] > expected[0], 'brighter under the source');
	s.lighting.depthScale = 2;
	assert.ok(sample(s, x, y)[0] < expected[0] / 2, 'farther planes receive less');
	s.lighting.depthScale = 1;
	back.pix = solid(60, 120, 200);
	const swapped = sample(s, x, y);
	assert.ok(swapped[2] > swapped[0], 'reflected colour follows albedo');
	s.lights = [];
	assert.deepEqual(sample(s, x, y), [0, 0, 0], 'ambient and sources off leave covered non-emissive receivers black');
	s.lighting.ambient = 0.25;
	close(sample(s, x, y), [linear(60) * 0.25, linear(120) * 0.25, linear(200) * 0.25], 1e-6, 'ambient');
});

test('Ctrl+left shrinks the cursor bulb without brightening its centre or the surface', (t) => {
	const saved = { ...cursorLight };
	t.after(() => Object.assign(cursorLight, saved));
	Object.assign(cursorLight, { on: true, x: 0.5, y: 0.5, z: 0, i: 0.5, radius: 0.3 });
	const s = scene([plane(solid(110, 110, 110))], { depthScale: 0.12, quality: 'high', softness: 0.04 });
	const centre = sample(s, 64, 64), edge = sample(s, 65, 64), surface = sample(s, 71, 64);
	cursorLightGesture(-160, 0, false, true, 1);
	assert.equal(cursorLight.i, 0.5);
	close(sample(s, 64, 64), centre, 1e-12, 'same bulb peak');
	close(sample(s, 71, 64), surface, 1e-12, 'same illumination beyond the bulb');
	assert.ok(sample(s, 65, 64)[0] < edge[0], 'the visible bulb gets smaller');

	const radius = cursorLight.radius;
	cursorLightGesture(0, -40, false, true, 1);
	assert.equal(cursorLight.radius, radius);
	assert.ok(sample(s, 64, 64)[0] > centre[0], 'Ctrl+up brightens the bulb');
	const brighter = sample(s, 71, 64);
	assert.ok(brighter[0] > surface[0], 'Ctrl+up brightens the surface');
	spawnLight(s, cursorLight.x, cursorLight.y, cursorLight.z, cursorLight.i);
	cursorLight.on = false;
	s.lights = prepareLights(captureLights(s));
	close(sample(s, 71, 64), brighter, 1e-12, 'placing and restoring the light preserves its brightness');
});

test('minimum-size bulbs survive between sample centres at every CPU resolution', () => {
	const s = scene([], { depthScale: 4 }, [light()]);
	buildSurfaceFrame(s, SIZE, SIZE, scratch, gatherLights(s, scratch), frame);
	for (const step of [1, ...Object.values(SURFACE_CPU_STEP)]) {
		const side = SIZE / step;
		const bytes = new Uint8ClampedArray(side * side * 4);
		shadeSurfaceImage(frame, side, side, step, bytes);
		for (const x of [side / 2 - 1, side / 2]) for (const y of [side / 2 - 1, side / 2]) {
			assert.ok(bytes[4 * (y * side + x)] > 100, `missing bulb at step ${step}`);
		}
	}
});

test('a caster blocks only its own source; fractional, hidden, wrapped and moving casters', () => {
	const front = plane(stripe(230, 230, 230));
	const back = plane(solid(200, 120, 60));
	const a = light(), b = light({ x: 0.05, i: 0.5 });
	const s = scene([front, back], {}, [a]);
	// The back point at x = 30 sees the source through the stripe (segment crosses z = 0.5 at x = 30/3 + 128/3).
	assert.deepEqual(sample(s, 30.5, 64.5), [0, 0, 0]);
	front.visible = false;
	const open = sample(s, 30.5, 64.5);
	front.visible = true;
	assert.ok(open[0] > 0.05, 'hidden casters never occlude');
	front.opacity = 0.5;
	close(sample(s, 30.5, 64.5), open.map((v) => v * 0.5), 1e-9, 'half opacity transmits half');
	front.opacity = 1;
	front.pix = stripe(230, 230, 230, 128);
	close(sample(s, 30.5, 64.5), open.map((v) => v * (1 - 128 / 255)), 1e-9, 'fractional alpha transmission');
	front.pix = stripe(230, 230, 230);
	s.lights = [b];
	const onlyB = sample(s, 30.5, 64.5);
	s.lights = [a, b];
	close(sample(s, 30.5, 64.5), onlyB, 1e-12, 'a blocked light never darkens a second source');
	s.lights = [a];
	front.ox = SIZE;
	assert.deepEqual(sample(s, 30.5, 64.5), [0, 0, 0], 'one full period wraps to the same shadow');
	front.ox = 40;
	close(sample(s, 30.5, 64.5), open, 1e-9, 'moving the caster moves its shadow');
	front.ox = 0;
	front.scale = 2 * SIZE / SPAN;
	assert.ok(sample(s, 30.5, 64.5)[0] > 0, 'each caster samples its own period');
});

test('segments respect depth direction and exclude both endpoints', () => {
	const front = plane(stripe(230, 230, 230));
	const back = plane(solid(200, 120, 60));
	const s = scene([front, back], {}, [light({ z: 1 })]);
	assert.ok(sample(s, 30.5, 64.5)[0] > 0, 'a caster behind the source never shadows');
	assert.deepEqual(sample(s, 64.5, 64.5), [0, 0, 0], 'a source behind a one-sided sheet does not light its front');
	front.material.transmission = 0.6;
	assert.ok(sample(s, 64.5, 64.5)[0] > 0, 'thin-sheet transmission lets backlight through');
	front.material.transmission = 0;
	back.pix = stripe(200, 120, 60);
	s.bg = '#ffffff';
	s.lights = [light({ z: 2 })];
	const bgOnly = sample(s, 8.5, 64.5);
	assert.ok(bgOnly[0] > 0, 'the background receives a source under every layer');
	s.lights = [light({ z: 1.5 })];
	assert.ok(Number.isFinite(sample(s, 64.5, 64.5)[0]), 'a source on a plane stays bounded');
	s.lighting.depthScale = 0.05;
	s.lights = [light({ radius: 0 })];
	const shallow = sample(s, 64.5 + 3, 64.5);
	assert.ok(Number.isFinite(shallow[0]) && shallow[0] > 0, 'depth approaching a plane stays finite');
});

test('backlit rim is a material-side edge highlight independent of flat transmission', () => {
	const back = plane(stripe(200, 120, 60));
	const s = scene([back], {}, [light({ z: 2 })]);
	back.material.transmission = 0.6;
	const flatEdge = sample(s, 48.5, 64.5);
	const flatInterior = sample(s, 64.5, 64.5);
	back.material.rim = 1;
	close(sample(s, 64.5, 64.5), flatInterior, 1e-9, 'flat backlight survives inside coverage');
	assert.equal(frame.planes[0].edge, 0, 'opaque interior has no material-side edge mask');
	const rimEdge = sample(s, 48.5, 64.5);
	assert.ok(rimEdge[0] > flatEdge[0] * 1.1, 'a coverage edge catches the rim');
	const pl = frame.planes[0], dx = 0.5 - 48.5 / SIZE, dy = 0.5 - 64.5 / SIZE;
	const dLen = Math.hypot(dx, dy, 0.5);
	const expected = surfaceRadiance([linear(200), linear(120), linear(60)], 0.5, 0, [0, 0, 0], back.material.transmission, dx / dLen, dy / dLen, 0.5 / dLen, [Math.PI * distanceFalloff(dLen, 0.02), Math.PI * distanceFalloff(dLen, 0.02), Math.PI * distanceFalloff(dLen, 0.02)], [0, 0, 0], pl.edge, 1, pl.edgeX, pl.edgeY);
	close(rimEdge, expected, 1e-6, 'edge gain follows border distance and source direction');
	assert.ok(rimEdge[0] < flatEdge[0] * 20, 'transmission plus rim stays bounded');
	assert.ok(Math.abs(Math.hypot(pl.edgeX, pl.edgeY) - 1) < 1e-9, 'the receiver stores a unit outward contour normal');
	assert.ok(pl.edgeX < -0.99, 'the left stripe wall faces outward into the hole');
	back.material.rim = 0;
	close(sample(s, 48.5, 64.5), flatEdge, 1e-9, 'rim 0 keeps the flat thin-sheet model');
	back.material.transmission = 0;
	const opaqueInterior = sample(s, 64.5, 64.5);
	back.material.rim = 1;
	assert.ok(sample(s, 48.5, 64.5)[0] > 0, 'an opaque material still catches a backlit edge');
	assert.deepEqual(sample(s, 64.5, 64.5), opaqueInterior, 'rim does not brighten opaque interiors');
	s.lights = [light()];
	const front = sample(s, 48.5, 64.5);
	back.material.rim = 1;
	close(sample(s, 48.5, 64.5), front, 1e-9, 'rim never changes front-side shading');
});

test('rim width keeps a narrow boundary at constant brightness and fades through wider borders', () => {
	const receiver = plane(stripe(255, 255, 255), { rim: 1 });
	const s = scene([receiver], { rimWidth: 1 }, [light({ x: 0.3, z: 2, i: 3 })]);
	const firstNarrow = sample(s, 48.5, 64.5);
	assert.equal(frame.rimWidth, 1);
	assert.ok(frame.planes[0].edge > 1.15, 'the first narrow-rim pixel carries the hot core above the plateau');
	assert.ok(firstNarrow[0] > 1, 'linear Surface radiance retains a bright HDR edge');
	const insideNarrow = sample(s, 54.5, 64.5);
	assert.equal(frame.planes[0].edge, 0, 'the narrow rim ends beyond its boundary pixel');
	assert.deepEqual(insideNarrow, [0, 0, 0], 'narrow rim leaves the interior dark');

	s.lighting.rimWidth = 8;
	const firstWide = sample(s, 48.5, 64.5);
	const firstWideEdge = frame.planes[0].edge;
	const fadedWide = sample(s, 54.5, 64.5);
	assert.ok(firstWideEdge > 1.2, 'the first wide-rim pixel stays hotter than the plateau');
	assert.ok(firstWide[0] > fadedWide[0] * 5 && fadedWide[0] > insideNarrow[0], 'wide-rim radiance falls sharply with border distance');
	sample(s, 50.5, 64.5);
	assert.ok(frame.planes[0].edge > 0.7 && frame.planes[0].edge < firstWideEdge, 'the wide band fades monotonically inward');
	sample(s, 56.5, 64.5);
	assert.equal(frame.planes[0].edge, 0, 'the wide band ends at the set width');

	s.lighting.rimWidth = 0;
	assert.deepEqual(sample(s, 48.5, 64.5), [0, 0, 0], 'zero width disables rim without changing one-sided material');
	assert.equal(frame.planes[0].edge, 0);
});

test('rim facing follows the light side and wide settings still catch narrow stripes', () => {
	const receiver = plane(stripe(255, 255, 255), { rim: 1 });
	const s = scene([receiver], { rimWidth: 4 }, [light({ x: 0.5 - 48.5 / SIZE, z: 2, i: 3 })]);
	const facingLight = sample(s, 48.5, 64.5);
	s.lights = [light({ x: 1 - (0.5 - 48.5 / SIZE), z: 2, i: 3 })];
	const awayLight = sample(s, 48.5, 64.5);
	assert.ok(facingLight[0] > awayLight[0] * 4, 'a backlight on the outward side lights the wall far brighter than the opposite side');
	assert.ok(facingLight[0] > 1 && awayLight[0] > 0, 'the far wall keeps a dim silhouette, not black');

	const thin = tile((u, o, p) => { p[o] = p[o + 1] = p[o + 2] = 255; p[o + 3] = u >= 0.5 && u < 0.547 ? 255 : 0; });
	receiver.pix = thin;
	s.lighting.rimWidth = 24;
	s.lights = [light({ x: 0.3, z: 2, i: 3 })];
	const center = sample(s, 67.5, 64.5);
	assert.ok(frame.planes[0].edge > 0.9, 'the middle of a 6px stripe is within the wide band of both walls');
	assert.ok(center[0] > 0.5, 'a stripe narrower than the band still catches the rim');
});

test('emission is never shadowed and sprites are covered by planes in front', () => {
	const front = plane(stripe(230, 230, 230));
	const back = plane(solid(200, 120, 60), { emissive: '#406080', emissiveStrength: 0.5 });
	const s = scene([front, back], {}, [light()]);
	close(sample(s, 30.5, 64.5), [linear(0x40) * 0.5, linear(0x60) * 0.5, linear(0x80) * 0.5], 1e-9, 'shadowed receiver keeps its emissive term');
	back.material.emissiveStrength = 0;
	s.lights = [light({ y: 0.2, z: 1, radius: 0.6 })];
	assert.deepEqual(sample(s, 64.5, 26.5), [0, 0, 0], 'opaque front stripe hides the bulb behind it');
	s.lights[0].x = 0.25;
	assert.ok(sample(s, 32.5, 26.5)[0] > 1, 'bulb shows through the hole');
	front.visible = false;
	const total = sample(s, 32.5, 26.5);
	front.visible = true;
	front.pix = stripe(230, 230, 230, 0);
	close(sample(s, 32.5, 26.5), total, 1e-12, 'transparent receivers reveal the deeper result unchanged');
});

test('background and deep carrier act as sources with coverage-masked emission', () => {
	const back = plane(stripe(200, 120, 60));
	const s = scene([back], { background: true });
	close(sample(s, 24, 64), SURFACE_BACKGROUND_RGB.map((v) => v * SURFACE_EMITTER_PEAK * radialProfile(Math.hypot(40, 0) / SIZE / SURFACE_BACKGROUND_RADIUS)), 1e-6, 'background glow through holes');
	assert.deepEqual(sample(s, 64.5, 64.5), [0, 0, 0], 'a one-sided sheet in front of the background source stays dark');
	back.material.transmission = 0.5;
	assert.ok(sample(s, 64.5, 64.5)[0] > 0, 'background backlights a thin sheet');
	back.material.transmission = 0;
	s.lighting.background = false;
	s.lighting.deep = true;
	close(sample(s, 64.5, 64.5), SURFACE_CARRIER_RGB.map((v) => v * SURFACE_EMITTER_PEAK * radialProfile(Math.hypot(0.5, 0.5) / SIZE / SURFACE_CARRIER_RADIUS)), 1e-6, 'carrier emission at its anchor');
	s.bg = '#ffffff';
	assert.ok(sample(s, 8.5, 64.5)[0] > 0, 'the carrier lights the background through its holes');
	back.opacity = 0.5;
	buildSurfaceFrame(s, SIZE, SIZE, scratch, 0, frame);
	assert.equal(frame.carrierCov, 0.5, 'carrier strength follows anchor coverage');
});

test('two lights add linearly and the image encoder applies the SDR shoulder once', () => {
	const back = plane(solid(200, 120, 60), { roughness: 0.3 });
	const a = light({ x: 0.2 }), b = light({ x: 0.8, color: [0.2, 0.4, 1], i: 2 });
	const s = scene([back], {}, [a]);
	const ra = sample(s, 70.5, 40.5);
	s.lights = [b];
	const rb = sample(s, 70.5, 40.5);
	s.lights = [a, b];
	close(sample(s, 70.5, 40.5), [ra[0] + rb[0], ra[1] + rb[1], ra[2] + rb[2]], 1e-12, 'superposition');
	buildSurfaceFrame(s, SIZE, SIZE, scratch, gatherLights(s, scratch), frame);
	const bytes = new Uint8ClampedArray(4 * 4);
	shadeSurfaceImage(frame, 2, 2, 64, bytes);
	const px = shadeSurfaceSample(frame, 96, 32, [0, 0, 0], null, 64);
	const k = 1 / Math.sqrt(1 + Math.max(...px) ** 2);
	assert.deepEqual(Array.from(bytes.slice(4, 8)), [...px.map((v) => Math.round(linearToSrgb(v * k) * 255)), 255]);
});

test('CPU renderer Surface path draws a reduced-resolution image and never builds emission', () => {
	const ops = [], created = [];
	const ctx2d = () => new Proxy({ ops }, {
		get: (t, k) => k in t ? t[k] : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : () => ({ addColorStop() {} }),
		set: (t, k, v) => { if (k === 'globalCompositeOperation') ops.push(v); t[k] = v; return true; },
	});
	global.window = { devicePixelRatio: 1 };
	global.ImageData = class { constructor(a, b, c) { if (typeof a === 'number') { this.width = a; this.height = b; this.data = new Uint8ClampedArray(a * b * 4); } else Object.assign(this, { data: a, width: b, height: c }); } };
	global.document = { createElement: () => { const c = { width: 0, height: 0, getContext: () => ctx2d() }; created.push(c); return c; } };
	const canvas = { width: 0, height: 0, clientWidth: 40, clientHeight: 24, getContext: () => ctx2d() };
	const r = createRenderer(canvas);
	const s = scene([plane(stripe(230, 230, 230)), plane(solid(200, 120, 60))], { background: true, deep: true, quality: 'low' }, [light({ z: 1 })]);
	s.fade = 0.3; s.shadow = 0.4; s.lightShadow = 'projected';
	r.render(s);
	const image = created.at(-1);
	assert.deepEqual([image.width, image.height], [Math.ceil(40 / SURFACE_CPU_STEP.low), Math.ceil(24 / SURFACE_CPU_STEP.low)]);
	assert.ok(!ops.includes('destination-out') && !ops.includes('lighter'), 'no emission punch or additive accumulation');
	assert.equal(created.length, 2 * 2 + 1, 'two tile canvases per layer plus the Surface image');
	assert.equal(r.surfaceStatus(s.lighting), 'CPU reference · 1/8 resolution · hard shadows · bounce off');
	s.lighting.mode = 'emission';
	r.render(s);
	assert.ok(ops.includes('destination-out'), 'Emission keeps its own accumulator');
});

test('CPU Surface renderer gathers dynamic lights before shading', () => {
	const images = [], ops = [];
	const ctx2d = () => new Proxy({ ops }, {
		get: (t, k) => k in t ? t[k] : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : k === 'putImageData' ? (img) => images.push(img.data) : () => ({ addColorStop() {} }),
		set: (t, k, v) => { if (k === 'globalCompositeOperation') ops.push(v); t[k] = v; return true; },
	});
	global.window = { devicePixelRatio: 1 };
	global.ImageData = class { constructor(a, b, c) { if (typeof a === 'number') { this.width = a; this.height = b; this.data = new Uint8ClampedArray(a * b * 4); } else Object.assign(this, { data: a, width: b, height: c }); } };
	global.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d() }) };
	const canvas = { width: 0, height: 0, clientWidth: 40, clientHeight: 24, getContext: () => ctx2d() };
	const r = createRenderer(canvas);
	const peak = (bytes) => {
		let p = 0;
		for (let i = 0; i < bytes.length; i += 4) p = Math.max(p, bytes[i], bytes[i + 1], bytes[i + 2]);
		return p;
	};
	r.render(scene([plane(solid(200, 120, 60))], {}, [light({ i: 2 })]));
	assert.ok(peak(images.at(-1)) > 0, 'a gathered dynamic light shades the Surface image');
	images.length = 0;
	r.render(scene([plane(solid(200, 120, 60))], {}, []));
	assert.equal(peak(images.at(-1)), 0, 'the same Surface image stays black without lights');
});

test('finite-source sampling diffuses shadows: penumbra widens with softness, hard stays exact at 0', () => {
	// Opaque right half: the probe sits behind the hole, the caster blocks the direct ray.
	const rightHalf = (r, g, b, a = 255) => tile((u, o, p) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = u >= 81 / SIZE ? a : 0; });
	const back = plane(solid(200, 120, 60));
	const front = plane(rightHalf(230, 230, 230));
	const s = scene([front, back], { softness: 0, quality: 'high' }, [light({ x: 100 / SIZE, radius: 0.8 })]);
	const hard = sample(s, 44.5, 64.5);
	assert.equal(hard[0], 0, 'the direct ray is fully blocked at the penumbra point');
	s.lighting.softness = 0.01;
	const mid = sample(s, 44.5, 64.5);
	s.lighting.softness = 0.04;
	const soft = sample(s, 44.5, 64.5);
	assert.equal(mid[0], hard[0], 'subtle softness stays hard before the source disk crosses the edge');
	assert.ok(soft[0] > mid[0], 'penumbra widens monotonically with softness');
	s.lighting.softness = 0.02;
	assert.ok(sample(s, 44.5, 64.5)[0] > hard[0], 'default softness diffuses the edge for a larger source');
	s.lighting.softness = 0.04;
	// Same frame settings reproduce the same sample: no temporal flicker while paused.
	const again = sample(s, 44.5, 64.5);
	close(again, soft, 1e-12, 'sampling is deterministic');
	// More source samples resolve more of the disk: quality lifts the penumbra at fixed softness.
	s.lighting.quality = 'low';
	const sparse = sample(s, 44.5, 64.5);
	s.lighting.quality = 'medium';
	const dense = sample(s, 44.5, 64.5);
	assert.ok(dense[0] > sparse[0] && soft[0] > dense[0], 'sample count follows quality');
	// The open side stays brighter than the diffused penumbra: diffusion never adds energy.
	const open = sample(s, 20.5, 64.5);
	assert.ok(soft[0] < open[0], 'diffused penumbra stays below the unshadowed value');
	// A caster band wider than the source reach keeps every sampled ray blocked.
	const band = (r, g, b, a = 255) => tile((u, o, p) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = u >= 0.33 && u < 0.75 ? a : 0; });
	front.pix = band(230, 230, 230);
	const covered = sample(s, 40.5, 64.5);
	assert.ok(Math.max(...covered) < 1e-9, 'a caster wider than the source reach keeps the shadow at zero');
	// Softness 0 collapses every quality to the hard point model.
	s.lighting.softness = 0; s.lighting.quality = 'low';
	const hardLow = sample(s, 44.5, 64.5);
	s.lighting.quality = 'high';
	assert.deepEqual(hardLow, sample(s, 44.5, 64.5), 'softness 0 collapses sampling to the centre');
});
