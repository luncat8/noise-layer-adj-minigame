// owns: real-browser Surface benchmark matrix and evidence harness regressions
// edit for: physical dimensions, config coverage and timing setup
const test = require('node:test');
const assert = require('node:assert/strict');
const { surfaceSmoke, smokeWorld, smokeSize, smokeBenchmark, smokeBrowser, smokeDifferencePixels } = require('../surface-smoke.js');

test('benchmark creates deterministic two- and four-layer scenes without changing global randomness', () => {
	const random = Math.random;
	global.newScene = () => ({ layers: Array.from({ length: 4 }, () => ({ seed: Math.random() })) });
	global.defaultLighting = () => ({});
	const a = smokeWorld(2), b = smokeWorld(4);
	assert.equal(a.layers.length, 2);
	assert.equal(b.layers.length, 4);
	assert.deepEqual(a.layers, b.layers.slice(0, 2));
	assert.equal(Math.random, random);
});

test('fractional DPR targets exact backing dimensions', () => {
	for (const ratio of [1, 1.25, 1.5, 2, 3]) {
		global.window = { devicePixelRatio: ratio };
		const canvas = { style: {} };
		smokeSize(canvas, 800, 400);
		const effective = Math.min(ratio, 2);
		assert.equal(Math.round(canvas.clientWidth * effective), 800);
		assert.equal(Math.round(canvas.clientHeight * effective), 400);
	}
});

test('full benchmark covers the requested matrix and resizes the sampling sweep', async () => {
	global.window = { devicePixelRatio: 1.5 };
	global.devicePixelRatio = 1.5;
	global.newScene = () => ({ layers: Array.from({ length: 4 }, () => ({ ox: 0 })) });
	global.defaultLighting = () => ({});
	global.step = (world) => { for (const layer of world.layers) layer.ox++; };
	const makeCanvas = () => ({ style: {}, width: 1, height: 1, remove() {}, toDataURL: () => 'image', getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }), createImageData: () => ({ data: new Uint8ClampedArray(4) }), putImageData() {} }) });
	global.document = { body: { append() {} }, createElement: makeCanvas };
	const renders = [];
	const fakeRender = (canvas, kind) => (world) => {
		canvas.width = Math.round(canvas.clientWidth * 1.5); canvas.height = Math.round(canvas.clientHeight * 1.5);
		renders.push({ kind, w: canvas.width, h: canvas.height, layers: world.layers.length, lights: world.lights.length });
	};
	global.createWgpuRenderer = async (canvas) => {
		surfaceSmoke.device = { queue: { onSubmittedWorkDone: async () => {} } };
		return { render: fakeRender(canvas, 'gpu'), dispose() {}, surfaceStatus: () => 'bounce available', snapshot: async () => makeCanvas() };
	};
	global.createRenderer = (canvas) => ({ render: fakeRender(canvas, 'cpu'), dispose() {} });
	const lines = [], frames = [];
	const result = await smokeBenchmark((line) => lines.push(line), () => {}, false, (item) => frames.push(item));
	const base = lines.filter((line) => line.startsWith('bench ') && line.includes('sweep=0'));
	const sweep = lines.filter((line) => line.startsWith('bench ') && line.includes('sweep=1'));
	assert.equal(base.length, 32);
	assert.equal(sweep.length, 10);
	const keys = new Set(base.map((line) => line.match(/w=\d+ h=\d+ layers=\d+ lights=\d+ moving=\d+ bounce=\d+/)[0]));
	for (const [w, h] of [[800, 400], [1920, 1080]]) for (const layers of [2, 4]) for (const lights of [1, 6]) for (const moving of [0, 1]) for (const bounce of [0, 1])
		assert.ok(keys.has(`w=${w} h=${h} layers=${layers} lights=${lights} moving=${moving} bounce=${bounce}`));
	assert.ok(sweep.every((line) => line.includes('w=800 h=400 layers=4 lights=1 moving=0')));
	assert.deepEqual(renders.at(-1), { kind: 'cpu', w: 800, h: 400, layers: 4, lights: 1 });
	assert.equal(frames.length, 3);
	assert.ok(lines.some((line) => line.startsWith('bounce_diff name=bench-800x400-2x1 ')));
	assert.ok(base.every((line) => !line.includes('adapter=')));
	assert.equal(result.total, 1);
});


test('browser names and amplified difference metrics stay concise and accurate', () => {
	assert.equal(smokeBrowser('Mozilla/5.0 Chrome/151.0.42.1 Safari/537.36'), 'Chrome/151');
	assert.equal(smokeBrowser('Chrome/151.0 Edg/151.0'), 'Edge/151');
	assert.equal(smokeBrowser('unknown'), 'unknown');
	const before = Uint8ClampedArray.from([10, 20, 30, 255, 0, 0, 0, 255]);
	const after = Uint8ClampedArray.from([11, 26, 29, 255, 0, 0, 0, 255]);
	const diff = new Uint8ClampedArray(8);
	assert.deepEqual(smokeDifferencePixels(before, after, diff), { mean: 8 / 6, max: 6, changed: 1, over5: 1, pixels: 2 });
	assert.deepEqual(Array.from(diff), [8, 48, 8, 255, 0, 0, 0, 255]);
});
