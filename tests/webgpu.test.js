// owns: presentation math and mocked WebGPU setup and lifecycle checks
// edit for: HDR/SDR mapping and GPU fallback regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWgpuRenderer, wgpuMapColor } = require('../renderer-wgpu.js');

function gpuHarness(opts = {}) {
	let lose;
	const calls = { configurations: [], destroyed: 0, textures: [], submitted: 0, copies: 0 };
	const context = {
		configure(config) { calls.configurations.push(config); if (opts.extendedFail && config.toneMapping) throw Error('unsupported'); this.config = config; },
		getConfiguration() { return this.config; },
		unconfigure() { calls.unconfigured = true; },
		getCurrentTexture() { return { createView: () => ({}) }; },
	};
	const pass = { setPipeline() {}, setBindGroup() {}, draw() {}, end() {} };
	const device = {
		lost: new Promise((resolve) => { lose = resolve; }),
		pushErrorScope() {}, popErrorScope: async () => opts.validationFail ? Error('validation') : null,
		destroy() { calls.destroyed++; },
		createShaderModule: () => ({}),
		createRenderPipelineAsync: async () => { if (opts.pipelineFail) throw Error('pipeline'); return { getBindGroupLayout: () => ({}) }; },
		createBuffer: () => ({ destroy() {} }),
		createTexture: () => { const t = { destroy() { t.destroyed = true; }, createView: () => ({}) }; calls.textures.push(t); return t; },
		createSampler: () => ({}),
		createBindGroup: () => ({}),
		createCommandEncoder: () => ({ beginRenderPass: () => pass, finish: () => ({}) }),
		queue: { writeBuffer() {}, copyExternalImageToTexture() { calls.copies++; }, submit() { calls.submitted++; } },
	};
	const media = { matches: true, addEventListener(_name, fn) { this.listener = fn; }, removeEventListener() { this.removed = true; } };
	Object.defineProperty(global, 'navigator', { configurable: true, value: { gpu: { requestAdapter: async () => opts.noAdapter ? null : { requestDevice: async () => device }, getPreferredCanvasFormat: () => 'bgra8unorm' } } });
	global.window = { matchMedia: () => media };
	global.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2 };
	global.GPUTextureUsage = { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2, COPY_DST: 4 };
	global.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({}) }) };
	global.createRenderer = (canvas) => ({
		render() { canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight; },
		renderMatch() { canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight; },
		refreshMatch() {}, wordMask() {}, dispose() { calls.cpuDisposed = true; },
	});
	return { calls, media, lose, canvas: { width: 0, height: 0, clientWidth: 10, clientHeight: 20, getContext: () => context } };
}

test('shoulder preserves ratios, bounds and SDR encoding', () => {
	assert.deepEqual(wgpuMapColor([0, 0, 0], 0, 4, true), [0, 0, 0]);
	const mapped = wgpuMapColor([8, 4, 2], 0, 4, true);
	assert.ok(mapped[0] < 4 && mapped[0] > 1);
	assert.ok(Math.abs(mapped[0] / mapped[1] - 2) < 1e-12);
	assert.ok(Math.abs(mapped[1] / mapped[2] - 2) < 1e-12);
	assert.ok(wgpuMapColor([100, 0, 0], 0, 4, false)[0] < 1);
	assert.ok(Math.abs(wgpuMapColor([0.001, 0, 0], 0, 1, false)[0] - 0.01292) < 1e-7);
	assert.ok(wgpuMapColor([0.5, 0, 0], 1, 4, true)[0] > wgpuMapColor([0.5, 0, 0], 0, 4, true)[0]);
});

test('extended setup, resize, display hint and loss disposal', async () => {
	const h = gpuHarness();
	let losses = 0;
	const r = await createWgpuRenderer(h.canvas, () => losses++);
	assert.equal(r.presentation, 'hdr');
	assert.equal(r.headroom, 4);
	r.render({});
	assert.equal(h.calls.submitted, 1);
	h.canvas.clientWidth = 30;
	r.renderMatch({});
	assert.equal(h.calls.submitted, 2);
	assert.equal(h.calls.textures.length, 12);
	// resize destroys the previous ping-pong targets but keeps the staging textures.
	assert.ok(h.calls.textures[2].destroyed && h.calls.textures[3].destroyed);
	assert.ok(!h.calls.textures[0].destroyed && !h.calls.textures[1].destroyed);
	h.media.matches = false;
	h.media.listener();
	assert.equal(r.headroom, 1);
	h.lose({ message: 'lost' });
	await Promise.resolve();
	assert.equal(losses, 1);
	r.render({});
	assert.equal(h.calls.submitted, 2);
	r.dispose(); r.dispose();
	assert.equal(h.calls.destroyed, 1);
	assert.ok(h.media.removed && h.calls.cpuDisposed && h.calls.unconfigured);
});

test('SDR fallback and overridden headroom', async () => {
	const h = gpuHarness({ extendedFail: true });
	const r = await createWgpuRenderer(h.canvas, null, { headroom: 3 });
	assert.equal(r.presentation, 'sdr');
	assert.equal(h.calls.configurations[1].format, 'bgra8unorm');
	h.media.matches = false; h.media.listener();
	assert.equal(r.headroom, 3);
	r.dispose();
});

test('partial setup failures clean up and return null', async () => {
	for (const options of [{ pipelineFail: true }, { validationFail: true }]) {
		const h = gpuHarness(options);
		assert.equal(await createWgpuRenderer(h.canvas), null);
		assert.equal(h.calls.destroyed, 1);
	}
	const h = gpuHarness({ noAdapter: true });
	assert.equal(await createWgpuRenderer(h.canvas), null);
	assert.equal(h.calls.destroyed, 0);
});
