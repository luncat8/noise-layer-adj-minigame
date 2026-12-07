// owns: rim edge-mask measurement on the CPU reference (width sweep, contour direction, frame cost)
// edit for: probe fixtures, measured metrics, width/angle sweeps
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
for (const file of ['noise.js', 'world.js', 'lighting.js', 'surface-lighting.js', 'surface-bounce.js', 'presets.js']) {
	Object.assign(globalThis, require(path.join(root, file)));
}

const SIZE = 200;
const RING = 8;

// A circular hole in an opaque sheet is the only fixture with a known contour normal everywhere.
function holeSheet() {
	const pix = new Uint8ClampedArray(TILE * TILE * 4);
	for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
		const d = Math.hypot(x - TILE / 2, y - TILE / 2);
		const a = Math.max(0, Math.min(1, (d - 60) / RING));
		const o = (y * TILE + x) * 4;
		pix[o] = pix[o + 1] = pix[o + 2] = 255;
		pix[o + 3] = (a * 255) | 0;
	}
	return pix;
}

function frameFor(width, lights) {
	const layer = {
		pix: holeSheet(), visible: true, opacity: 1, scale: SIZE / SPAN, ox: 0, oy: 0, lightAnchor: [0.5, 0.5],
		material: { ...defaultMaterial(), transmission: 0, rim: 1 },
	};
	const scene = { layers: [layer], bg: '#000000', lights, lighting: { ...defaultLighting(), mode: 'surface', ambient: 0, depthScale: 0.6, softness: 0, rimWidth: width }, textures: [] };
	const frame = createSurfaceFrame();
	const scratch = new Array(MAX_LIGHTS + 1);
	buildSurfaceFrame(scene, SIZE, SIZE, scratch, gatherLights(scene, scratch), frame);
	return frame;
}

const px = [0, 0, 0];
const radiance = (frame, x, y) => { shadeSurfaceSample(frame, x, y, px, null); return px[0]; };
// Every shaded receiver writes its edge mask, so the sample's mask is the strongest of them.
const mask = (frame, x, y) => {
	shadeSurfaceSample(frame, x, y, px, null);
	let e = 0;
	for (let k = 0; k < frame.planeCount; k++) if (frame.planes[k].edge > e) e = frame.planes[k].edge;
	return e;
};

// Wall normals must point into the hole, so the mask has to switch off across it and stay on the
// material side only.
function contourStats(width) {
	const frame = frameFor(width, []);
	const holePx = 60 / TILE * SIZE;
	let on = 0, off = 0, band = 0, sum = 0;
	for (let a = 0; a < 360; a += 2) {
		const rad = a * Math.PI / 180, cs = Math.cos(rad), sn = Math.sin(rad);
		// Radii walk inward from the hole wall through the material, so the band always contains
		// the border whatever its width.
		for (let r = 4; r < holePx - 6; r += 1) if (mask(frame, 100 + cs * r, 100 + sn * r) > 0) on++;
		for (let r = -4; r < 24; r += 1) {
			const e = mask(frame, 100 + cs * (holePx + r), 100 + sn * (holePx + r));
			band++;
			if (e > 0) { sum += e; off++; }
		}
	}
	return `mean=${(sum / band).toFixed(3)} litInteriorFrac=${(on / band).toFixed(2)} litBandFrac=${(off / band).toFixed(2)}`;
}

// 180 degrees means the lobe sees a wall facing the source; 0 means it sees the far side.
function angleRows(width) {
	const rows = [];
	for (const deg of [0, 90, 180, 270]) {
		const a = deg * Math.PI / 180;
		const frame = frameFor(width, [{ x: 0.5 + Math.cos(a) * 0.9, y: 0.5 + Math.sin(a) * 0.9, z: 2, i: 8, color: [1, 1, 1], radius: 0.02 }]);
		const holePx = 60 / TILE * SIZE;
		const dist = holePx + (width > 8 ? 0.5 : width / 2);
		// The wall under the light has its outward normal turned away from it; the wall across the
		// hole faces the source through the opening.
		const under = radiance(frame, 100 + Math.cos(a) * dist, 100 + Math.sin(a) * dist);
		const across = radiance(frame, 100 - Math.cos(a) * dist, 100 - Math.sin(a) * dist);
		rows.push({ deg, under, across });
	}
	return rows;
}

function frameCost(width) {
	const frame = frameFor(width, [{ x: 0.35, y: 0.5, z: 2, i: 5, color: [1, 1, 1], radius: 0.02 }]);
	const bytes = new Uint8ClampedArray(200 * 140 * 4);
	shadeSurfaceImage(frame, 200, 140, 2, bytes, null);
	const t0 = process.hrtime.bigint();
	for (let i = 0; i < 3; i++) shadeSurfaceImage(frame, 200, 140, 2, bytes, null);
	return Number(process.hrtime.bigint() - t0) / 3e6;
}

const out = process.argv[2];
const lines = [];
for (const width of [1, 2, 4, 8, 16]) {
	lines.push(`fixture=hole width=${width} ${contourStats(width)}`);
	lines.push(`fixture=hole width=${width} cpu_frame_ms=${frameCost(width).toFixed(2)}`);
	for (const row of angleRows(width)) lines.push(`fixture=hole width=${width} light_deg=${row.deg} under=${row.under.toFixed(3)} across=${row.across.toFixed(3)}`);
}
for (const id of ['rim-amber-glass', 'rim-cursor-veil']) {
	const recipe = BUILTIN_PRESETS.find((p) => p.id === id);
	const presetWorld = buildPresetWorld(recipe);
	for (const layer of presetWorld.layers) regen(layer);
	if (recipe.cursor && recipe.cursor.on) {
		cursorLight.on = true;
		cursorLight.x = 0.62; cursorLight.y = 0.58; cursorLight.z = 0;
		cursorLight.i = recipe.cursor.i ?? 1;
		cursorLight.radius = recipe.cursor.radius ?? cursorLight.radius;
	}
	for (const width of [0, 1, 4, 8]) {
		presetWorld.lighting = { ...presetWorld.lighting, rimWidth: width };
		const t0 = process.hrtime.bigint();
		const frame = createSurfaceFrame();
		const scratch = new Array(MAX_LIGHTS + 1);
		const lights = gatherLights(presetWorld, scratch);
		buildSurfaceFrame(presetWorld, 200, 140, scratch, lights, frame);
		let peak = 0, band = 0, sum = 0;
		for (let y = 0; y < 140; y++) for (let x = 0; x < 200; x++) {
			const e = mask(frame, x + 0.5, y + 0.5);
			if (px[0] > peak) peak = px[0];
			if (e > 0) { band++; sum += e; }
		}
		const ms = Number(process.hrtime.bigint() - t0) / 1e6;
		lines.push(`fixture=${id} width=${width} bandFrac=${(band / 28000).toFixed(3)} meanEdge=${(sum / 28000).toFixed(3)} peak=${peak.toFixed(3)} cpu_frame_ms=${ms.toFixed(2)}`);
	}
}
const text = lines.join('\n') + '\n';
if (out) fs.writeFileSync(out, text);
process.stdout.write(text);
