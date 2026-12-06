// owns: WebGPU presentation math, command contracts, native match and lifecycle regressions
// edit for: GPU uploads, uniform isolation, resize, fallback and disposal checks
const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(globalThis, require('../world.js'), require('../lighting.js'));
const { createWgpuRenderer, wgpuMapColor, wgpuBlend, wgpuShaders } = require('../renderer-wgpu.js');

function gpuHarness(opts = {}) {
	let lose;
	const calls = { configurations: [], destroyed: 0, textures: [], buffers: [], submitted: [], writes: [], draws: [], copies: [], uploads: [] };
	const context = {
		configure(config) { calls.configurations.push(config); if (opts.extendedFail && config.toneMapping) throw Error('unsupported'); this.config = config; },
		getConfiguration() { return this.config; },
		unconfigure() { calls.unconfigured = true; },
		getCurrentTexture() { return { createView: () => ({}) }; },
	};
	const device = {
		limits: { minUniformBufferOffsetAlignment: 256 },
		lost: new Promise((resolve) => { lose = resolve; }),
		addEventListener(_name, fn) { calls.onError = fn; },
		pushErrorScope() {}, popErrorScope: async () => opts.validationFail ? Error('validation') : null,
		destroy() { calls.destroyed++; },
		createShaderModule: (d) => d,
		createBindGroupLayout: (d) => d,
		createPipelineLayout: (d) => d,
		createRenderPipelineAsync: async (d) => { if (opts.pipelineFail) throw Error('pipeline'); return { ...d, getBindGroupLayout: () => ({}) }; },
		createRenderPipeline: (d) => ({ ...d, getBindGroupLayout: () => ({}) }),
		createBuffer: (d) => {
			const b = {
				...d, destroy() { b.destroyed = true; }, unmap() { b.unmapped = true; },
				async mapAsync() {
					calls.maps = (calls.maps || 0) + 1;
					if (opts.mapWait) await opts.mapWait;
					if (opts.mapFail || b.destroyed) throw Error('map failed');
				},
				getMappedRange() { return Uint8Array.from({ length: d.size }, (_, i) => i % 251).buffer; },
			};
			calls.buffers.push(b); return b;
		},
		createTexture: (d) => {
			const t = { ...d, destroy() { t.destroyed = true; }, createView: (view = {}) => ({ texture: t, ...view }) };
			calls.textures.push(t); return t;
		},
		createSampler: (d) => d,
		createBindGroup: (d) => d,
		createCommandEncoder: () => ({
			beginRenderPass: (descriptor) => {
				const draw = { view: descriptor.colorAttachments[0].view };
				return {
					setPipeline(pipeline) { draw.pipeline = pipeline; },
					setBindGroup(_i, group, offsets) { draw.group = group; draw.offset = offsets?.[0]; },
					draw() { calls.draws.push(draw); }, end() {},
				};
			},
			copyTextureToTexture(src, dst, size) {
				assert.notEqual(src.texture, dst.texture);
				assert.ok(src.texture.usage & GPUTextureUsage.COPY_SRC);
				assert.ok(dst.texture.usage & GPUTextureUsage.COPY_DST);
				assert.equal(src.mipLevel, dst.mipLevel);
				calls.copies.push({ src, dst, size });
			},
			copyTextureToBuffer(src, dst, size) {
				assert.ok(src.texture.usage & GPUTextureUsage.COPY_SRC);
				assert.equal(dst.bytesPerRow % 256, 0);
				calls.readback = { src, dst, size };
			},
			finish: () => ({}),
		}),
		queue: {
			writeBuffer(buffer, offset, data, start = 0, size = data.length) { calls.writes.push({ buffer, offset, data: Array.from(data.subarray(start, start + size)) }); },
			writeTexture(dst, data, layout, size) { calls.uploads.push({ dst, data, layout, size }); },
			submit(commands) { calls.submitted.push(commands); },
		},
	};
	const media = { matches: true, addEventListener(_name, fn) { this.listener = fn; }, removeEventListener() { this.removed = true; } };
	Object.defineProperty(global, 'navigator', { configurable: true, value: { gpu: { requestAdapter: async () => opts.noAdapter ? null : { requestDevice: async () => device }, getPreferredCanvasFormat: () => 'bgra8unorm' } } });
	global.window = { matchMedia: () => media, devicePixelRatio: 1 };
	global.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, MAP_READ: 4 };
	global.GPUMapMode = { READ: 1 };
	global.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
	global.document = { createElement: () => ({ getContext: () => ({ putImageData(image) { calls.image = image; } }) }) };
	global.GPUTextureUsage = { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2, COPY_DST: 4, COPY_SRC: 8 };
	global.GPUShaderStage = { FRAGMENT: 2 };
	global.createRenderer = () => { throw Error('GPU must not construct a CPU bridge'); };
	return { calls, media, lose, canvas: { width: 0, height: 0, clientWidth: 10, clientHeight: 20, getContext: () => context } };
}

const world = (layers = []) => ({ layers, bg: '#000000', fade: 0.2, shadow: 0.3 });
const layer = (ox = 0, id = 0) => ({ id, pix: new Uint8ClampedArray(1024 * 1024 * 4), dirty: true, visible: true, opacity: 1, scale: 1, ox, oy: 0, blend: 'normal' });
const match = (size = 128) => ({ generated: true, size, lower: new Uint8Array(size * size), upper: new Uint8Array(size * size), lx: 2, ly: 3, ux: 4, uy: 5 });

test('shoulder preserves ratios, bounds, SDR encoding and exposure', () => {
	assert.deepEqual(wgpuMapColor([0, 0, 0], 0, 4, true), [0, 0, 0]);
	const mapped = wgpuMapColor([8, 4, 2], 0, 4, true).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
	assert.ok(mapped[0] < 4 && mapped[0] > 1);
	assert.ok(Math.abs(mapped[0] / mapped[1] - 2) < 1e-12);
	assert.ok(Math.abs(mapped[1] / mapped[2] - 2) < 1e-12);
	assert.ok(wgpuMapColor([100, 0, 0], 0, 4, false)[0] < 1);
	assert.ok(Math.abs(wgpuMapColor([0.001, 0, 0], 0, 1, false)[0] - 0.01292) < 1e-7);
	assert.ok(wgpuMapColor([0.5, 0, 0], 1, 4, true)[0] > wgpuMapColor([0.5, 0, 0], 0, 4, true)[0]);
	assert.deepEqual(wgpuBlend([2, 0.5, 0], [0.5, 0.25, 0], 0.5, 2), [2, 0.625, 0]);
	assert.deepEqual(wgpuBlend([2, 1, 0], [0.5, 0.25, 0], 0.5, 0), [1.5, 0.75, 0]);
	assert.deepEqual(wgpuBlend([2, 1, 0], [0.5, 0.25, 0], 0.5, 1), [2.5, 1.25, 0]);
});

test('extended setup, resize, display hint and loss disposal without a CPU bridge', async () => {
	const h = gpuHarness();
	let losses = 0;
	const r = await createWgpuRenderer(h.canvas, () => losses++);
	assert.equal(r.presentation, 'hdr');
	assert.equal(r.headroom, 4);
	assert.equal(r.canSnapshot, true);
	r.render(world());
	assert.equal(h.calls.submitted.length, 1);
	const targets = h.calls.textures.slice(-2);
	h.canvas.clientWidth = 30;
	r.renderMatch(match());
	assert.equal(h.calls.submitted.length, 2);
	assert.ok(targets.every((t) => t.destroyed));
	h.media.matches = false; h.media.listener();
	assert.equal(r.headroom, 1);
	h.lose({ message: 'lost' }); await Promise.resolve();
	assert.equal(losses, 1);
	r.render(world());
	assert.equal(h.calls.submitted.length, 2);
	r.dispose(); r.dispose();
	assert.equal(h.calls.destroyed, 1);
	assert.ok(h.calls.textures.every((t) => t.destroyed));
	assert.ok(h.calls.buffers.every((b) => b.destroyed));
	assert.ok(h.media.removed && h.calls.unconfigured);
});

test('uploads linear premultiplied tiles with exact parent mip copies and distinct draw uniforms', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas);
	const a = layer(17), b = layer(49);
	r.render(world([a, b]));
	assert.equal(h.calls.uploads.length, 2);
	assert.equal(h.calls.uploads[0].dst.texture.format, 'rgba8unorm-srgb');
	assert.equal(h.calls.copies.length, 22);
	for (let i = 0; i < 11; i++) assert.deepEqual(h.calls.copies[i].size, [1024 >> i, 1024 >> i]);
	const compose = h.calls.draws.filter((d) => d.pipeline.fragment.module.code === wgpuShaders.compose);
	assert.deepEqual(compose.map((d) => d.offset), [0, 256, 512, 768]);
	const uniforms = h.calls.writes.find((w) => w.buffer.size === 3072).data;
	assert.deepEqual([uniforms[2], uniforms[66], uniforms[130], uniforms[194]], [56, 49, 24, 17]);
	assert.ok(Math.abs(uniforms[128 + 6] - 0.2) < 1e-6);
	assert.equal(uniforms[192 + 6], 0);
	assert.match(wgpuShaders.mip, /vec2i\(p.xy\) \* 2/);
	assert.match(wgpuShaders.upload, /c.rgb \* c.a/);
	r.render(world([a, b]));
	assert.equal(h.calls.uploads.length, 2);
	a.dirty = true; r.render(world([a, b]));
	assert.equal(h.calls.uploads.length, 3);
	const removed = h.calls.copies[11].dst.texture;
	r.render(world([a]));
	assert.ok(removed.destroyed);
	r.dispose();
});

test('cached layers retain independent animated transforms and shadow offsets across frames', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas);
	const front = layer(17), back = layer(49);
	const scene = world([front, back]);
	r.render(scene);
	const uniforms = () => h.calls.writes.filter((w) => w.buffer.size === 3072).at(-1).data;
	const first = uniforms();
	back.ox += 23; back.oy = -9;
	r.render(scene);
	const second = uniforms();
	assert.deepEqual(second.slice(128), first.slice(128), 'moving back layer must not move front layer/shadow');
	assert.equal(second[2], first[2] + 23);
	assert.equal(second[66], first[66] + 23);
	assert.equal(second[3], 2);
	assert.equal(second[67], -9);
	front.ox -= 12; front.oy = 31;
	r.render(scene);
	const third = uniforms();
	assert.deepEqual(third.slice(0, 128), second.slice(0, 128), 'moving front layer must not move back layer/shadow');
	assert.equal(third[130], second[130] - 12);
	assert.equal(third[194], second[194] - 12);
	assert.equal(third[131], 42);
	assert.equal(third[195], 31);
	assert.equal(h.calls.uploads.length, 2, 'motion must not require texture regeneration');
	r.dispose();
});

test('native match caches encoded r8 tiles, scales offsets with DPR and bypasses presentation effects', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas, null, { exposure: 4 });
	window.devicePixelRatio = 2;
	const s = match();
	r.renderMatch(s);
	assert.equal(h.calls.uploads.length, 2);
	assert.ok(h.calls.uploads.every((u) => u.dst.texture.format === 'r8unorm'));
	assert.deepEqual(h.calls.writes.at(-2).data.slice(0, 5), [4, 6, 8, 10, 256]);
	assert.equal(h.calls.writes.at(-1).data[2], 1);
	r.renderMatch(s);
	assert.equal(h.calls.uploads.length, 2);
	const oldTiles = h.calls.uploads.map((u) => u.dst.texture);
	r.renderMatch(match(256));
	assert.ok(oldTiles.every((t) => t.destroyed));
	assert.equal(h.calls.uploads.length, 4);
	assert.match(wgpuShaders.match, /decode\(vec3f\(\(a \+ b\) \* 0.5\)\)/);
	r.dispose();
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


test('SDR snapshots use a dedicated target, padded readback and frozen pose across resize', async () => {
	let release;
	const h = gpuHarness({ mapWait: new Promise(resolve => { release = resolve; }) });
	const r = await createWgpuRenderer(h.canvas, null, { exposure: 2 });
	await assert.rejects(r.snapshot(), /No frame/);
	h.canvas.clientWidth = 8193;
	r.render(world());
	await assert.rejects(r.snapshot(), /megapixel limit/);
	h.canvas.clientWidth = 10;
	r.render(world([layer()]));
	const pending = r.snapshot();
	const capture = h.calls.readback;
	assert.deepEqual(capture.size, [10, 20]);
	assert.equal(capture.dst.bytesPerRow, 256);
	assert.equal(capture.src.texture.format, 'rgba8unorm');
	const exportDraw = h.calls.draws.at(-1);
	assert.equal(exportDraw.pipeline.fragment.targets[0].format, 'rgba8unorm');
	assert.deepEqual(h.calls.writes.at(-1).data, [2, 1, 0, 0, 10, 20, 0, 0]);
	await assert.rejects(r.snapshot(), /already running/);
	h.canvas.clientWidth = 30;
	r.renderMatch(match());
	release();
	const result = await pending;
	assert.deepEqual([result.width, result.height], [10, 20]);
	assert.equal(h.calls.image.data.length, 10 * 20 * 4);
	assert.equal(h.calls.image.data[40], 256 % 251, 'row padding must be stripped');
	assert.ok(capture.src.texture.destroyed && capture.dst.buffer.destroyed && capture.dst.buffer.unmapped);
	await r.snapshot();
	assert.deepEqual(h.calls.writes.at(-1).data, [2, 1, 1, 0, 30, 20, 0, 0]);
	r.dispose();
});

test('dynamic lamps glow through front layers with radial occlusion and an additive present', async () => {
	globalThis.SPAN = 512;
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas, null, { exposure: 0 });
	const front = layer(10, 0), back = layer(20, 1);
	const scene = world([front, back]);
	const byCode = (code) => h.calls.draws.filter((d) => d.pipeline && d.pipeline.fragment.module.code === code);
	const mark = () => ({ glow: byCode(wgpuShaders.glow).length, occl: byCode(wgpuShaders.occlude).length, acc: byCode(wgpuShaders.accumulate).length });

	// Lamp on the back layer: only the front layer occludes, at ratio (2-1)/2.
	scene.lighting = { on: true, cursor: false, points: [{ id: 1, x: 0.5, y: 0.5, r: 0.12, color: '#ffd9a6' }], cx: -1, cy: -1 };
	r.render(scene);
	let counts = mark();
	assert.deepEqual(counts, { glow: 1, occl: 1, acc: 1 });
	const occl = h.calls.writes.find((w) => w.buffer.size === 15360).data;
	assert.equal(occl[3], 1, 'occluder opacity');
	assert.ok(Math.abs(occl[6] - 0.5) < 1e-6, 'lamp ray crosses the front layer at half distance');
	const glow = h.calls.writes.find((w) => w.buffer.size === 2560).data;
	assert.equal(glow[3], 1, 'carrier lamps wrap with their layer period');
	assert.ok(glow[4] > 0 && glow[4] <= (512 * 1) / 2, 'radius capped at half the period');
	assert.ok(glow[7] > 1, 'colour is above-white linear radiance');

	// Cursor lamp behind the whole stack: both layers occlude at 2/3 and 1/3.
	scene.lighting = { on: true, cursor: true, points: [], cx: 100, cy: 50 };
	r.render(scene);
	counts = mark();
	assert.deepEqual(counts, { glow: 2, occl: 3, acc: 2 });
	const occl2 = h.calls.writes.filter((w) => w.buffer.size === 15360).at(-1).data;
	assert.ok(Math.abs(occl2[6] - 2 / 3) < 1e-6);
	assert.ok(Math.abs(occl2[64 + 6] - 1 / 3) < 1e-6);
	const glow2 = h.calls.writes.filter((w) => w.buffer.size === 2560).at(-1).data;
	assert.equal(glow2[3], 0, 'cursor lamp is screen-fixed');
	assert.equal(glow2[0], 100, 'cursor follows the pointer');
	assert.ok(Math.abs(glow2[4] - 3) < 1e-6, 'cursor radius scales with the viewport');

	// Master blackout skips emission entirely; presentation still runs.
	scene.lighting = { on: false, cursor: true, points: [], cx: 0, cy: 0 };
	r.render(scene);
	assert.deepEqual(mark(), counts, 'no lamp passes while the scene light is off');

	const present = byCode(wgpuShaders.present).at(-1);
	assert.equal(present.group.entries.length, 3, 'present binds surface + emission + settings');
	assert.doesNotMatch(wgpuShaders.present, /settings\.dim/, 'ambient dim is gone');
	r.dispose();
});

test('snapshot map failures and device loss release resources and allow retries', async () => {
	const options = { mapFail: true };
	const h = gpuHarness(options);
	const r = await createWgpuRenderer(h.canvas);
	r.render(world());
	await assert.rejects(r.snapshot(), /map failed/);
	assert.ok(h.calls.readback.dst.buffer.unmapped && h.calls.readback.src.texture.destroyed);
	options.mapFail = false;
	await r.snapshot();
	r.dispose();
	await assert.rejects(r.snapshot(), /device unavailable/);
	let release;
	const h2 = gpuHarness({ mapWait: new Promise(resolve => { release = resolve; }) });
	const r2 = await createWgpuRenderer(h2.canvas);
	r2.render(world());
	const pending = r2.snapshot();
	r2.dispose(); release();
	await assert.rejects(pending, /map failed|device lost/);
	assert.ok(h2.calls.buffers.every(b => b.destroyed));
});
