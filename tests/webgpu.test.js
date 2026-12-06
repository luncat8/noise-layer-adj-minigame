// owns: presentation math and mocked WebGPU setup and lifecycle checks
// edit for: HDR/SDR mapping, encoded match and GPU fallback regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWgpuRenderer, wgpuMapColor, wgpuShader } = require('../renderer-wgpu.js');

globalThis.wordMask = require('../text-mask.js').wordMask;

function gpuHarness(opts = {}) {
	let lose;
	const calls = {
		configurations: [], destroyed: 0, textures: [], textureDescs: [], buffers: [], bindGroups: [],
		submitted: 0, texWrites: 0, textureCopies: 0, t2tCopies: 0, bufferCopies: 0, externalCopies: 0, f32_8: [],
	};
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
		createBuffer: (desc) => {
			calls.buffers.push(desc);
			return {
				size: desc.size, usage: desc.usage,
				destroy() {}, mapAsync: async () => {}, getMappedRange: () => new Uint8Array(desc.size), unmap() {},
			};
		},
		createTexture: (desc) => {
			calls.textureDescs.push(desc);
			const t = { desc, destroy() { t.destroyed = true; }, createView: () => ({}) };
			calls.textures.push(t);
			return t;
		},
		createSampler: () => ({}),
		createBindGroup: (desc) => { calls.bindGroups.push(desc); return {}; },
		// Copies live on the command encoder; the queue deliberately has no copyX
		// methods so calling them (the stage-1 bug) throws in tests.
		createCommandEncoder: () => ({
			beginRenderPass: () => pass,
			copyBufferToTexture() { calls.textureCopies++; },
			copyTextureToTexture() { calls.t2tCopies++; },
			copyTextureToBuffer() { calls.bufferCopies++; },
			finish: () => ({}),
		}),
		queue: {
			writeBuffer(_buf, _off, data) { if (data instanceof Float32Array && data.length === 8) calls.f32_8.push(Float32Array.from(data)); },
			writeTexture() { calls.texWrites++; },
			copyExternalImageToTexture() { calls.externalCopies++; },
			submit() { calls.submitted++; },
		},
	};
	const media = { matches: true, addEventListener(_name, fn) { this.listener = fn; }, removeEventListener() { this.removed = true; } };
	Object.defineProperty(global, 'navigator', { configurable: true, value: { gpu: { requestAdapter: async () => opts.noAdapter ? null : { requestDevice: async () => device }, getPreferredCanvasFormat: () => 'bgra8unorm' } } });
	global.window = { matchMedia: () => media };
	global.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, COPY_SRC: 4, MAP_READ: 8 };
	global.GPUTextureUsage = { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2, COPY_DST: 4, COPY_SRC: 8 };
	global.GPUMapMode = { READ: 1 };
	global.ImageData = class ImageData {
		constructor(a, b, c) {
			if (typeof a === 'number') { this.width = a; this.height = b; this.data = new Uint8ClampedArray(a * b * 4); }
			else { this.data = a; this.width = b; this.height = c; }
		}
	};
	global.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ putImageData() {} }) }) };
	const size = 128;
	global.matchScene = {
		generated: true, size, lx: 1, ly: 2, ux: 3, uy: 4,
		lower: new Uint8ClampedArray(size * size), upper: new Uint8ClampedArray(size * size),
	};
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

// WGSL forbids two module-scope declarations with the same name; mocked devices
// never compile the shader, so this lint guards the whole pipeline set.
test('shader declares unique module-scope names and all entry points', () => {
	const decls = [...wgpuShader.matchAll(/(?:@\w+\([^)]*\)\s*)?fn\s+(\w+)|(?:struct|alias)\s+(\w+)|@\w+\([^)]*\)\s*var(?:<[^>]+>)?\s+(\w+)\s*:/g)]
		.map((m) => m[1] || m[2] || m[3]).filter(Boolean);
	const dups = decls.filter((v, i) => decls.indexOf(v) !== i);
	assert.deepEqual(dups, []);
	for (const ep of ['vertex', 'present', 'upload', 'mip', 'compose', 'matchPass']) assert.ok(decls.includes(ep), 'missing entry point ' + ep);
	assert.ok(!decls.includes('match'), 'match is a reserved WGSL keyword');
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
	r.renderMatch({ lx: 0, ly: 0, ux: 0, uy: 0 });
	// render + match present
	assert.equal(h.calls.submitted, 2);
	// setup staging + two resizes of ping-pong/readback + match tiles
	assert.equal(h.calls.textures.length, 10);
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
	assert.ok(h.media.removed && h.calls.unconfigured);
	// dispose releases every texture, including the ping-pong targets it once leaked.
	assert.ok(h.calls.textures.every((t) => t.destroyed));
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

test('match composes encoded bytes on the GPU without the CPU bridge', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas, null);
	r.renderMatch({ lx: 0, ly: 0, ux: 0, uy: 0 });
	// the match present is the only submit; tiles go up through writeTexture
	assert.equal(h.calls.submitted, 1);
	assert.equal(h.calls.texWrites, 2);
	const tiles = h.calls.textureDescs.filter((d) => d.format === 'r8unorm');
	assert.equal(tiles.length, 2);
	assert.ok(tiles.every((d) => (d.usage & global.GPUTextureUsage.COPY_DST) === global.GPUTextureUsage.COPY_DST));
	assert.equal(h.calls.externalCopies, 0);
	global.matchScene.lower[0] = 7;
	r.refreshMatch();
	assert.equal(h.calls.texWrites, 4);
	r.dispose();
});

test('copy sources and destinations carry required usage flags', async () => {
	global.TILE = 8;
	global.SPAN = 8;
	try {
		const h = gpuHarness();
		const r = await createWgpuRenderer(h.canvas, null);
		r.render({
			bg: '#102030', fade: 0, shadow: 0,
			layers: [{ visible: true, dirty: true, opacity: 1, ox: 0, oy: 0, scale: 1, blend: 'normal', pix: new Uint8ClampedArray(8 * 8 * 4) }],
		});
		// one copyTextureToTexture per mip level: level 0 plus the 3 box-filtered levels
		assert.equal(h.calls.t2tCopies, 4);
		const layerTex = h.calls.textureDescs.find((d) => d.mipLevelCount > 1 && d.format === 'rgba16float' && (d.usage & global.GPUTextureUsage.TEXTURE_BINDING));
		assert.ok(layerTex.usage & global.GPUTextureUsage.COPY_DST, 'layer texture needs COPY_DST as a copy destination');
		// uniform binding offsets must honor minUniformBufferOffsetAlignment (256)
		for (const g of h.calls.bindGroups) {
			for (const e of g.entries) {
				const res = e.resource;
				if (res && typeof res === 'object' && 'buffer' in res && res.offset !== undefined) assert.equal(res.offset % 256, 0, 'uniform offset must be 256-aligned');
			}
		}
		r.dispose();
	} finally {
		delete global.TILE;
		delete global.SPAN;
	}
});

test('snapshot exports SDR and leaves live presentation settings untouched', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas, null);
	r.render({});
	assert.equal(h.calls.f32_8.length, 1);
	assert.equal(h.calls.f32_8[0][3], 1); // extended presentation
	const out = await r.snapshot();
	assert.equal(h.calls.f32_8[1][3], 0); // snapshot forces SDR
	assert.equal(h.calls.bufferCopies, 1);
	assert.equal(out.width, 10);
	r.render({});
	assert.equal(h.calls.f32_8[2][3], 1); // live flag restored for the next frame
	r.dispose();
});
