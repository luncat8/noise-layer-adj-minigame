// owns: shared-core unit checks — noise synthesis and world model
// edit for: determinism, seam, hole edge, sim and solve regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const noise = require('../noise.js');
globalThis.rng = noise.rng;
globalThis.clamp01 = noise.clamp01;
globalThis.generate = noise.generate;
globalThis.SPAN = noise.SPAN;
const world = require('../world.js');

function gen(overrides = {}) {
	return { seed: 1234, mode: 'duo', slope: 1.6, smooth: 0.12, dist: 'uniform', contrast: 1, a: '#bdeff2', b: '#15607f', holes: 'none', amount: 0, hslope: 0.8, hsize: 0.6, edge: 0, rim: 0.4, ...overrides };
}

test('generate is deterministic per seed and yields full RGBA bytes', () => {
	const a = noise.generate(gen());
	assert.equal(a.length, noise.TILE * noise.TILE * 4);
	assert.deepEqual(a, noise.generate(gen()));
	for (let i = 3; i < a.length; i += 4) assert.equal(a[i], 255);
	let differs = false;
	const other = noise.generate(gen({ seed: 5678 }));
	for (let i = 0; i < a.length && !differs; i += 4) differs = a[i] !== other[i];
	assert.ok(differs);
});

test('spectral tiles are seamless: the wrap step is an ordinary neighbour step', () => {
	const px = noise.generate(gen({ slope: 2, smooth: 0 }));
	const n = noise.TILE;
	let seam = 0, inner = 0;
	for (let y = 0; y < n; y++) {
		for (let x = 0; x < n; x++) {
			const i = (y * n + x) * 4;
			inner += Math.abs(px[i] - px[(y * n + ((x + 1) % n)) * 4]);
			seam += Math.abs(px[(y * n + n - 1) * 4] - px[y * n * 4]);
		}
	}
	assert.ok(seam < inner * 1.2);
});

test('rgb mode fills independent channels, duo mode blends the palette', () => {
	const rgb = noise.generate(gen({ mode: 'rgb' }));
	assert.ok(rgb.some((v, i) => i % 4 === 0 && v !== rgb[i + 1]));
	const duo = noise.generate(gen());
	for (let i = 0; i < duo.length; i += 4) {
		// Duo pixels are one blend value v across all three channels: a=#bdeff2, b=#15607f.
		const v = (189 - duo[i]) / 168;
		assert.ok(Math.abs(duo[i + 1] - (239 - 143 * v)) < 1.01);
		assert.ok(Math.abs(duo[i + 2] - (242 - 115 * v)) < 1.01);
	}
});

test('hole borders are antialiased, not binary', () => {
	const px = noise.generate(gen({ holes: 'blobs', amount: 0.25, hslope: 1 }));
	let transparent = 0, partial = 0, opaque = 0;
	for (let i = 3; i < px.length; i += 4) {
		const a = px[i];
		if (a === 0) transparent++;
		else if (a === 255) opaque++;
		else partial++;
	}
	assert.ok(transparent > 100000 && opaque > 100000 && partial > 5000);
});

test('squares holes yield crisp zero-alpha 1px pixel rain and antialiased rounded windows', () => {
	const rain = noise.generate(gen({ mode: 'rgb', slope: 0, holes: 'squares', amount: 0.5, hsize: 0, rim: 0 }));
	let zero = 0, mid = 0, full = 0;
	for (let i = 3; i < rain.length; i += 4) {
		const a = rain[i];
		if (a === 0) zero++;
		else if (a === 255) full++;
		else mid++;
	}
	assert.equal(mid, 0);
	assert.ok(zero > 400000 && full > 400000);

	const win = noise.generate(gen({ mode: 'grey', slope: 0, holes: 'squares', amount: 0.5, hsize: 4 / 6 }));
	let wZero = 0, wMid = 0, wFull = 0;
	for (let i = 3; i < win.length; i += 4) {
		const a = win[i];
		if (a === 0) wZero++;
		else if (a === 255) wFull++;
		else wMid++;
	}
	assert.ok(wZero > 300000 && wFull > 300000 && wMid > 500);
});

test('newScene builds four generated layers with a carried palette', () => {
	const w = world.newScene();
	assert.equal(w.layers.length, 4);
	assert.ok(w.layers.every(l => l.pix && l.pix.length === noise.TILE * noise.TILE * 4 && l.dirty));
	assert.equal(w.rate, 1);
	assert.equal(w.tol, 8);
	const w2 = world.newScene(w);
	assert.equal(w2.tol, 8);
	assert.notEqual(w2.pal, w.pal);
});

test('step advances offsets along the heading and coherence locks onto the secret', () => {
	const w = world.newScene();
	const l = w.layers[0];
	l.angle = 0;
	l.secret = 0;
	l.speed = 40;
	world.step(w, 0.5);
	assert.ok(l.ox > 0 && l.oy === 0);
	world.step(w, 0.5);
	world.step(w, 0.5);
	assert.ok(l.coh > 0.9);
	assert.ok(w.lock > 0.2);
});

test('solve sweeps every layer to its secret heading and finishes', () => {
	const w = world.newScene();
	world.solve(w);
	for (let i = 0; i < 40 && w.solve; i++) world.step(w, 0.1);
	assert.equal(w.solve, null);
	assert.ok(w.layers.every(l => {
		const d = Math.abs(Math.atan2(Math.sin(l.secret - l.angle), Math.cos(l.secret - l.angle)));
		return d < 0.05;
	}));
});
