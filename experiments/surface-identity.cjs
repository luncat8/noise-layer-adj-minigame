// owns: thin-sheet CPU identity pin for Surface reference output
// edit for: fixture set only; a changed total hash means thin-sheet pixels changed
// Run: node experiments/surface-identity.cjs [repoRoot]. Expected total at d5b932f: 14a2539f217d75170193a79472b23b7ea638b89791ecf16ee16cbc78eec99ddf
const root = process.argv[2] || require('node:path').join(__dirname, '..');
const path = require('path');
const crypto = require('crypto');
const req = (f) => require(path.join(root, f));
const noise = req('noise.js');
Object.assign(globalThis, noise);
globalThis.rng = noise.rng; globalThis.clamp01 = noise.clamp01; globalThis.generate = noise.generate;
Object.assign(globalThis, req('world.js'), req('lighting.js'), req('surface-lighting.js'), req('surface-bounce.js'));
Object.assign(globalThis, req('surface-geometry.js'));
const W = 96, H = 64;
const gen = (o) => ({ seed: 1234, mode: 'duo', slope: 1.6, smooth: 0.12, dist: 'uniform', contrast: 1, a: '#bdeff2', b: '#15607f', holes: 'none', amount: 0, hslope: 0.8, hsize: 0.6, edge: 0, rim: 0.4, ...o });
const stripe = () => { const p = new Uint8ClampedArray(TILE * TILE * 4); for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) { const o = (y * TILE + x) * 4; p[o] = 230; p[o + 1] = 230; p[o + 2] = 230; p[o + 3] = x / TILE >= 0.375 && x / TILE < 0.625 ? 255 : 0; } return p; };
const solid = (r, g, b) => { const p = new Uint8ClampedArray(TILE * TILE * 4); for (let i = 0; i < p.length; i += 4) { p[i] = r; p[i + 1] = g; p[i + 2] = b; p[i + 3] = 255; } return p; };
const layer = (pix, material, extra = {}) => ({ pix, visible: true, opacity: 1, scale: W / SPAN, ox: 0, oy: 0, lightAnchor: [0.5, 0.5], material: { ...defaultMaterial(), ...material }, ...extra });
const fixtures = [
	{ name: 'rim-blobs', layers: () => [layer(generate(gen({ seed: 7, holes: 'blobs', amount: 0.5, hsize: 0.6, edge: 6 })), { transmission: 0.5, rim: 1 }), layer(generate(gen({ seed: 9, holes: 'cells', amount: 0.6, edge: 2 })), { roughness: 0.3, metallic: 0.2 })], lights: [{ x: 0.2, y: 0.3, z: 0, i: 1.2, color: [1, 0.9, 0.8], radius: 0.05 }, { x: 0.9, y: 0.8, z: 2, i: 0.8, color: [0.6, 0.7, 1], radius: 0.1 }], lighting: { softness: 0.5, indirect: 0.5, ambient: 0.05 } },
	{ name: 'stripe-backlit', layers: () => [layer(stripe(), { transmission: 0.7, rim: 0.8, emissive: '#ff8844', emissiveStrength: 0.5 }), layer(solid(60, 120, 200), { roughness: 0.6 })], lights: [{ x: 0.5, y: 0.5, z: 2.5, i: 2, color: [1, 1, 1], radius: 0.02 }], lighting: { depthScale: 1.5, rimWidth: 6, quality: 'high', softness: 1 } },
	{ name: 'background-deep', layers: () => [layer(generate(gen({ seed: 21, holes: 'veins', amount: 0.7 })), { rim: 0.6, transmission: 0.3 }), layer(generate(gen({ seed: 22, holes: 'dots', amount: 0.5 })), { rim: 1 }, { scale: 0.7 }), layer(solid(200, 120, 60), {})], lights: [{ x: 0.3, y: 0.6, z: 1, i: 1, color: [1, 1, 1], radius: 0.04 }], lighting: { background: true, deep: true, indirect: 1, softness: 0.25, quality: 'low', ambient: 0.1 } },
];
const h = crypto.createHash('sha256');
const frame = createSurfaceFrame();
const bounce = createSurfaceBounce();
const out = [0, 0, 0];
for (const f of fixtures) {
	const world = { layers: f.layers(), bg: '#101018', lights: f.lights, lighting: { ...defaultLighting(), mode: 'surface', ...f.lighting } };
	const scratch = new Array(MAX_LIGHTS + 1);
	buildSurfaceFrame(world, W, H, scratch, gatherLights(world, scratch), frame);
	resizeSurfaceBounce(bounce, W, H);
	buildSurfaceBounce(frame, bounce);
	const acc = new Float64Array(W * H * 3);
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
		shadeSurfaceSample(frame, x + 0.5, y + 0.5, out, f.lighting.indirect > 0 ? bounce : null);
		const o = (y * W + x) * 3;
		acc[o] = out[0]; acc[o + 1] = out[1]; acc[o + 2] = out[2];
	}
	const bytes = Buffer.from(acc.buffer);
	h.update(bytes);
	console.log(`fixture=${f.name} samples=${W * H} sha256=${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`);
}
console.log(`total sha256=${h.digest('hex')}`);
