// owns: Surface lighting reference math (geometry, falloff, visibility, BRDF) and material round-trips
// edit for: lighting.5 gate 1 reference and schema coverage
const test = require('node:test');
const assert = require('node:assert/strict');
const noise = require('../noise.js');
Object.assign(globalThis, noise);
const world = require('../world.js');
Object.assign(globalThis, world);
const surface = require('../surface-lighting.js');
Object.assign(globalThis, surface);
const lighting = require('../lighting.js');
Object.assign(globalThis, lighting);
const scene = require('../scene.js');
Object.assign(globalThis, scene);
const match = require('../match.js');
Object.assign(globalThis, match);

function matchState(size = 256, hidden = 'speed') {
	const s = { generated: true, size, hidden, word: 'DRIFT', seed: 12345, angle: 0, speed: 40, target: [0, 0], upperVel: [0, 0], lx: 12.5, ly: 34.25, ux: 20, uy: 8, lower: null, mask: null, upper: null };
	match.pickPuzzle(s, match.seededRandom(77));
	s.lx = 12.5; s.ly = 34.25; s.ux = 20; s.uy = 8;
	match.buildSceneTiles(s, (i) => ((i % size) > 30 && (i % size) < size - 30 ? 1 : 0));
	return s;
}

// Alpha sampler for segment visibility: solid tile or fractional coverage.
function solidCover(alpha) {
	return () => alpha;
}

test('layer geometry maps indices to world z and clamps light depth', () => {
	assert.equal(surface.layerZ(0), 0.5);
	assert.equal(surface.layerZ(3), 3.5);
	assert.equal(surface.backgroundZ(4), 4.5);
	assert.equal(surface.clampLightZ(-2, 4), 0);
	assert.equal(surface.clampLightZ(9, 4), 4);
	assert.equal(surface.clampLightZ(1.5, 4), 1.5);
	assert.equal(surface.surfaceMin(800, 600), 600);
});

test('source and receiver world conversion uses normalized min-dimension coordinates', () => {
	const out = { x: 0, y: 0, z: 0 };
	const s = surface.sourceWorld({ x: 0.5, y: 0.5, z: 2 }, 800, 600, 1.5, 4, out);
	assert.deepEqual(s, { x: (0.5 * 800) / 600, y: 0.5, z: 3 });
	const r = surface.receiverWorld(300, 200, 1, 1.5, 600, { x: 0, y: 0, z: 0 });
	assert.deepEqual(r, { x: 0.5, y: 0.3333333333333333, z: 2.25 });
	const b = surface.backgroundWorld(300, 200, 4, 1.5, 600, { x: 0, y: 0, z: 0 });
	assert.deepEqual(b, { x: 0.5, y: 0.3333333333333333, z: 6.75 });
	// Light behind a plane clamps to that plane without mutating the input record.
	const light = { x: 0.2, y: 0.3, z: 99 };
	surface.sourceWorld(light, 800, 600, 1, 4, out);
	assert.equal(light.z, 99);
	assert.equal(out.z, 4);
});

test('distance falloff is bounded and normalized to the reference distance', () => {
	// A zero radius floors to SURFACE_MIN_RADIUS, so the reference distance attenuates slightly below 1.
	assert.ok(Math.abs(surface.distanceFalloff(1, 0) - 1 / (1 + surface.SURFACE_MIN_RADIUS * surface.SURFACE_MIN_RADIUS)) < 1e-12);
	// An explicitly sized source keeps the reference distance exact.
	assert.ok(Math.abs(surface.distanceFalloff(1, 1) - 0.5) < 1e-12);
	// Larger distances decay; radius floors the minimum source size.
	assert.ok(surface.distanceFalloff(2, 0) < 0.25);
	assert.ok(Math.abs(surface.distanceFalloff(0, 0) - surface.distanceFalloff(0, 0.02)) < 1e-12, 'radius floors at SURFACE_MIN_RADIUS');
	const far = surface.distanceFalloff(10, 1);
	assert.ok(far > 0 && Number.isFinite(far));
});

test('segment t and point resolve only strictly between receiver and source', () => {
	assert.equal(surface.segmentT(1, 3, 2), 0.5);
	assert.equal(surface.segmentT(1, 3, 1), -1, 'receiver endpoint never occludes');
	assert.equal(surface.segmentT(1, 3, 3), -1, 'source endpoint never occludes');
	assert.equal(surface.segmentT(1, 3, 4), -1, 'caster behind the source is skipped');
	assert.equal(surface.segmentT(1, 3, 0), -1, 'caster below the receiver is skipped');
	assert.equal(surface.segmentT(1, 1, 2), -1, 'coplanar source is skipped');
	const p = { x: 0, y: 0, z: 0 };
	assert.equal(surface.segmentPoint(0, 0, 1, 2, 2, 3, 2, p), 0.5);
	assert.deepEqual(p, { x: 1, y: 1, z: 2 });
	assert.equal(surface.segmentPoint(0, 0, 1, 0, 0, 3, 4, p), -1);
});

test('caster UV wrapping maps a world point into a layer tile with its own origin', () => {
	const out = { u: -1, v: -1 };
	const caster = { ox: 0, oy: 0, scale: 1 };
	surface.casterUV(caster, 0.5, 0.5, 512, out);
	assert.deepEqual(out, { u: 0.5, v: 0.5 });
	// Half-period origin shifts the same world point onto the wrapped tile edge.
	caster.ox = noise.SPAN * 0.5;
	surface.casterUV(caster, 0.5, 0.5, 512, out);
	assert.equal(out.u, 0);
	// A negative origin wraps negative fractions back into [0, 1).
	caster.ox = -noise.SPAN * 0.25;
	surface.casterUV(caster, 0.5, 0.5, 512, out);
	assert.equal(out.u, 0.75);
});

test('segmentVisibility multiplies coverage and skips hidden, transparent and endpoint casters', () => {
	const receiver = { x: 0.5, y: 0.5, z: 1 };
	const source = { x: 0.5, y: 0.5, z: 3 };
	assert.equal(surface.segmentVisibility(receiver, source, [{ z: 2, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0 }], 512, solidCover(0.4)), 0.6);
	assert.equal(surface.segmentVisibility(receiver, source, [{ z: 2, visible: false, opacity: 1, scale: 1, ox: 0, oy: 0 }], 512, solidCover(1)), 1, 'hidden casters never occlude');
	assert.equal(surface.segmentVisibility(receiver, source, [{ z: 2, visible: true, opacity: 0, scale: 1, ox: 0, oy: 0 }], 512, solidCover(1)), 1, 'zero-opacity casters never occlude');
	assert.equal(surface.segmentVisibility(receiver, source, [{ z: 1, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0 }, { z: 3, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0 }], 512, solidCover(1)), 1, 'endpoints never occlude');
	assert.equal(surface.segmentVisibility(receiver, source, [{ z: 2, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0 }, { z: 2.5, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0 }], 512, solidCover(0.5)), 0.25);
	// Fully opaque middle caster blocks the source completely.
	assert.equal(surface.segmentVisibility(receiver, source, [{ z: 2, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0 }], 512, solidCover(1)), 0);
});

test('sRGB conversion and hex decoding are exact at endpoints and round-trip', () => {
	assert.equal(surface.srgbToLinear(0), 0);
	assert.ok(Math.abs(surface.srgbToLinear(1) - 1) < 1e-12);
	// sRGB is perceptually encoded: mid-grey decodes below linear 0.5 and round-trips exactly.
	assert.ok(surface.srgbToLinear(0.5) < 0.5);
	assert.ok(Math.abs(surface.linearToSrgb(surface.srgbToLinear(0.5)) - 0.5) < 1e-12);
	const lin = surface.hexToLinear('#808080', [0, 0, 0]);
	assert.ok(Math.abs(lin[0] - surface.srgbToLinear(128 / 255)) < 1e-9);
	assert.ok(lin[2] > 0);
	assert.deepEqual(surface.hexToLinear('#000000', [0.1, 0.2, 0.3]), [0, 0, 0]);
	assert.deepEqual(surface.hexToLinear('#ffffff', [0, 0, 0]), [1, 1, 1]);
});

test('Fresnel, GGX and Smith are bounded and consistent', () => {
	assert.equal(surface.fresnelSchlick(0.04, 1), 0.04);
	assert.equal(surface.fresnelSchlick(0.04, 0), 1, 'grazing incidence reflects everything');
	assert.ok(surface.fresnelSchlick(0.04, 0.5) > 0.04);
	assert.ok(surface.fresnelSchlick(0.04, 2) <= 1, 'cosTheta clamps above 1');
	assert.ok(surface.ggxDistribution(1, 0.5) > 0);
	assert.equal(surface.ggxDistribution(-1, 0.5), 0);
	assert.ok(surface.smithG1(1, 0.5) === 1);
	assert.equal(surface.smithG1(0, 0.5), 0);
	assert.ok(surface.smithG(0.8, 0.6, 0.4) > 0 && surface.smithG(0.8, 0.6, 0.4) <= 1);
	assert.ok(surface.specularBRDF(0.8, 0.8, 0.9, 0.9, 0.3, 0.04) > 0);
	assert.equal(surface.specularBRDF(-0.1, 0.8, 0.9, 0.9, 0.3, 0.04), 0);
	assert.equal(surface.specularBRDF(0.8, -0.1, 0.9, 0.9, 0.3, 0.04), 0);
});

test('surfaceRadiance returns diffuse plus specular plus emissive, zero behind the sheet', () => {
	const out = [0, 0, 0];
	// Light in front (negative lz, NdotL > 0): diffuse plus a specular highlight.
	surface.surfaceRadiance([0.5, 0.5, 0.5], 0.3, 0, [0, 0, 0], 0, 0, 0, -1, [2, 2, 2], out);
	assert.ok(out[0] > 0 && out[0] < 2, 'front response stays below incident');
	// Rough dielectric spreads most incident light as diffuse.
	surface.surfaceRadiance([0.9, 0.9, 0.9], 1, 0, [0, 0, 0], 0, 0, 0, -1, [1, 1, 1], out);
	assert.ok(out[0] > 0.9 / Math.PI * 0.9, 'high roughness spreads diffuse');
	// Light behind the one-sided sheet does not illuminate the front face.
	surface.surfaceRadiance([0.9, 0.9, 0.9], 0.5, 0, [0, 0, 0], 0, 0, 0, 1, [2, 2, 2], out);
	assert.deepEqual(out, [0, 0, 0]);
	// Transmission lets backlight through as backlight only.
	surface.surfaceRadiance([0.9, 0.9, 0.9], 0.5, 0, [0, 0, 0], 0.5, 0, 0, 1, [2, 2, 2], out);
	assert.ok(out[0] > 0 && out[0] < 2, 'backlight adds but stays below incident');
	// Metallic removes diffuse and tints the highlight with the albedo F0.
	surface.surfaceRadiance([0.5, 0.5, 0.5], 0.3, 1, [0, 0, 0], 0, 0, 0, -1, [1, 1, 1], out);
	assert.ok(out[0] > 0);
	// Emissive adds on top of any incident light.
	const emitOnly = [0, 0, 0];
	surface.surfaceRadiance([0, 0, 0], 0.5, 0, [0.2, 0.4, 0.6], 0, 0, 0, 1, [2, 2, 2], emitOnly);
	assert.deepEqual(emitOnly, [0.2, 0.4, 0.6]);
	// Zero incident light leaves emissive only.
	surface.surfaceRadiance([0.9, 0.9, 0.9], 0.5, 0, [0, 0, 0], 0, 0, 0, -1, [0, 0, 0], out);
	assert.deepEqual(out, [0, 0, 0]);
	// Roughness and metallic are clamped, not rejected.
	surface.surfaceRadiance([0.5, 0.5, 0.5], -5, 9, [0, 0, 0], -1, 0, 0, -1, [1, 1, 1], out);
	assert.ok(out[0] >= 0);
});

test('surfaceDiffuse isolates diffuse bounce energy from specular and metallic terms', () => {
	const out = surface.surfaceDiffuse([0.5, 0.25, 0.125], 0, 0, 0, 0, -1, [2, 2, 2], [0, 0, 0]);
	assert.ok(out[0] > 0 && out[0] > out[1] && out[1] > out[2]);
	assert.deepEqual(surface.surfaceDiffuse([0.5, 0.25, 0.125], 1, 0, 0, 0, -1, [2, 2, 2], [0, 0, 0]), [0, 0, 0]);
	assert.ok(surface.surfaceDiffuse([0.5, 0.25, 0.125], 0, 0.5, 0, 0, 1, [2, 2, 2], [0, 0, 0])[0] > 0, 'thin-sheet backlight remains diffuse');
});

test('specular carries the rendering-equation cosine: hemisphere response never gains energy', () => {
	const out = [0, 0, 0];
	for (const metallic of [0, 1]) for (const roughness of [0.08, 0.2, 0.5, 1]) {
		let energy = 0;
		const n = 20000;
		for (let i = 0; i < n; i++) {
			const th = (i + 0.5) / n * Math.PI / 2;
			surface.surfaceRadiance([1, 1, 1], roughness, metallic, [0, 0, 0], 0, Math.sin(th), 0, -Math.cos(th), [1, 1, 1], out);
			energy += out[0] * Math.sin(th) * (Math.PI / 2 / n) * 2 * Math.PI;
		}
		assert.ok(energy <= 1.001, `metallic ${metallic} roughness ${roughness}: ${energy}`);
	}
	surface.surfaceRadiance([1, 1, 1], 0.08, 1, [0, 0, 0], 0, Math.sin(1.565), 0, -Math.cos(1.565), [1, 1, 1], out);
	assert.ok(out[0] < 0.01, 'grazing light fades instead of spiking');
});

test('ambient, coverage and premultiply helpers stay bounded', () => {
	const out = [0, 0, 0];
	const amb = surface.ambientTerm([0.5, 0.25, 0.75], 0.2, out);
	for (let i = 0; i < 3; i++) assert.ok(Math.abs(amb[i] - [0.1, 0.05, 0.15][i]) < 1e-12);
	assert.deepEqual(surface.ambientTerm([0.5, 0.5, 0.5], 0, out), [0, 0, 0]);
	assert.equal(surface.coverageOf(0.5, 0.5), 0.25);
	assert.equal(surface.coverageOf(2, 2), 1, 'both factors clamp to 1');
	assert.equal(surface.coverageOf(0.5, -1), 0);
	assert.equal(surface.coverageOf(-1, 2), 0);
	const prem = surface.premultiplyCoverage([0.5, 0.25, 1], 0.25, out);
	for (let i = 0; i < 3; i++) assert.ok(Math.abs(prem[i] - [0.125, 0.0625, 0.25][i]) < 1e-12);
});

test('disk sampling is deterministic, bounded and maps quality to sample counts', () => {
	assert.deepEqual(surface.SURFACE_DISK_SAMPLES, { low: 1, medium: 4, high: 8 });
	assert.equal(surface.SURFACE_DISK_OFFSETS.length, 8);
	assert.deepEqual(surface.SURFACE_DISK_OFFSETS[0], [0.5, 0], 'medium starts with a balanced cardinal disk');
	for (const count of [4, 8]) {
		const offsets = surface.SURFACE_DISK_OFFSETS.slice(0, count);
		assert.equal(offsets.reduce((sum, p) => sum + p[0], 0), 0);
		assert.equal(offsets.reduce((sum, p) => sum + p[1], 0), 0);
	}
	for (const [x, y] of surface.SURFACE_DISK_OFFSETS) assert.ok(Math.hypot(x, y) <= 1, 'offsets stay on the unit disk');
});

test('Surface frame maps quality and softness into bounded sampling settings', () => {
	const frame = surface.createSurfaceFrame();
	const scn = { layers: [], bg: '#000000', lighting: { ...world.defaultLighting(), mode: 'surface' } };
	surface.buildSurfaceFrame(scn, 512, 512, [], 0, frame);
	assert.equal(frame.sampleCount, 4, 'medium quality samples four points');
	assert.equal(frame.softness, 0.02);
	assert.equal(frame.indirect, 0);
	scn.lighting.indirect = 1.5;
	scn.lighting.quality = 'high'; scn.lighting.softness = 1.5;
	surface.buildSurfaceFrame(scn, 512, 512, [], 0, frame);
	assert.equal(frame.sampleCount, 8);
	assert.equal(frame.softness, 0.04, 'softness clamps to 0.04');
	assert.equal(frame.indirect, 1, 'bounce strength clamps to 1');
	scn.lighting.softness = -0.2; scn.lighting.indirect = -0.2;
	surface.buildSurfaceFrame(scn, 512, 512, [], 0, frame);
	assert.equal(frame.softness, 0, 'softness clamps to 0');
	assert.equal(frame.indirect, 0, 'bounce strength clamps to 0');
});

test('rimProfile keeps narrow rims constant-bright, heats the first pixel, and fades to the set width', () => {
	const p = surface.rimProfile;
	assert.equal(p(0.5, 0), 0, 'zero width disables the rim');
	assert.equal(p(-1, 4), 0, 'negative distance is not a covered sample');
	assert.ok(p(0.5, 1) > 1.25, 'the first narrow-rim pixel carries the hot core');
	assert.ok(Math.abs(p(0.5, 1) - p(0.5, 24)) < 1e-12, 'the first pixel is equally hot at every width');
	assert.ok(p(0.5, 2) > p(1.5, 2) * 1.15, 'narrow band still peaks at its first pixel');
	assert.ok(Math.abs(p(1, 2) - p(2, 24) * (1 + surface.SURFACE_RIM_CORE * Math.exp(-1 / surface.SURFACE_RIM_CORE_PX)) / (1 + surface.SURFACE_RIM_CORE * Math.exp(-2 / surface.SURFACE_RIM_CORE_PX))) < 1e-12, 'plateau shape is width-independent inside 2px');
	let prev = Infinity;
	for (const d of [0.5, 1, 2, 3, 5, 8, 12, 20, 24, 25]) {
		const v = p(d, 24);
		assert.ok(v <= prev, `wide profile decreases monotonically at ${d}px`);
		prev = v;
	}
	assert.equal(p(24.5, 24), 0, 'wide profile ends at the set width plus its half-pixel tail');
	assert.ok(p(6, 24) > p(18, 24) * 3, 'mid-band pixels are far dimmer than the border pixels');
	assert.ok(p(3.5, 4) < p(0.5, 4) * 0.2, 'a 4px rim is mostly spent by its last pixel');
});

test('rimShape is an additive directional term, zero at rim or edge 0, with a strong HDR boost', () => {
	const B = surface.SURFACE_RIM_BOOST;
	assert.equal(surface.rimShape(0, 1), 0, 'rim 0 adds nothing');
	assert.equal(surface.rimShape(1, 0), 0, 'no coverage edge adds nothing');
	assert.equal(surface.rimShape(1, 1), B, 'full rim without direction reaches the boost');
	assert.equal(surface.rimShape(2, 2), B * 2, 'rim clamps at 1 and edge at its 2x core bound');
	assert.equal(surface.rimShape(-1, 0.5), 0, 'negative rim clamps to 0');
	assert.equal(surface.rimShape(1, 1, 1, 0, 1, 0), B, 'source-facing contour gets the full rim');
	assert.equal(surface.rimShape(1, 1, -1, 0, 1, 0), B * surface.SURFACE_RIM_FACING_FLOOR, 'far contour keeps only the silhouette floor');
	assert.equal(surface.rimShape(1, 1, 0, 1, 1, 0), B * surface.SURFACE_RIM_FACING_FLOOR, 'a contour normal across the light gets no lobe');
	assert.equal(surface.rimShape(1, 1, 0, 0, 1, 0), B, 'no measured normal means no directional bias');
	assert.ok(surface.rimShape(1, 1, 1, 0, 1, 0) > surface.rimShape(1, 1, -1, 0, 1, 0) * 10, 'facing spans more than a decade');
	const out = [0, 0, 0];
	const incident = [1, 1, 1];
	surface.surfaceRadiance([1, 1, 1], 0.5, 0, [0, 0, 0], 1, 0, 0, 1, incident, out, 1, 1);
	assert.ok(Math.abs(out[0] - (1 + B) / Math.PI) < 1e-12, 'rim adds to flat transmission in linear HDR radiance');
	assert.ok(out[0] > 1, 'the first strong edge can exceed the incident radiance in HDR');
	const opaqueRim = [0, 0, 0];
	surface.surfaceRadiance([1, 1, 1], 0.5, 0, [0, 0, 0], 0, 0, 0, 1, incident, opaqueRim, 1, 1);
	assert.ok(Math.abs(opaqueRim[0] - B / Math.PI) < 1e-12, 'strong rim remains independently visible with transmission disabled');
	const darkRim = [0, 0, 0];
	surface.surfaceRadiance([0, 0, 0], 0.5, 0, [0, 0, 0], 0, 0, 0, 1, incident, darkRim, 1, 1);
	assert.ok(Math.abs(darkRim[0] - surface.SURFACE_RIM_TINT * B / Math.PI) < 1e-12, 'a black sheet still catches a tinted glass edge');
	const bounceRim = [0, 0, 0];
	surface.surfaceDiffuse([1, 1, 1], 0, 0, 0, 0, 1, incident, bounceRim, 1, 1);
	assert.ok(Math.abs(bounceRim[0] - B / Math.PI) < 1e-12, 'direct-diffuse bounce includes the same strong edge term');
	const front = [0, 0, 0];
	surface.surfaceRadiance([1, 1, 1], 0.5, 0, [0, 0, 0], 1, 0, 0, -1, incident, front, 0, 0);
	surface.surfaceRadiance([1, 1, 1], 0.5, 0, [0, 0, 0], 1, 0, 0, -1, incident, out, 1, 1);
	assert.deepEqual(out, front, 'rim never touches front-side shading');
});

test('default material is dielectric, bounded and survives scene capture/prepare', () => {
	const m = world.defaultMaterial();
	assert.deepEqual(m, { roughness: 0.5, metallic: 0, emissive: '#000000', emissiveStrength: 0, transmission: 0, rim: 0, thickness: 0, edge: 'flat', edgeWidth: 8 });
	const w = world.newScene();
	w.layers[0].material = { roughness: 0.2, metallic: 0.5, emissive: '#ff8040', emissiveStrength: 1.5, transmission: 0.25, rim: 0.4, thickness: 0.45, edge: 'rounded', edgeWidth: 12 };
	const captured = scene.captureWorldScene(w);
	assert.deepEqual(captured.layers[0].material, w.layers[0].material);
	// Untouched layers serialize the defaults explicitly.
	assert.deepEqual(captured.layers[1].material, world.defaultMaterial());
	const prepared = scene.prepareWorldScene(captured);
	assert.deepEqual(prepared.layers[0].material, w.layers[0].material);
	assert.equal(prepared.layers[0].roughness, undefined);
	assert.equal(prepared.layers[0].material.roughness, 0.2);
	assert.equal(prepared.layers[1].material.metallic, 0);
	assert.equal(prepared.layers[1].material.thickness, 0);
	assert.equal(prepared.layers[1].material.edge, 'flat');
	assert.equal(prepared.layers[1].material.edgeWidth, 8);
});

test('scene layer validation bounds materials and rejects malformed values', () => {
	const w = world.newScene();
	const captured = scene.captureWorldScene(w);
	const base = JSON.parse(JSON.stringify(captured));
	const good = { roughness: 0.08, metallic: 1, emissive: '#1A2B3C', emissiveStrength: 4, transmission: 1, rim: 0.6, thickness: 0.8, edge: 'chamfer', edgeWidth: 24 };
	base.layers[0].material = good;
	const prepared = scene.prepareWorldScene(base);
	assert.deepEqual(prepared.layers[0].material, { ...good, emissive: '#1a2b3c' });
	const bads = [
		{ roughness: 0.05 },
		{ roughness: 1.5 },
		{ metallic: -0.1 },
		{ emissive: 'red' },
		{ emissive: '#12345' },
		{ emissiveStrength: 5 },
		{ transmission: 1.2 },
		{ rim: 1.2 },
		{ rim: -0.1 },
		{ roughness: 'soft' },
		{ thickness: -0.01 },
		{ thickness: 0.81 },
		{ thickness: Number.NaN },
		{ thickness: Number.POSITIVE_INFINITY },
		{ thickness: 'thick' },
		{ edgeWidth: -1 },
		{ edgeWidth: 24.5 },
		{ edgeWidth: Number.NaN },
		{ edge: 'bevel' },
		{ edge: 1 },
	];
	for (const bad of bads) {
		const data = JSON.parse(JSON.stringify(base));
		data.layers[0].material = bad;
		assert.throws(() => scene.prepareWorldScene(data), /scene|Unsupported/i);
	}
});

test('v7 scenes persist lighting settings, lights and solid materials; v3-v6 scenes stay compatible', () => {
	const w = world.newScene();
	w.lighting.mode = 'surface';
	w.lighting.ambient = 0.3;
	w.lighting.depthScale = 2;
	w.lighting.softness = 0.036;
	w.lighting.quality = 'high';
	w.lighting.indirect = 0.2;
	w.lighting.rimWidth = 7.5;
	lighting.spawnLight(w, 0.25, 0.75, 1.5, 0.6, [1, 0.5, 0.25], 0.5);
	w.layers[1].material = { roughness: 0.15, metallic: 0.3, emissive: '#0080ff', emissiveStrength: 0.8, transmission: 0.1, rim: 0.7, thickness: 0.5, edge: 'chamfer', edgeWidth: 10 };
	const captured = scene.captureWorldScene(w);
	assert.deepEqual(captured.lighting, w.lighting);
	assert.deepEqual(captured.lights, [{ x: 0.25, y: 0.75, z: 1.5, i: 0.6, color: [1, 0.5, 0.25], radius: 0.5 }]);
	assert.deepEqual(captured.layers[1].material, w.layers[1].material);
	const fullCaptured = scene.captureScene({ mode: 'playground', paused: false, world: w, match: matchState(), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } });
	assert.equal(fullCaptured.version, 7);
	const prepared = scene.prepareScene(fullCaptured);
	assert.deepEqual(prepared.world.lighting, w.lighting);
	assert.deepEqual(prepared.world.lights, captured.lights);
	assert.deepEqual(prepared.world.layers[1].material, w.layers[1].material);

	// A v3 scene without the new fields loads with emission mode and default dielectric materials.
	const legacy = JSON.parse(JSON.stringify(fullCaptured));
	legacy.version = 3;
	delete legacy.world.lights;
	delete legacy.world.layers[1].material;
	for (const key of ['mode', 'ambient', 'depthScale', 'softness', 'quality', 'indirect', 'rimWidth']) delete legacy.world.lighting[key];
	const legacyPrepared = scene.prepareScene(legacy);
	assert.equal(legacyPrepared.world.lighting.mode, 'emission');
	assert.equal(legacyPrepared.world.lighting.ambient, 0);
	assert.equal(legacyPrepared.world.lighting.rimWidth, world.DEFAULT_RIM_WIDTH);
	assert.deepEqual(legacyPrepared.world.lights, []);
	assert.deepEqual(legacyPrepared.world.layers[1].material, world.defaultMaterial());

	// A v4 scene has materials without rim or solid geometry fields.
	const v4 = JSON.parse(JSON.stringify(fullCaptured));
	v4.version = 4;
	for (const key of ['rim', 'thickness', 'edge', 'edgeWidth']) delete v4.world.layers[1].material[key];
	const v4Prepared = scene.prepareScene(v4);
	assert.equal(v4Prepared.world.layers[1].material.rim, 0);
	assert.equal(v4Prepared.world.layers[1].material.thickness, 0);
	assert.equal(v4Prepared.world.layers[1].material.edge, 'flat');
	assert.equal(v4Prepared.world.layers[1].material.edgeWidth, 8);

	// A v5 scene keeps rim and defaults missing solid geometry fields to thin flat sheets.
	const v5 = JSON.parse(JSON.stringify(fullCaptured));
	v5.version = 5;
	for (const key of ['thickness', 'edge', 'edgeWidth']) delete v5.world.layers[1].material[key];
	const v5Prepared = scene.prepareScene(v5);
	assert.equal(v5Prepared.world.layers[1].material.rim, 0.7);
	assert.equal(v5Prepared.world.layers[1].material.thickness, 0);
	assert.equal(v5Prepared.world.layers[1].material.edge, 'flat');
	assert.equal(v5Prepared.world.layers[1].material.edgeWidth, 8);

	// Reject unknown future versions atomically.
	assert.throws(() => scene.prepareScene({ ...fullCaptured, version: 8 }), /version/);

	// Selecting surface mode never rewrites material fields.
	const before = JSON.stringify(prepared.world.layers[1].material);
	prepared.world.lighting.mode = 'surface';
	assert.equal(JSON.stringify(prepared.world.layers[1].material), before);
});
