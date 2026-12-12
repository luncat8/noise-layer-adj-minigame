// owns: WebGPU presentation math, command contracts, native match and lifecycle regressions
// edit for: GPU uploads, uniform isolation, resize, fallback and disposal checks
const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(globalThis, require('../noise.js'), require('../world.js'), require('../lighting.js'), require('../surface-geometry.js'), require('../surface-lighting.js'), require('../surface-bounce.js'), require('../renderer-wgpu-surface.js'), require('../renderer-wgpu-bounce.js'));
Object.assign(globalThis, require('../camera3d.js'), require('../mesh-extrude.js'), require('../renderer-wgpu-3d-frame.js'), require('../renderer-wgpu-3d.js'));
const { createWgpuRenderer, wgpuMapColor, wgpuBlend, wgpuShaders, wgpuCommon, COMPOSE_SLOTS, EMIT_SLOTS } = require('../renderer-wgpu.js');
globalThis.wgpuCommon = wgpuCommon;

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
		limits: { minUniformBufferOffsetAlignment: 256, maxTextureArrayLayers: 256, maxSampledTexturesPerShaderStage: 16, ...opts.limits },
		lost: new Promise((resolve) => { lose = resolve; }),
		addEventListener(_name, fn) { calls.onError = fn; },
		pushErrorScope() {}, popErrorScope: async () => opts.validationFail ? Error('validation') : null,
		destroy() { calls.destroyed++; },
		createShaderModule: (d) => d,
		createBindGroupLayout: (d) => d,
		createPipelineLayout: (d) => d,
		createRenderPipelineAsync: async (d) => {
			if (opts.pipelineFail || (opts.fail3d && d.vertex.module.code.includes('frame.casters'))) throw Error('pipeline');
			return { ...d, getBindGroupLayout: () => ({}) };
		},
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
					setVertexBuffer() {}, setIndexBuffer() {},
					draw() { calls.draws.push(draw); }, drawIndexed() { calls.draws.push(draw); }, end() {},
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
			writeTexture(dst, data, layout, size) {
				assert.ok(dst.texture.usage & GPUTextureUsage.COPY_DST, 'writeTexture target requires COPY_DST');
				calls.uploads.push({ dst, data, layout, size });
			},
			submit(commands) { calls.submitted.push(commands); },
		},
	};
	const media = { matches: true, addEventListener(_name, fn) { this.listener = fn; }, removeEventListener() { this.removed = true; } };
	Object.defineProperty(global, 'navigator', { configurable: true, value: { gpu: { requestAdapter: async () => opts.noAdapter ? null : { requestDevice: async () => device }, getPreferredCanvasFormat: () => 'bgra8unorm' } } });
	global.window = { matchMedia: () => media, devicePixelRatio: 1 };
	global.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, MAP_READ: 4, VERTEX: 8, INDEX: 16 };
	global.GPUMapMode = { READ: 1 };
	global.ImageData = class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
	global.document = { createElement: () => ({ getContext: () => ({ putImageData(image) { calls.image = image; } }) }) };
	global.GPUTextureUsage = { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2, COPY_DST: 4, COPY_SRC: 8 };
	global.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2 };
	global.createRenderer = () => { throw Error('GPU must not construct a CPU bridge'); };
	return { calls, media, lose, canvas: { width: 0, height: 0, clientWidth: 10, clientHeight: 20, getContext: () => context } };
}

const world = (layers = []) => ({ layers, bg: '#000000', fade: 0.2, shadow: 0.3 });
const layer = (ox = 0) => ({ pix: new Uint8ClampedArray(1024 * 1024 * 4), dirty: true, visible: true, opacity: 1, scale: 1, ox, oy: 0, blend: 'normal' });
const match = (size = 128) => ({ generated: true, size, lower: new Uint8Array(size * size), upper: new Uint8Array(size * size), lx: 2, ly: 3, ux: 4, uy: 5 });

test('GPU renderer exposes the shared HDR target through the native 3D route', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas);
	assert.equal(r.has3D, true);
	const scene = world();
	const camera = createCamera3d(scene);
	r.render3D(scene, camera, { msaa: true });
	assert.equal(h.calls.submitted.length, 1);
	assert.equal(h.calls.draws.filter((d) => d.pipeline.fragment.module.code === wgpuShaders.present).length, 1);
	assert.ok(h.calls.textures.some((t) => t.format === 'depth24plus'));
	r.dispose();
});

test('render3D ensures per-layer SDFs for the slab march and rim profile', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas);
	const l = layer();
	l.material = { thickness: 0.5, edge: "flat", edgeWidth: 8, roughness: 0.5, metallic: 0, emissive: [0, 0, 0], emissiveStrength: 0, transmission: 0, rim: 0 };
	const scene = world([l]);
	assert.ok(!l.sdf);
	r.render3D(scene, createCamera3d(scene));
	assert.ok(l.sdf, '3D must compute l.sdf without a Surface pass');
	assert.ok(l.sdf.every(Number.isFinite));
	r.dispose();
});

test('a 3D pipeline failure keeps WebGPU composition and disables only 3D', async () => {
	const h = gpuHarness({ fail3d: true });
	const stages = [];
	const r = await createWgpuRenderer(h.canvas, null, { onSetupError: (_error, stage) => stages.push(stage) });
	assert.ok(r);
	assert.equal(r.has3D, false);
	assert.deepEqual(stages, ['3d']);
	r.render(world());
	assert.equal(h.calls.submitted.length, 1);
	r.render3D(world(), createCamera3d(world()));
	assert.equal(h.calls.submitted.length, 1);
	r.dispose();
	assert.equal(h.calls.destroyed, 1);
});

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
	const uniforms = h.calls.writes.find((w) => w.buffer.size === 256 * COMPOSE_SLOTS).data;
	assert.deepEqual([uniforms[2], uniforms[66], uniforms[130], uniforms[194]], [56, 49, 24, 17]);
	assert.ok(Math.abs(uniforms[128 + 6] - 0.2) < 1e-6);
	assert.equal(uniforms[192 + 6], 0);
	assert.match(wgpuShaders.mip, /vec2i\(p.xy\) \* 2/);
	assert.match(wgpuShaders.upload, /c.rgb \* c.a/);
	r.render(world([a, b]));
	assert.equal(h.calls.uploads.length, 2);
	a.dirty = true; r.render(world([a, b]));
	assert.equal(h.calls.uploads.length, 3);
	const array = h.calls.copies[0].dst.texture;
	assert.deepEqual(array.size, [1024, 1024, MAX_LAYERS]);
	assert.deepEqual(h.calls.copies.slice(0, 22).map((c) => c.dst.origin.z), [...Array(11).fill(0), ...Array(11).fill(1)]);
	const freed = h.calls.copies[11].dst.origin.z;
	const c = layer(3);
	r.render(world([a, c]));
	assert.equal(h.calls.copies.at(-1).dst.origin.z, freed, 'a removed layer releases its array slot for reuse');
	assert.equal(array.destroyed, undefined, 'slots are recycled, the bounded array lives until dispose');
	r.dispose();
	assert.equal(array.destroyed, true);
});

test('cached layers retain independent animated transforms and shadow offsets across frames', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas);
	const front = layer(17), back = layer(49);
	const scene = world([front, back]);
	r.render(scene);
	const uniforms = () => h.calls.writes.filter((w) => w.buffer.size === 256 * COMPOSE_SLOTS).at(-1).data;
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

test('partial setup failures clean up and report the failing stage', async () => {
	for (const options of [{ pipelineFail: true }, { validationFail: true }]) {
		const h = gpuHarness(options);
		const stages = [];
		assert.equal(await createWgpuRenderer(h.canvas, null, { onSetupError: (_error, stage) => stages.push(stage) }), null);
		assert.deepEqual(stages, ['renderer']);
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
	assert.deepEqual(h.calls.writes.at(-1).data, [2, 1, 0, 0, 10, 20, 1, 0]);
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
	assert.deepEqual(h.calls.writes.at(-1).data, [2, 1, 1, 0, 30, 20, 1, 0]);
	r.dispose();
});

test('lighting emits a background source and a clipped carrier emitter with an additive present', async () => {
	globalThis.pickCarrier = require('../lighting.js').pickCarrier;
	globalThis.backgroundSource = require('../lighting.js').backgroundSource;
	globalThis.carrierSource = require('../lighting.js').carrierSource;
	globalThis.SPAN = 512;
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas, null, { exposure: 0 });
	const front = layer(10), back = layer(20);
	const scene = world([front, back]);
	scene.lighting = { dim: true, background: true, deep: true };
	r.render(scene);
	const emitSource = h.calls.draws.filter((d) => d.pipeline && d.pipeline.fragment.module.code === wgpuShaders.emitSource);
	const emitStep = h.calls.draws.filter((d) => d.pipeline && d.pipeline.fragment.module.code === wgpuShaders.emitStep);
	assert.equal(emitSource.length, 1, 'one background source');
	assert.equal(emitStep.length, 2, 'one attenuation pass per visible layer');
	// Deep carrier must be the last visible layer (back, index 1).
	assert.deepEqual(emitStep.map(d => d.offset), [0, 256]);
	const uniforms = h.calls.writes.find(w => w.buffer.size === 256 * EMIT_SLOTS).data;
	assert.equal(uniforms[5], 1, 'deep carrier emits in the first (backmost) pass');
	assert.equal(uniforms[64 + 5], 0);
	const present = h.calls.draws.filter((d) => d.pipeline && d.pipeline.fragment.module.code === wgpuShaders.present).at(-1);
	assert.equal(present.group.entries.length, 3, 'present binds surface + emission + settings');
	const settingsWrite = h.calls.writes.filter((w) => w.buffer.size === 32).at(-1);
	assert.ok(Math.abs(settingsWrite.data[6] - 0.2) < 1e-6, 'dim factor scaled into the settings uniform');
	r.dispose();
});

test('projected masks stay source-local, reuse one target and fit worst-case uniform slots', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas);
	const scene = world(Array.from({ length: MAX_LAYERS }, (_, i) => layer(i * 7)));
	scene.lightShadow = 'projected';
	scene.lighting = { dim: false, background: true, deep: true };
	scene.lights = Array.from({ length: MAX_LIGHTS }, (_, i) => ({ x: i / MAX_LIGHTS, y: 0.5, z: 0, i: 1 }));
	cursorLight.on = true;
	cursorLight.z = 0;
	try {
		r.render(scene);
		const punches = h.calls.draws.filter(d => d.pipeline?.fragment.entryPoint === 'punch');
		const adds = h.calls.draws.filter(d => d.pipeline?.fragment.module.code === wgpuShaders.emitAdd);
		assert.equal(punches.length, MAX_LAYERS * (MAX_LIGHTS + 1));
		assert.equal(adds.length, MAX_LIGHTS + 1);
		const source = punches[0].view.texture;
		for (const punch of punches) {
			assert.equal(punch.view.texture, source, 'one scratch target serves every source');
			assert.notEqual(punch.group.entries[0].resource.texture, source, 'no sampled/attachment feedback');
			assert.equal(punch.pipeline.fragment.targets[0].blend.color.dstFactor, 'one-minus-src-alpha');
			assert.ok(punch.offset < EMIT_SLOTS * 256);
		}
		for (const add of adds) {
			assert.equal(add.group.entries[0].resource.texture, source);
			assert.notEqual(add.view.texture, source);
			assert.equal(add.pipeline.fragment.targets[0].blend.color.dstFactor, 'one');
		}
		const uniform = h.calls.writes.find(w => w.buffer.size === EMIT_SLOTS * 256);
		assert.equal(uniform.data.length, (MAX_LAYERS + punches.length) * 64);
		assert.ok(uniform.data.every(Number.isFinite));
		const textures = h.calls.textures.length;
		r.render(scene);
		assert.equal(h.calls.textures.length, textures, 'no per-frame scratch allocations');
		h.canvas.clientWidth++;
		r.render(scene);
		assert.equal(source.destroyed, true, 'resize releases the source target');
	} finally {
		cursorLight.on = false;
		r.dispose();
	}
	assert.ok(h.calls.textures.every(t => t.destroyed));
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

const surfaceDraws = (h) => h.calls.draws.filter((d) => d.pipeline?.fragment.module.code.includes('texture_2d_array'));

test('Ctrl+left only shrinks the sprite in Surface and 3D light uniforms', (t) => {
	const saved = { ...cursorLight };
	t.after(() => Object.assign(cursorLight, saved));
	cursorLight.on = true;
	const scene = { ...world(), lighting: { ...defaultLighting(), mode: 'surface' } };
	const camera = createCamera3d(scene), state3d = createWgpu3dFrameState(MAX_LAYERS, 256);
	const surface = createWgpuSurfacePacker();
	const base = SURFACE_HEADER_FLOATS + MAX_LAYERS * SURFACE_PLANE_FLOATS;
	const pack = () => {
		const data = surface.pack(scene, 128, 128, 1, [cursorLight], 1);
		const { frame } = updateWgpu3dFrame(state3d, scene, camera, 128, 128, 1);
		return [data.slice(base, base + 8), frame.slice(28, 36)];
	};
	const large = pack();
	cursorLightGesture(-160, 0, false, true, 1);
	const small = pack();
	cursorLightGesture(0, -40, false, true, 1);
	const brighter = pack();
	for (let i = 0; i < large.length; i++) {
		assert.deepEqual(small[i].slice(0, 7), large[i].slice(0, 7), 'position, falloff and radiance stay fixed');
		assert.ok(small[i][7] > 0 && small[i][7] < large[i][7]);
		assert.equal(brighter[i][7], small[i][7]);
		assert.ok(brighter[i][4] > small[i][4]);
	}
});

test('Surface mode draws one lit compose into the image target and never writes emission', async () => {
	const h = gpuHarness();
	window.devicePixelRatio = 2;
	const r = await createWgpuRenderer(h.canvas);
	const front = layer(10), hidden = layer(20), back = layer(30);
	hidden.visible = false;
	front.material = { ...defaultMaterial(), roughness: 0.2, emissive: '#ffffff', emissiveStrength: 0.5 };
	const scene = world([front, hidden, back]);
	scene.lightShadow = 'projected';
	scene.lighting = { ...defaultLighting(), mode: 'surface', background: true, deep: true, ambient: 0.1, depthScale: 2 };
	scene.lights = [{ x: 0.25, y: 0.5, z: 0, i: 2, color: [1, 0.5, 0.25], radius: 0.1 }, { x: 0.75, y: 0.5, z: 9, i: 1 }];
	try {
		r.render(scene);
		const draws = h.calls.draws.slice();
		const sized = h.calls.textures.filter((t) => t.format === 'rgba16float' && t.size[0] === h.canvas.width && t.size[1] === h.canvas.height && !t.destroyed);
		const emissionViews = sized.slice(2, 4);
		const surface = surfaceDraws(h);
		assert.equal(surface.length, 1);
		for (const code of [wgpuShaders.emitStep, wgpuShaders.emitSource, wgpuShaders.emitAdd, wgpuShaders.compose]) {
			assert.equal(draws.filter((d) => d.pipeline?.fragment.module.code === code).length, 0);
		}
		assert.equal(draws.filter((d) => d.pipeline?.fragment.entryPoint === 'punch').length, 0, 'no punches into any accumulator');
		assert.equal(sized.length, 4);
		assert.ok(draws.every((d) => !emissionViews.includes(d.view.texture)), 'emission targets are only cleared, never drawn into');
		assert.equal(surface[0].view.texture, sized[0], 'Surface writes the image target');
		assert.equal(surface[0].group.entries[0].resource.dimension, '2d-array');
		assert.ok(surface[0].group.entries.some((e) => e.binding === 4), 'Surface binds the SDF array');
		const present = draws.at(-1);
		assert.equal(present.group.entries[0].resource.texture, surface[0].view.texture);
		assert.ok(emissionViews.includes(present.group.entries[1].resource.texture));
		assert.equal(h.calls.writes.filter((w) => w.buffer.size === 32).at(-1).data[6], 1, 'Surface ignores the Emission dim factor');
		const u = h.calls.writes.filter((w) => w.buffer.size === surfaceUniformBytes()).at(-1).data;
		assert.equal(u[0], 20, 'min dimension in device pixels');
		assert.equal(u[3], 2, 'hidden planes are not receivers');
		assert.equal(u[7], 2);
		assert.equal(u[11], 1);
		assert.equal(u[12], 0, 'deepest visible plane carries the deep emitter');
		assert.equal(u[14], 8, 'default rim width is packed in device pixels');
		assert.equal(u[15], 2, 'rim probe pixel scale follows the device scale');
		const plane = (k) => u.slice(SURFACE_HEADER_FLOATS + k * SURFACE_PLANE_FLOATS, SURFACE_HEADER_FLOATS + (k + 1) * SURFACE_PLANE_FLOATS);
		const [deep, top] = [plane(0), plane(1)];
		assert.deepEqual([deep[0], deep[3], top[0], top[3]], [60, 5, 20, 1], 'deep-to-front order, dpr offsets, world z = (i + 0.5) * depthScale');
		assert.deepEqual([deep[12], top[12]], [1, 0], 'array slots follow upload order');
		assert.ok(Math.abs(top[5] - 0.2) < 1e-6 && top[8] === 0.5);
		const src = u.slice(SURFACE_HEADER_FLOATS + MAX_LAYERS * SURFACE_PLANE_FLOATS);
		assert.deepEqual(src.slice(0, 8), [0.75, 1, 6, 0.3, 1, 0.9, 0.7, 0.3 * SURFACE_SPRITE_RADIUS].map(Math.fround), 'deep-first lights, depth clamped to the stack');
		assert.deepEqual(src.slice(8, 16), [0.25, 1, 0, 0.1, 2, 1, 0.5, 0.1 * SURFACE_SPRITE_RADIUS].map(Math.fround));
		assert.equal(u[16], 4, 'medium quality samples four source points');
		assert.ok(Math.abs(u[17] - 0.02) < 1e-6, 'default softness is 0.02');
		assert.equal(u[18], 3, 'bounce buffer count includes the background');
		assert.equal(u[19], 0, 'default indirect strength keeps bounce off');
		const textures = h.calls.textures.length;
		r.render(scene);
		assert.equal(h.calls.textures.length, textures, 'no per-frame allocations');
		scene.lighting.mode = 'emission';
		const before = h.calls.draws.length;
		r.render(scene);
		assert.equal(surfaceDraws(h).length, 2, 'Emission frames skip the Surface pipeline');
		assert.ok(h.calls.draws.slice(before).some((d) => d.pipeline?.fragment.module.code === wgpuShaders.emitStep));
	} finally {
		window.devicePixelRatio = 1;
		r.dispose();
	}
	assert.ok(h.calls.textures.every((t) => t.destroyed));
	assert.ok(h.calls.buffers.every((b) => b.destroyed));
});

test('Surface bounce allocates reduced arrays once, draws all direct passes before gather and frees when off', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas);
	const scene = world([layer(10), layer(20)]);
	scene.lighting = { ...defaultLighting(), mode: 'surface', indirect: 1 };
	const small = () => h.calls.textures.filter((t) => t.format === 'rgba16float' && t.size[0] === 3 && t.size[1] === 5);
	try {
		r.render(scene);
		assert.equal(small().length, 2);
		assert.ok(small().every((t) => t.size[2] === MAX_LAYERS + 1));
		const draws = h.calls.draws.filter((d) => d.pipeline?.fragment.module.code.includes('struct Target'));
		assert.equal(draws.length, 6, 'two planes plus background, direct then gather');
		assert.deepEqual(draws.map((d) => d.offset), [0, 256, 512, 0, 256, 512]);
		assert.ok(draws.slice(0, 3).every((d) => !d.pipeline.fragment.module.code.includes('directBounce')));
		assert.ok(draws.slice(3).every((d) => d.pipeline.fragment.module.code.includes('directBounce')));
		const compose = surfaceDraws(h).at(-1);
		assert.equal(compose.group.entries.length, 7, 'bounce compose binds gather, SDF and normals');
		assert.ok(compose.group.entries.some((e) => e.binding === 7));
		assert.equal(compose.group.entries[3].resource.dimension, '2d-array');
		const uniform = h.calls.writes.filter((w) => w.buffer.size === surfaceUniformBytes()).at(-1).data;
		assert.deepEqual([uniform[18], uniform[19]], [3, 1]);
		const count = h.calls.textures.length;
		r.render(scene);
		assert.equal(h.calls.textures.length, count, 'no per-frame bounce allocations');
		scene.lighting.indirect = 0;
		r.render(scene);
		assert.ok(small().every((t) => t.destroyed), 'disabled bounce releases optional targets');
		assert.equal(surfaceDraws(h).at(-1).group.entries.length, 6, 'direct compose has SDF and normals but no bounce binding');
		scene.lighting.indirect = 1;
		r.render(scene);
		assert.ok(small().some((t) => !t.destroyed), 're-enabling recreates the tier');
		h.canvas.clientWidth = 20;
		r.render(scene);
		assert.ok(small().every((t) => t.destroyed), 'resize releases the old reduced targets');
		assert.equal(h.calls.textures.filter((t) => t.size[0] === 5 && t.size[1] === 5 && !t.destroyed).length, 2);
	} finally {
		r.dispose();
	}
	assert.ok(h.calls.textures.every((t) => t.destroyed));
	assert.ok(h.calls.buffers.every((b) => b.destroyed));
});

test('Surface reports bounce unavailable on devices below the array limit', async () => {
	const h = gpuHarness({ limits: { maxTextureArrayLayers: MAX_LAYERS } });
	const r = await createWgpuRenderer(h.canvas);
	const scene = world([layer()]);
	scene.lighting = { ...defaultLighting(), mode: 'surface', indirect: 1 };
	try {
		r.render(scene);
		assert.equal(h.calls.textures.filter((t) => t.size[2] === MAX_LAYERS + 1).length, 0);
		assert.match(r.surfaceStatus(scene.lighting), /bounce unavailable/);
		assert.equal(surfaceDraws(h).at(-1).group.entries.length, 6, 'unavailable bounce uses the direct pipeline');
	} finally {
		r.dispose();
	}
});

test('Surface shader binds shared constants and bounded arrays', () => {
	const code = wgpuSurfaceShader();
	assert.match(code, new RegExp(`array<Plane, ${MAX_LAYERS}>`));
	assert.match(code, new RegExp(`array<Source, ${MAX_LIGHTS + 1}>`));
	assert.match(code, /const SCALE: f32 = 3\.14159/);
	assert.match(code, /D \* F \* G \/ 4\.0/);
	assert.match(code, /fn rimProbe\(pl: Plane, xy: vec2f, center: f32\) -> vec4f/, 'border-distance backlit rim probe reuses the centre alpha');
	assert.match(code, /fn rimProfile\(dist: f32, width: f32\) -> f32/, 'shared border-distance profile');
	assert.match(code, /fn rimShape\(probe: vec4f, L: vec2f\) -> f32/, 'directional backlit rim shape');
	assert.match(code, /let d = f\.carrier\.z/, 'rim reach follows the global width');
	assert.match(code, /coarseLod = min\(pl\.emit\.w \+ log2/, 'band trigger uses one coarse-mip tap');
	assert.match(code, /textureNumLevels\(layers\)/, 'coarse trigger clamps to the available mip chain');
	assert.match(code, /if \(a < 0\.5\)/, 'march stops at the alpha-0.5 border crossing');
	assert.match(code, /rimProfile\(distCss, d \/ px\)/, 'probe distance is converted back to CSS pixels');
	assert.match(code, /const RIM_BOOST: f32 = 4\.5/, 'strong first-edge radiance remains in linear HDR');
	assert.match(code, /rimTint\(albedo\) \* shape/, 'rim radiance is independent of flat transmission');
	assert.doesNotMatch(code, /RIM_OFFSETS|RIM_CONSTANT_WIDTH|RIM_DIRECTIONAL/, 'the old eight-ray ring probe is gone');
	assert.match(code, /mat\.w <= 0\.0 && \(probe\.w <= 0\.0 \|\| probe\.x <= 0\.0\)/, 'opaque materials still receive a valid rim edge');
	assert.match(code, /struct Plane \{ geo: vec4f, mat: vec4f, emit: vec4f, extra: vec4f, srf: vec4f, solid: vec4f \}/);
	assert.match(code, /let rec = solidReceiver\(pl, p\.xy\)/, 'Surface compose evaluates solid bevel receiver');
	assert.match(code, /shadowOcclusion\(P, Ss, own\)/, 'direct rays pass own plane index into height-aware shadow march');
	assert.match(code, /fn brdf\(albedo: vec3f, mat: vec4f, N: vec3f/, 'BRDF accepts a general receiver normal');
	assert.match(code, /const DISK: array<vec2f, 8>/, 'source-disk sample pattern');
	assert.match(code, /f\.sample\.x/, 'sample count drives the disk loop');
	assert.match(code, /f\.sample\.y/, 'softness scales the disk reach');
	assert.doesNotMatch(code, /\bself\b/, 'WGSL reserves self');
	const bounceCode = wgpuSurfaceShader(true);
	assert.match(bounceCode, /var bounce: texture_2d_array<f32>/);
	assert.match(bounceCode, /f\.bounce\.y/, 'indirect strength drives the compose');
	assert.match(bounceCode, /min\(albedo \/ PI \* incoming \* f\.bounce\.y, directDiffuse\)/, 'indirect energy is capped');
	const directCode = wgpuSurfaceBounceShader('direct');
	assert.match(directCode, /let rec = solidReceiver\(pl, q\)/, 'bounce direct diffuse evaluates solid receiver normals');
	const gatherCode = wgpuSurfaceBounceShader('gather');
	assert.match(gatherCode, /var directBounce: texture_2d_array<f32>/);
	assert.match(gatherCode, /textureLoad\(directBounce/, 'gather reads direct-only buffers');
	assert.match(gatherCode, /visibility\(P, Q\)/, 'bounce segments are occluded');
	assert.doesNotMatch(gatherCode, /\btarget\b/, 'WGSL reserves target');
	assert.equal(surfaceUniformBytes(), (SURFACE_HEADER_FLOATS + MAX_LAYERS * SURFACE_PLANE_FLOATS + (MAX_LIGHTS + 1) * SURFACE_SOURCE_FLOATS) * 4);
});

test('normal texture packing preserves RGBA feature caps and accepts square RGB fields', () => {
	const rgba = new Float32Array(16);
	for (let i = 0; i < 4; i++) { rgba[i * 4] = 1; rgba[i * 4 + 1] = -1; rgba[i * 4 + 2] = 2; rgba[i * 4 + 3] = 2.5; }
	const packed = surfaceNormalTextureData(rgba);
	assert.deepEqual(Array.from(packed.slice(0, 4)), [15360, 48128, 16384, 16640]);
	const rgb = new Float32Array(48);
	for (let i = 0; i < 16; i++) { rgb[i * 3] = 1; rgb[i * 3 + 1] = -1; rgb[i * 3 + 2] = 2; }
	const fallback = surfaceNormalTextureData(rgb);
	assert.equal(fallback.length, 64);
	assert.deepEqual(Array.from(fallback.slice(0, 4)), [15360, 48128, 16384, 21504]);
});

test('3D shading field uploads separately from metric SDF and caches until invalidation', async () => {
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas);
	const l = layer(10);
	l.material = { ...defaultMaterial(), thickness: 0.4, edge: 'rounded', edgeWidth: 10 };
	const scene = world([l]);
	const camera = createCamera3d(scene);
	const normalTex = h.calls.textures.filter((t) => t.size[2] === MAX_LAYERS && t.format === 'rgba16float').at(-1);
	const sdfTex = h.calls.textures.find((t) => t.size[2] === MAX_LAYERS && t.format === 'r16float');
	const normalUploads = () => h.calls.uploads.filter((u) => u.dst.texture === normalTex);
	try {
		assert.ok(normalTex, 'shading field has its own filterable RGBA16F array');
		r.render(scene);
		assert.equal(normalUploads().length, 0, 'Surface-only frames do not pay for 3D normals');
		r.render3D(scene, camera);
		assert.equal(normalUploads().length, 1);
		assert.equal(normalUploads()[0].layout.bytesPerRow, TILE * 8);
		assert.equal(normalUploads()[0].data.length, TILE * TILE * 4);
		assert.ok(l.normalField.length === TILE * TILE * 4);
		assert.ok(h.calls.uploads.some((u) => u.dst.texture === sdfTex), 'metric SDF remains a separate upload');
		r.render3D(scene, camera);
		assert.equal(normalUploads().length, 1, 'steady 3D frames reuse the uploaded field');
		l.normalField = null;
		r.render3D(scene, camera);
		assert.equal(normalUploads().length, 2, 'invalidated normals rebuild and upload once');
	} finally {
		r.dispose();
	}
	assert.ok(normalTex.destroyed, 'dispose releases the shading array');
});

test('Surface SDF array uses core r16float and syncs lazily on thin-to-solid and rebuild', async () => {
	const halfDecode = (v) => (v & 32768 ? -1 : 1) * ((v >> 10 & 31) ? 2 ** ((v >> 10 & 31) - 15) * (1 + (v & 1023) / 1024) : 2 ** -14 * (v & 1023) / 1024);
	const samples = new Float32Array([0, 0.01, -0.01, 0.5, -1, 12.25, 64, -64, 120, -200]);
	const packed = surfaceSdfTextureData(samples);
	assert.ok(packed instanceof Uint16Array);
	const expected = [0, 0.01, -0.01, 0.5, -1, 12.25, 64, -64, SURFACE_SDF_LIMIT, -SURFACE_SDF_LIMIT];
	for (let i = 0; i < expected.length; i++) {
		assert.ok(Math.abs(halfDecode(packed[i]) - expected[i]) <= Math.max(1e-4, Math.abs(expected[i]) * 1e-3), `idx ${i}: ${halfDecode(packed[i])} vs ${expected[i]}`);
	}
	const h = gpuHarness();
	const r = await createWgpuRenderer(h.canvas);
	const l = layer(10);
	l.material = { ...defaultMaterial() };
	const scene = world([l]);
	scene.lighting = { ...defaultLighting(), mode: 'surface', depthScale: 2 };
	const sdfTex = h.calls.textures.find((t) => t.size[2] === MAX_LAYERS && t.format === 'r16float');
	const sdfUploads = () => h.calls.uploads.filter((u) => u.dst.texture === sdfTex);
	try {
		assert.ok(sdfTex, 'SDF texture array uses core filterable r16float');
		assert.equal(h.calls.textures.filter((t) => t.format === 'r16snorm').length, 0, 'never uses optional r16snorm');
		r.render(scene);
		assert.equal(sdfUploads().length, 0, 'thin frames never upload an SDF');
		// Toggle solid without marking pix dirty: SDF builds lazily and uploads on the same frame.
		l.material = { ...defaultMaterial(), thickness: 0.4, edge: 'rounded', edgeWidth: 10 };
		r.render(scene);
		assert.equal(sdfUploads().length, 1, 'thin-to-solid uploads SDF immediately');
		assert.equal(sdfUploads()[0].dst.origin.z, 0, 'uploaded to the layer array slot');
		assert.equal(sdfUploads()[0].layout.bytesPerRow, TILE * 2);
		const u = h.calls.writes.filter((w) => w.buffer.size === surfaceUniformBytes()).at(-1).data;
		const p0 = u.slice(SURFACE_HEADER_FLOATS, SURFACE_HEADER_FLOATS + SURFACE_PLANE_FLOATS);
		assert.ok(Math.abs(p0[20] - 0.8) < 1e-6 && p0[21] === 10 && p0[22] === 2 && Math.abs(p0[23] - 1.8) < 1e-6, `packed solid vec4f: ${p0.slice(20, 24)}`);
		r.render(scene);
		assert.equal(sdfUploads().length, 1, 'steady solid frame skips redundant SDF upload');
		l.sdf = null;
		r.render(scene);
		assert.equal(sdfUploads().length, 2, 'cleared SDF triggers rebuild and re-upload');
	} finally {
		r.dispose();
	}
	assert.ok(sdfTex.destroyed, 'dispose releases SDF array');
});
