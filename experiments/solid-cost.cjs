// owns: node CPU cost of solid bevel shading against the thin-sheet rim probe
// edit for: solid cost fixtures, sample step, repetition count
// Run: node experiments/solid-cost.cjs — prints key=value lines; ratio = solid ms / rim-probe ms.
const path = require('node:path');
const root = path.join(__dirname, '..');
const req = (f) => require(path.join(root, f));
Object.assign(globalThis, req('noise.js'), req('world.js'), req('lighting.js'), req('surface-lighting.js'), req('surface-bounce.js'), req('surface-geometry.js'));

const SIZE = 400;
const STEP = 4;
const REPEAT = 5;
const frame = createSurfaceFrame();
const scratch = new Array(MAX_LIGHTS + 1);
const out = [0, 0, 0];

function disk(radiusCss) {
	const pix = new Uint8ClampedArray(TILE * TILE * 4);
	const c = TILE / 2, r = radiusCss / SIZE * TILE;
	for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
		const o = (y * TILE + x) * 4;
		const inside = Math.hypot(x + 0.5 - c, y + 0.5 - c) < r;
		pix[o] = 200; pix[o + 1] = 120; pix[o + 2] = 60; pix[o + 3] = inside ? 255 : 0;
	}
	return pix;
}

function scene(material, rimWidth) {
	const layer = { pix: disk(120), visible: true, opacity: 1, scale: SIZE / SPAN, ox: 0, oy: 0, lightAnchor: [0.5, 0.5], material: { ...defaultMaterial(), ...material } };
	const back = { pix: disk(170), visible: true, opacity: 1, scale: SIZE / SPAN, ox: 0, oy: 0, lightAnchor: [0.5, 0.5], material: defaultMaterial() };
	const lights = [{ x: 0.3, y: 0.35, z: 0, i: 2, color: [1, 1, 1], radius: 0.03 }];
	return { layers: [layer, back], bg: '#000', lights, lighting: { ...defaultLighting(), mode: 'surface', ambient: 0.05, rimWidth } };
}

function timeFrame(world) {
	const cells = Math.ceil(SIZE / STEP);
	const run = () => {
		buildSurfaceFrame(world, SIZE, SIZE, scratch, gatherLights(world, scratch), frame);
		for (let cy = 0; cy < cells; cy++) for (let cx = 0; cx < cells; cx++) shadeSurfaceSample(frame, (cx + 0.5) * STEP, (cy + 0.5) * STEP, out, null);
	};
	run();
	const t0 = process.hrtime.bigint();
	for (let r = 0; r < REPEAT; r++) run();
	return Number(process.hrtime.bigint() - t0) / 1e6 / REPEAT;
}

const cases = [
	['thin_rim_probe', { rim: 1 }, 8],
	['solid_flat', { thickness: 0.5, edge: 'flat', edgeWidth: 8 }, 8],
	['solid_chamfer', { thickness: 0.5, edge: 'chamfer', edgeWidth: 8 }, 8],
	['solid_rounded', { thickness: 0.5, edge: 'rounded', edgeWidth: 8 }, 8],
];
const times = {};
for (const [name, material, rimWidth] of cases) {
	times[name] = timeFrame(scene(material, rimWidth));
	console.log(`case=${name} size=${SIZE} step=${STEP} samples=${Math.ceil(SIZE / STEP) ** 2} ms=${times[name].toFixed(2)}`);
}
for (const name of ['solid_flat', 'solid_chamfer', 'solid_rounded']) {
	console.log(`ratio_${name}=${(times[name] / times.thin_rim_probe).toFixed(2)}`);
}
