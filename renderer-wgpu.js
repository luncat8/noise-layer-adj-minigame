// owns: WebGPU device, layer/SDF/shading-field uploads, composition, HDR/SDR presentation and snapshots
// edit for: GPU pipelines, field synchronization, presentation, resize and resource lifecycle

const wgpuCommon = `
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
	var p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
	return vec4f(p[i], 0, 1);
}
fn decode(v: vec3f) -> vec3f {
	return select(pow((v + vec3f(0.055)) / 1.055, vec3f(2.4)), v / 12.92, v <= vec3f(0.04045));
}
fn encode(v: vec3f) -> vec3f {
	return select(1.055 * pow(v, vec3f(1.0 / 2.4)) - vec3f(0.055), v * 12.92, v <= vec3f(0.0031308));
}
`;
const wgpuShaders = {
	present: wgpuCommon + `
struct Settings { exposure: f32, headroom: f32, matchMode: f32, extended: f32, vw: f32, vh: f32, dim: f32, pad1: f32 };
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var emission: texture_2d<f32>;
@group(0) @binding(2) var<uniform> settings: Settings;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	var b = textureLoad(image, vec2i(p.xy), 0).rgb * settings.dim;
	let e = textureLoad(emission, vec2i(p.xy), 0).rgb;
	if (settings.matchMode < 0.5) {
		let center = vec2f(settings.vw, settings.vh) * 0.5;
		let r = distance(p.xy, center) / length(center);
		b *= 1.0 - clamp((r - 0.3) / 0.6, 0.0, 1.0) * 0.3;
	}
	var c = b + e;
	if (settings.matchMode < 0.5) {
		c = max(c * exp2(settings.exposure), vec3f(0));
		let peak = max(c.r, max(c.g, c.b));
		let h = select(1.0, settings.headroom, settings.extended == 1.0);
		c *= inverseSqrt(1.0 + (peak / h) * (peak / h));
	}
	if (settings.extended < 1.5) { c = encode(c); }
	return vec4f(c, 1);
}
`,
	// A zero feather preserves the background and the hard point-light profile.
	emitSource: wgpuCommon + `
struct EmitSrcU { cx: f32, cy: f32, radius: f32, r: f32, g: f32, b: f32, peak: f32, feather: f32 };
@group(0) @binding(0) var<uniform> u: EmitSrcU;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	let d = distance(p.xy, vec2f(u.cx, u.cy));
	let falloff = clamp(1.0 - d / u.radius, 0.0, 1.0);
	let t = falloff * (1.0 + 4.0 * u.feather * (1.0 - falloff));
	let i = t * t * u.peak;
	return vec4f(u.r * i, u.g * i, u.b * i, 1.0);
}
`,
	// Attenuate the carried emission by (1 - alpha*opacity) for this layer, and at the
	// carrier depth add the attached emitter clipped to the carrier's solid pixels.
	emitStep: wgpuCommon + `
struct EmitU {
	pad0: f32, opacity: f32, ox: f32, oy: f32, period: f32,
	isCarrier: f32, emitCx: f32, emitCy: f32, emitRadius: f32,
	emitR: f32, emitG: f32, emitB: f32, peak: f32,
	lod: f32, pad1: f32, pad2: f32
};
@group(0) @binding(0) var previous: texture_2d<f32>;
@group(0) @binding(1) var layer: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> u: EmitU;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	let uv = (p.xy - vec2f(u.ox, u.oy)) / u.period;
	let s = textureSampleLevel(layer, samp, uv, u.lod);
	let a = s.a;
	var e = textureLoad(previous, vec2i(p.xy), 0).rgb;
	e = e * (1.0 - a * u.opacity);
	if (u.isCarrier > 0.5) {
		let delta = (fract((p.xy - vec2f(u.emitCx, u.emitCy)) / u.period + vec2f(0.5)) - vec2f(0.5)) * u.period;
		let d = length(delta);
		let t = clamp(1.0 - d / u.emitRadius, 0.0, 1.0);
		let i = t * t * u.peak;
		e += vec3f(u.emitR, u.emitG, u.emitB) * i * a * u.opacity;
	}
	return vec4f(e, 1.0);
}
@fragment fn punch(@builtin(position) p: vec4f) -> @location(0) vec4f {
	let uv = (p.xy - vec2f(u.ox, u.oy)) / u.period;
	let a = textureSampleLevel(layer, samp, uv, u.lod).a * u.opacity;
	return vec4f(0.0, 0.0, 0.0, a);
}
`,
	emitAdd: wgpuCommon + `
@group(0) @binding(0) var image: texture_2d<f32>;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	return vec4f(textureLoad(image, vec2i(p.xy), 0).rgb, 1.0);
}
`,
	upload: wgpuCommon + `
@group(0) @binding(0) var image: texture_2d<f32>;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	let c = textureLoad(image, vec2i(p.xy), 0);
	return vec4f(c.rgb * c.a, c.a);
}
`,
	mip: wgpuCommon + `
@group(0) @binding(0) var image: texture_2d<f32>;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	let q = vec2i(p.xy) * 2;
	return (textureLoad(image, q, 0) + textureLoad(image, q + vec2i(1, 0), 0)
		+ textureLoad(image, q + vec2i(0, 1), 0) + textureLoad(image, q + vec2i(1, 1), 0)) * 0.25;
}
`,
	compose: wgpuCommon + `
struct ComposeU {
	blend: f32, opacity: f32, ox: f32, oy: f32, period: f32, shadow: f32, fade: f32, lod: f32,
	bgR: f32, bgG: f32, bgB: f32, ambient: f32, rim: f32, band: f32
};
@group(0) @binding(0) var previous: texture_2d<f32>;
@group(0) @binding(1) var layer: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> u: ComposeU;
@group(0) @binding(4) var rimDistance: texture_2d<f32>;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	var dst = textureLoad(previous, vec2i(p.xy), 0).rgb;
	dst = mix(dst, vec3f(u.bgR, u.bgG, u.bgB), u.fade);
	let uv = (p.xy - vec2f(u.ox, u.oy)) / u.period;
	let s = textureSampleLevel(layer, samp, uv, u.lod);
	if (u.blend > 2.5) { return vec4f(dst * (1.0 - s.a * u.shadow * u.opacity), 1); }
	let a = s.a * u.opacity;
	let prem = s.rgb * u.opacity;
	var result: vec3f;
	if (u.blend < 0.5) { result = prem + dst * (1.0 - a); }
	else if (u.blend < 1.5) { result = dst + prem; }
	else { result = dst + prem * (1.0 - clamp(dst, vec3f(0), vec3f(1))); }
	result += prem * u.ambient;
	if (u.rim > 0.0 && s.a > 0.0) {
		let d = textureSampleLevel(rimDistance, samp, uv, 0.0).r;
		if (d > 0.0 && d <= u.band) { result += vec3f(1.0, 0.76, 0.456) * u.rim * s.a; }
	}
	return vec4f(result, 1);
}
`,
	match: wgpuCommon + `
struct MatchU { lx: f32, ly: f32, ux: f32, uy: f32, period: f32, pad0: f32, pad1: f32, pad2: f32 };
@group(0) @binding(0) var lower: texture_2d<f32>;
@group(0) @binding(1) var upper: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> u: MatchU;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	let a = textureSampleLevel(lower, samp, (p.xy - vec2f(u.lx, u.ly)) / u.period, 0.0).r;
	let b = textureSampleLevel(upper, samp, (p.xy - vec2f(u.ux, u.uy)) / u.period, 0.0).r;
	return vec4f(decode(vec3f((a + b) * 0.5)), 1);
}
`,
};

// Above-white linear radiance uses the same final shoulder as the surfaces.
const EMIT_PEAK = 4.0;
const BG_RGB = [1.0, 0.72, 0.42];
const CARRIER_RGB = [1.0, 0.8, 0.5];
const POINT_RGB = [1.0, 0.9, 0.7];
const DIM_FACTOR = 0.2;
// Worst-case draws per frame: layers x (drop shadow + light shadows + layer), layer steps
// plus one projected punch per light-caster pair, and background + every light source.
const COMPOSE_SLOTS = 80;
const EMIT_SLOTS = 64;
const EMIT_SOURCE_SLOTS = 12;

function wgpuMapColor(rgb, exposure, headroom, extended) {
	const c = rgb.map((v) => Math.max(v * Math.pow(2, exposure), 0));
	const peak = Math.max(...c);
	const h = extended ? headroom : 1;
	const scale = 1 / Math.sqrt(1 + (peak / h) ** 2);
	return c.map((v) => {
		const x = v * scale;
		return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
	});
}

function wgpuBlend(dst, prem, a, blend, shadow = 0) {
	if (blend > 2.5) return dst.map((v) => v * (1 - a * shadow));
	if (blend < 0.5) return dst.map((v, i) => prem[i] + v * (1 - a));
	if (blend < 1.5) return dst.map((v, i) => v + prem[i]);
	return dst.map((v, i) => v + prem[i] * (1 - Math.min(1, Math.max(0, v))));
}

async function createWgpuRenderer(canvas, onLost, options = {}) {
	if (typeof navigator === 'undefined' || !navigator.gpu || (typeof isSecureContext !== 'undefined' && !isSecureContext)) return null;
	const tileSize = typeof TILE === 'undefined' ? 1024 : TILE;
	const span = typeof SPAN === 'undefined' ? 512 : SPAN;
	const mipLevels = Math.log2(tileSize) + 1;
	let device, context, media, mediaChange;
	let disposed = false, lost = false;
	let width = 0, height = 0, bgHex = null;
	let targets = [], targetViews = [], presentGroups = [];
	let emitTargets = [], emitViews = [];
	let pointTarget = null, pointView = null, pointGroup = null;
	let layerStage, mipStage, layerArray, sdfArray, sdfArrayView, sdfSampler, sdfScratch = null, normalArray, normalArrayView, normalScratch = null, settingsBuffer, composeBuffer, matchBuffer, emitSourceBuffer, emitBuffer, surfaceBuffer, surfacePass, bouncePass, wgpu3dPass;
	let bounceTargets = null, bounceViews = null, bounceWidth = 0, bounceHeight = 0;
	let bounceAvailable = true;
	let matchLower, matchUpper, matchGroup, matchSize = 0, lowerBytes, upperBytes;
	const layers = new Map();
	const freeSlots = [];
	for (let slot = MAX_LAYERS - 1; slot >= 0; slot--) freeSlots.push(slot);
	const snapshots = new Set();
	const settings = new Float32Array(8);
	const matchU = new Float32Array(8);
	const bg = new Float32Array(3);
	const render3dOptions = { width: 0, height: 0, dpr: 1, msaa: false, wireframe: false, clear: bg };
	const emitSourceData = new Float32Array(8);
	const scratchLights = new Array(MAX_LIGHTS + 1).fill(null);
	const shadowScratch = { dx: 0, dy: 0 };
	let lightCount = 0, readE = 0, eSlot = 0, emitSlot = 0;
	const carrierScratch = {}, backgroundScratch = {};
	const noLighting = { dim: false, background: false, deep: false };
	const resources = [];
	const own = (resource) => { resources.push(resource); return resource; };
	const clearMatch = () => {
		if (matchLower) matchLower.destroy();
		if (matchUpper) matchUpper.destroy();
		matchLower = matchUpper = matchGroup = lowerBytes = upperBytes = null;
		matchSize = 0;
	};
	const releaseBounce = () => {
		if (bounceTargets) bounceTargets.forEach((t) => t.destroy());
		if (surfacePass) surfacePass.setBounceView(null);
		bounceTargets = bounceViews = null;
		bounceWidth = bounceHeight = 0;
	};
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		if (media && mediaChange) media.removeEventListener('change', mediaChange);
		layers.clear();
		if (wgpu3dPass) wgpu3dPass.dispose();
		sdfScratch = null;
		normalScratch = null;
		clearMatch();
		releaseBounce();
		targets.forEach((t) => t.destroy());
		emitTargets.forEach((t) => t.destroy());
		if (pointTarget) pointTarget.destroy();
		snapshots.forEach((r) => r.destroy());
		resources.forEach((r) => r.destroy());
		if (context) context.unconfigure();
		if (device) device.destroy();
	};
	const scoped = async (work) => {
		device.pushErrorScope('validation');
		let result, failure;
		try { result = await work(); } catch (err) { failure = err; }
		const error = await device.popErrorScope();
		if (failure || error) throw failure || error;
		return result;
	};
	try {
		const adapter = await navigator.gpu.requestAdapter();
		if (!adapter) return null;
		device = await adapter.requestDevice();
		bounceAvailable = device.limits.maxTextureArrayLayers >= MAX_LAYERS + 1 && device.limits.maxSampledTexturesPerShaderStage >= 3;
		const fail = (info) => {
			if (disposed || lost) return;
			lost = true;
			if (onLost) onLost(info);
		};
		device.lost.then(fail);
		device.addEventListener('uncapturederror', (event) => fail(event.error));
		context = canvas.getContext('webgpu');
		if (!context) throw Error('WebGPU canvas unavailable');
		const configure = async (format, extended) => scoped(() => {
			const config = { device, format, alphaMode: 'opaque', colorSpace: 'srgb' };
			if (extended) config.toneMapping = { mode: 'extended' };
			context.configure(config);
			if (!context.getConfiguration) return;
			const actual = context.getConfiguration();
			if (!actual || actual.format !== format || (extended && actual.toneMapping?.mode !== 'extended')) throw Error('Canvas configuration not supported');
		});
		let extended = true, format = 'rgba16float';
		try { await configure(format, true); } catch (_) {
			extended = false;
			format = navigator.gpu.getPreferredCanvasFormat();
			await configure(format, false);
		}
		const uniformStride = Math.max(256, device.limits.minUniformBufferOffsetAlignment);
		const composeData = new Float32Array(uniformStride / 4 * COMPOSE_SLOTS);
		const emitData = new Float32Array(uniformStride / 4 * EMIT_SLOTS);
		const dynamicOffset = [0];
		const composeLayout = device.createBindGroupLayout({ entries: [
			{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
			{ binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 64 } },
			{ binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: {} },
		] });
		const emitLayout = device.createBindGroupLayout({ entries: [
			{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
			{ binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 64 } },
		] });
		const emitSourceLayout = device.createBindGroupLayout({ entries: [
			{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 32 } },
		] });
		const makeGroup = (pipeline, entries) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries });
		const makeTexture = (w, h, texFormat, usage, count = 1) => device.createTexture({ size: [w, h], format: texFormat, usage, mipLevelCount: count });
		const makeBuffer = (size) => own(device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
		const textureUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
		const pipelines = await scoped(async () => {
			const result = {};
			let emitShader;
			for (const name of Object.keys(wgpuShaders)) {
				const shader = device.createShaderModule({ code: wgpuShaders[name] });
				if (name === 'emitStep') emitShader = shader;
				const bindings = name === 'compose' ? composeLayout : name === 'emitStep' ? emitLayout : name === 'emitSource' ? emitSourceLayout : null;
				const layout = bindings ? device.createPipelineLayout({ bindGroupLayouts: [bindings] }) : 'auto';
				const target = { format: name === 'present' ? format : 'rgba16float' };
				// Point/background radials accumulate additively into the live emission target.
				if (name === 'emitSource' || name === 'emitAdd') target.blend = { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } };
				result[name] = await device.createRenderPipelineAsync({
					layout,
					vertex: { module: shader, entryPoint: 'vertex' },
					fragment: { module: shader, entryPoint: 'fragment', targets: [target] },
					primitive: { topology: 'triangle-list' },
				});
			}
			result.emitPunch = await device.createRenderPipelineAsync({
				layout: device.createPipelineLayout({ bindGroupLayouts: [emitLayout] }),
				vertex: { module: emitShader, entryPoint: 'vertex' },
				fragment: { module: emitShader, entryPoint: 'punch', targets: [{
					format: 'rgba16float',
					blend: { color: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' } },
				}] },
				primitive: { topology: 'triangle-list' },
			});
			return result;
		});
		await scoped(() => {
			settingsBuffer = makeBuffer(32);
			composeBuffer = makeBuffer(composeData.byteLength);
			matchBuffer = makeBuffer(32);
			emitSourceBuffer = makeBuffer(EMIT_SOURCE_SLOTS * uniformStride);
			emitBuffer = makeBuffer(emitData.byteLength);
			surfaceBuffer = makeBuffer(surfaceUniformBytes());
			// One bounded array holds every layer: Emission binds per-slot 2D views, Surface traces the whole array.
			layerArray = own(device.createTexture({ size: [tileSize, tileSize, MAX_LAYERS], format: 'rgba16float', usage: textureUsage, mipLevelCount: mipLevels }));
			// Metric distance stays r16float; RGBA stores smooth normal.xy plus the normal-only profile distance.
			sdfArray = own(device.createTexture({ size: [tileSize, tileSize, MAX_LAYERS], format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
			normalArray = own(device.createTexture({ size: [tileSize, tileSize, MAX_LAYERS], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
			layerStage = own(makeTexture(tileSize, tileSize, 'rgba8unorm-srgb', textureUsage));
			mipStage = own(makeTexture(tileSize, tileSize, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC, mipLevels));
		});
		const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
		sdfArrayView = sdfArray.createView({ dimension: '2d-array' });
		normalArrayView = normalArray.createView({ dimension: '2d-array' });
		sdfSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
		let has3D = false;
		try {
			wgpu3dPass = await scoped(() => createWgpu3dPass({
				device, layerArrayView: layerArray.createView({ dimension: '2d-array' }), sampler, sdfArrayView, sdfSampler, normalArrayView,
				slotOf: (l) => layers.get(l)?.slot ?? 0,
			}));
			has3D = Boolean(wgpu3dPass);
		} catch (error) {
			// A 3D-only pipeline failure must not drop the whole Surface renderer to CPU.
			wgpu3dPass = null;
			if (options.onSetupError) options.onSetupError(error, '3d');
		}
		const uploadGroup = makeGroup(pipelines.upload, [{ binding: 0, resource: layerStage.createView() }]);
		const emitSourceGroup = makeGroup(pipelines.emitSource, [{ binding: 0, resource: { buffer: emitSourceBuffer, size: 32 } }]);
		const lodOf = (period) => Math.min(mipLevels - 1, Math.max(0, Math.log2(tileSize / period)));
		const mipViews = [];
		for (let level = 0; level < mipLevels; level++) mipViews.push(mipStage.createView({ baseMipLevel: level, mipLevelCount: 1 }));
		media = typeof window.matchMedia === 'function' ? window.matchMedia('(dynamic-range: high)') : null;
		const override = Number(options.headroom);
		const hasOverride = options.headroom !== undefined && Number.isFinite(override);
		let headroom = hasOverride ? Math.max(1, Math.min(4, override)) : media?.matches ? 4 : 1;
		mediaChange = () => {
			if (!hasOverride) headroom = media.matches ? 4 : 1;
			if (options.onDisplayChange) options.onDisplayChange();
		};
		if (media) media.addEventListener('change', mediaChange);
		settings[0] = Number.isFinite(options.exposure) ? Math.max(-16, Math.min(16, options.exposure)) : 0;
		settings[3] = extended ? 1 : format.endsWith('-srgb') ? 2 : 0;
		const attachment = { view: null, loadOp: 'load', storeOp: 'store', clearValue: [0, 0, 0, 1] };
		const passDescriptor = { colorAttachments: [attachment] };
		const draw = (encoder, view, pipeline, group, offset) => {
			attachment.view = view;
			attachment.loadOp = 'load';
			const pass = encoder.beginRenderPass(passDescriptor);
			pass.setPipeline(pipeline);
			if (offset === undefined) pass.setBindGroup(0, group);
			else { dynamicOffset[0] = offset; pass.setBindGroup(0, group, dynamicOffset); }
			pass.draw(3);
			pass.end();
		};
		// Explicit clears own the loadOp; every other pass loads so additive draws accumulate.
		const clearPass = (encoder, view, r, g, b) => {
			attachment.view = view;
			attachment.loadOp = 'clear';
			attachment.clearValue[0] = r;
			attachment.clearValue[1] = g;
			attachment.clearValue[2] = b;
			encoder.beginRenderPass(passDescriptor).end();
		};
		surfacePass = await scoped(() => createWgpuSurfacePass({
			device, makeGroup, surfaceBuffer, draw,
			layerArrayView: layerArray.createView({ dimension: '2d-array' }),
			sampler, sdfArrayView, sdfSampler, normalArrayView, slotOf: (l) => layers.get(l).slot, lodOf,
		}));
		bouncePass = await scoped(() => createWgpuBouncePass({
			device, makeGroup, makeBuffer, surfaceBuffer, uniformStride, draw,
			layerArrayView: layerArray.createView({ dimension: '2d-array' }), sampler,
			sdfArrayView, sdfSampler, normalArrayView,
		}));
		const rebuildLayerGroups = (entry) => {
			entry.groups = targetViews.map((view) => makeGroup(pipelines.compose, [
				{ binding: 0, resource: view }, { binding: 1, resource: entry.view },
				{ binding: 2, resource: sampler }, { binding: 3, resource: { buffer: composeBuffer, size: 64 } },
				{ binding: 4, resource: entry.sdfView },
			]));
			entry.emitGroups = emitViews.map((view) => makeGroup(pipelines.emitStep, [
				{ binding: 0, resource: view }, { binding: 1, resource: entry.view },
				{ binding: 2, resource: sampler }, { binding: 3, resource: { buffer: emitBuffer, size: 64 } },
			]));
		};
		const resize = () => {
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			const pw = Math.max(1, Math.round(canvas.clientWidth * dpr));
			const ph = Math.max(1, Math.round(canvas.clientHeight * dpr));
			if (pw === width && ph === height) return dpr;
			width = canvas.width = pw;
			height = canvas.height = ph;
			targets.forEach((t) => t.destroy());
			emitTargets.forEach((t) => t.destroy());
			releaseBounce();
			if (pointTarget) pointTarget.destroy();
			pointTarget = pointView = pointGroup = null;
			targets = [makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING), makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING)];
			targetViews = targets.map((t) => t.createView());
			emitTargets = [makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING), makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING)];
			emitViews = emitTargets.map((t) => t.createView());
			presentGroups = [];
			for (let b = 0; b < 2; b++) for (let e2 = 0; e2 < 2; e2++) {
				presentGroups.push(makeGroup(pipelines.present, [
					{ binding: 0, resource: targetViews[b] }, { binding: 1, resource: emitViews[e2] },
					{ binding: 2, resource: { buffer: settingsBuffer } },
				]));
			}
			settings[4] = pw;
			settings[5] = ph;
			layers.forEach(rebuildLayerGroups);
			return dpr;
		};
		const uploadLayer = (l) => {
			let entry = layers.get(l);
			if (!entry) {
				const slot = freeSlots.pop();
				const slotView = (level, count) => layerArray.createView({ dimension: '2d', baseArrayLayer: slot, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: count });
				const sdfView = sdfArray.createView({ dimension: '2d', baseArrayLayer: slot, arrayLayerCount: 1 });
				entry = { slot, sdfView, view: slotView(0, mipLevels), groups: null, mips: [], sdf: null, normals: null };
				for (let level = 0; level < mipLevels - 1; level++) entry.mips.push(makeGroup(pipelines.mip, [{ binding: 0, resource: slotView(level, 1) }]));
				layers.set(l, entry);
				rebuildLayerGroups(entry);
			}
			entry.sdf = null;
			entry.normals = null;
			l.lightAnchor = lightAnchorFor(l.pix, tileSize, l.lightAnchor);
			device.queue.writeTexture({ texture: layerStage }, l.pix, { bytesPerRow: tileSize * 4 }, [tileSize, tileSize]);
			const encoder = device.createCommandEncoder();
			// Separate staging avoids sampling the texture being rendered into.
			for (let level = 0; level < mipLevels; level++) {
				draw(encoder, mipViews[level], level ? pipelines.mip : pipelines.upload, level ? entry.mips[level - 1] : uploadGroup);
				encoder.copyTextureToTexture({ texture: mipStage, mipLevel: level }, { texture: layerArray, mipLevel: level, origin: { x: 0, y: 0, z: entry.slot } }, [tileSize >> level, tileSize >> level]);
			}
			device.queue.submit([encoder.finish()]);
			l.dirty = false;
			return entry;
		};
		const updateBackground = (hex) => {
			if (bgHex === hex) return;
			bgHex = hex;
			const n = parseInt(hex.slice(1), 16);
			for (let i = 0; i < 3; i++) {
				const v = ((n >> (16 - i * 8)) & 255) / 255;
				bg[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
			}
		};
		const setCompose = (slot, l, blend, fade, shadow, dpr, dx, dy, lighting, rimLight = 0) => {
			const i = slot * uniformStride / 4;
			composeData[i] = blend;
			composeData[i + 1] = l.opacity;
			composeData[i + 2] = (l.ox + dx) * dpr;
			composeData[i + 3] = (l.oy + dy) * dpr;
			composeData[i + 4] = span * l.scale * dpr;
			composeData[i + 5] = shadow;
			composeData[i + 6] = fade;
			composeData[i + 7] = lodOf(span * l.scale * dpr);
			composeData[i + 8] = bg[0]; composeData[i + 9] = bg[1]; composeData[i + 10] = bg[2];
			composeData[i + 11] = lighting?.ambient ?? 0;
			const rim = Math.min(1, (l.material?.rim ?? 0) * rimLight * l.opacity);
			composeData[i + 12] = rim;
			composeData[i + 13] = rim > 0 ? emissionRimBand(lighting.rimWidth, l.scale) : 0;
			if (rim > 0) syncLayerSdf(layers.get(l), surfaceLayerSdf(l));
		};
		let lastIndex = 0, lastMatch = false, hasFrame = false, snapshotBusy = false;
		let snapshotPipeline = null;
		const present = (encoder, index, match) => {
			lastIndex = index; lastMatch = match; hasFrame = true;
			settings[1] = headroom;
			settings[2] = match ? 1 : 0;
			device.queue.writeBuffer(settingsBuffer, 0, settings);
			draw(encoder, context.getCurrentTexture().createView(), pipelines.present, presentGroups[index]);
			device.queue.submit([encoder.finish()]);
		};
		// Emission accumulators start black every frame so a lights-off scene (and the
		// match view) never shows stale light left over from a previous playground frame.
		const clearEmission = (encoder) => {
			for (const v of emitViews) clearPass(encoder, v, 0, 0, 0);
		};
		// Project each source in isolation; additive merge preserves every other emitter.
		const insertPointLight = (encoder, light, world, projected, dpr) => {
			if (projected) {
				if (!pointTarget) {
					pointTarget = makeTexture(width, height, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
					pointView = pointTarget.createView();
					pointGroup = makeGroup(pipelines.emitAdd, [{ binding: 0, resource: pointView }]);
				}
				clearPass(encoder, pointView, 0, 0, 0);
			}
			emitSourceData[0] = light.x * width;
			emitSourceData[1] = light.y * height;
			emitSourceData[2] = (light.radius ?? DEFAULT_LIGHT_RADIUS) * Math.min(width, height);
			emitSourceData[3] = POINT_RGB[0];
			emitSourceData[4] = POINT_RGB[1];
			emitSourceData[5] = POINT_RGB[2];
			emitSourceData[6] = EMIT_PEAK * light.i;
			emitSourceData[7] = emissionFeather(world.lighting?.softness);
			device.queue.writeBuffer(emitSourceBuffer, emitSlot * uniformStride, emitSourceData);
			draw(encoder, projected ? pointView : emitViews[readE], pipelines.emitSource, emitSourceGroup, emitSlot * uniformStride);
			emitSlot++;
			if (!projected) return;
			for (let i = world.layers.length - 1; i >= 0; i--) {
				const caster = world.layers[i];
				if (!caster.visible) continue;
				const f = lightPunchFactor(world, light, i);
				if (!f) continue;
				const entry = layers.get(caster);
				if (!entry) continue;
				const period = span * caster.scale * dpr * f;
				const o = eSlot * uniformStride / 4;
				emitData[o] = 0;
				emitData[o + 1] = caster.opacity;
				emitData[o + 2] = f * caster.ox * dpr + (1 - f) * light.x * width;
				emitData[o + 3] = f * caster.oy * dpr + (1 - f) * light.y * height;
				emitData[o + 4] = period;
				emitData[o + 5] = 0;
				emitData[o + 13] = lodOf(period);
				draw(encoder, pointView, pipelines.emitPunch, entry.emitGroups[readE], eSlot * uniformStride);
				eSlot++;
			}
			draw(encoder, emitViews[readE], pipelines.emitAdd, pointGroup);
		};
		const ensureBounce = () => {
			if (!bounceAvailable) return false;
			const bw = Math.max(1, Math.ceil(width / SURFACE_BOUNCE_STEP));
			const bh = Math.max(1, Math.ceil(height / SURFACE_BOUNCE_STEP));
			if (bounceTargets && bw === bounceWidth && bh === bounceHeight) return true;
			releaseBounce();
			try {
				const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
				bounceTargets = [0, 1].map(() => device.createTexture({ size: [bw, bh, MAX_LAYERS + 1], format: 'rgba16float', usage }));
				bounceViews = bounceTargets.map((t) => t.createView({ dimension: '2d-array' }));
				const directViews = [], gatherViews = [];
				for (let i = 0; i <= MAX_LAYERS; i++) {
					directViews.push(bounceTargets[0].createView({ baseArrayLayer: i, arrayLayerCount: 1 }));
					gatherViews.push(bounceTargets[1].createView({ baseArrayLayer: i, arrayLayerCount: 1 }));
				}
				bouncePass.setViews(directViews, gatherViews, bounceViews[0]);
				surfacePass.setBounceView(bounceViews[1]);
				bounceWidth = bw; bounceHeight = bh;
				return true;
			} catch (_) {
				bounceAvailable = false;
				releaseBounce();
				return false;
			}
		};
		const syncLayerSdf = (entry, sdf) => {
			if (entry.sdf === sdf) return;
			if (!sdfScratch) sdfScratch = new Uint16Array(tileSize * tileSize);
			surfaceSdfTextureData(sdf, sdfScratch);
			device.queue.writeTexture({ texture: sdfArray, origin: { x: 0, y: 0, z: entry.slot } }, sdfScratch, { bytesPerRow: tileSize * 2 }, [tileSize, tileSize]);
			entry.sdf = sdf;
		};
		// Sync lazily built fields after the frame owner has requested them, so first-use and pixel edits upload together.
		const syncSdf = (world, includeNormals = false) => {
			for (let i = 0; i < world.layers.length; i++) {
				const l = world.layers[i];
				if (!l.visible) continue;
				const entry = layers.get(l);
				if (!entry) continue;
				if (l.sdf) syncLayerSdf(entry, l.sdf);
				if (includeNormals && l.normalField && entry.normals !== l.normalField) {
					if (!normalScratch) normalScratch = new Uint16Array(tileSize * tileSize * 4);
					surfaceNormalTextureData(l.normalField, normalScratch);
					device.queue.writeTexture({ texture: normalArray, origin: { x: 0, y: 0, z: entry.slot } }, normalScratch, { bytesPerRow: tileSize * 8 }, [tileSize, tileSize]);
					entry.normals = l.normalField;
				}
			}
		};
		// Surface writes only the image target; the cleared emission targets present as zero.
		const renderSurface = (encoder, world, dpr) => {
			lightCount = gatherLights(world, scratchLights);
			const bounceCount = surfacePass.update(world, width / dpr, height / dpr, dpr, scratchLights, lightCount);
			syncSdf(world, true);
			if (!bounceCount) releaseBounce();
			else if (ensureBounce()) bouncePass.render(encoder, bounceCount);
			surfacePass.render(encoder, targetViews[0]);
			settings[6] = 1.0;
			present(encoder, 0, false);
		};
		// Surface and 3D compute their lights from world state every frame; the emission
		// composite still reads gathered light records, so it keeps its prepass.
		const uploadWorld = (world) => {
			for (const [l, entry] of layers) {
				if (world.layers.includes(l)) continue;
				freeSlots.push(entry.slot);
				layers.delete(l);
			}
			for (const l of world.layers) if (l.visible && (l.dirty || !layers.has(l))) uploadLayer(l);
		};
		const render = (world) => {
			if (disposed || lost) return;
			const dpr = resize();
			uploadWorld(world);
			updateBackground(world.bg);
			const encoder = device.createCommandEncoder();
			const surface = world.lighting?.mode === 'surface';
			if (!surface) lightCount = gatherLights(world, scratchLights);
			clearEmission(encoder);
			if (surface) { renderSurface(encoder, world, dpr); return; }
			clearPass(encoder, targetViews[0], bg[0], bg[1], bg[2]);
			let read = 0, slot = 0, drawn = 0;
			const cw = width / dpr, ch = height / dpr;
			const shadowMode = world.lightShadow ?? 'offset';
			const L = world.lighting || noLighting;
			const rimLight = emissionRimLight(L, scratchLights, lightCount);
			for (let i = world.layers.length - 1; i >= 0; i--) {
				const l = world.layers[i];
				if (!l.visible) continue;
				const entry = layers.get(l);
				let fade = drawn++ ? world.fade : 0;
				if (l.blend === 'normal' && world.shadow > 0) {
					setCompose(slot, l, 3, fade, world.shadow, dpr, 7, 11);
					draw(encoder, targetViews[1 - read], pipelines.compose, entry.groups[read], slot++ * uniformStride);
					read = 1 - read;
					fade = 0;
				}
				if (shadowMode === 'offset' && l.blend === 'normal') {
					for (let k = 0; k < lightCount; k++) {
						const strength = lightShadowVec(world, scratchLights[k], i, cw, ch, shadowScratch);
						if (!strength) continue;
						setCompose(slot, l, 3, fade, strength, dpr, shadowScratch.dx, shadowScratch.dy);
						draw(encoder, targetViews[1 - read], pipelines.compose, entry.groups[read], slot++ * uniformStride);
						read = 1 - read;
						fade = 0;
					}
				}
				setCompose(slot, l, l.blend === 'add' ? 1 : l.blend === 'screen' ? 2 : 0, fade, 0, dpr, 0, 0, L, rimLight);
				draw(encoder, targetViews[1 - read], pipelines.compose, entry.groups[read], slot++ * uniformStride);
				read = 1 - read;
			}
			// Distinct aligned slots keep later queue writes from changing earlier draws.
			if (slot) device.queue.writeBuffer(composeBuffer, 0, composeData, 0, slot * uniformStride / 4);
			const active = L.background || L.deep || lightCount > 0;
			readE = 0;
			eSlot = 0;
			emitSlot = 0;
			if (active) {
				const carrier = pickCarrier(world, carrierScratch);
				const carrierIndex = carrier ? carrier.index : -1;
				if (L.background) {
					const s = backgroundSource(width, height, backgroundScratch);
					emitSourceData[0] = s.cx; emitSourceData[1] = s.cy; emitSourceData[2] = s.radius;
					emitSourceData[3] = BG_RGB[0]; emitSourceData[4] = BG_RGB[1]; emitSourceData[5] = BG_RGB[2];
					emitSourceData[6] = EMIT_PEAK;
					emitSourceData[7] = 0;
					device.queue.writeBuffer(emitSourceBuffer, 0, emitSourceData);
					draw(encoder, emitViews[0], pipelines.emitSource, emitSourceGroup, 0);
					emitSlot = 1;
				}
				const projected = shadowMode === 'projected';
				let ptr = 0;
				for (let i = world.layers.length - 1; i >= 0; i--) {
					const l = world.layers[i];
					if (!l.visible) continue;
					const entry = layers.get(l);
					if (!entry) continue;
					// Lights enter just before the first layer standing in front of them.
					while (ptr < lightCount && scratchLights[ptr].z > i + 0.5) {
						insertPointLight(encoder, scratchLights[ptr], world, projected, dpr);
						ptr++;
					}
					const isCarrier = (i === carrierIndex && L.deep) ? 1 : 0;
					const period = span * l.scale * dpr;
					const anchor = l.lightAnchor;
					const o = eSlot * uniformStride / 4;
					emitData[o] = 0;
					emitData[o + 1] = l.opacity;
					emitData[o + 2] = l.ox * dpr;
					emitData[o + 3] = l.oy * dpr;
					emitData[o + 4] = span * l.scale * dpr;
					emitData[o + 5] = isCarrier;
					emitData[o + 6] = (l.ox * dpr + anchor[0] * period);
					emitData[o + 7] = (l.oy * dpr + anchor[1] * period);
					emitData[o + 8] = period * 0.35;
					emitData[o + 9] = CARRIER_RGB[0];
					emitData[o + 10] = CARRIER_RGB[1];
					emitData[o + 11] = CARRIER_RGB[2];
					emitData[o + 12] = EMIT_PEAK;
					emitData[o + 13] = lodOf(period);
					draw(encoder, emitViews[1 - readE], pipelines.emitStep, entry.emitGroups[readE], eSlot * uniformStride);
					readE = 1 - readE;
					eSlot++;
				}
				while (ptr < lightCount) {
					insertPointLight(encoder, scratchLights[ptr], world, projected, dpr);
					ptr++;
				}
				if (eSlot) device.queue.writeBuffer(emitBuffer, 0, emitData, 0, eSlot * uniformStride / 4);
			}
			settings[6] = L.dim ? DIM_FACTOR : 1.0;
			present(encoder, read * 2 + readE, false);
		};
		const render3D = (world, camera, options) => {
			if (disposed || lost || !wgpu3dPass) return;
			const dpr = resize();
			uploadWorld(world);
			updateBackground(world.bg);
			// The slab march and rim read metric distance; solid shading reads the separate contour-normal field.
			for (const l of world.layers) if (l.visible) {
				surfaceLayerSdf(l);
				if (l.material?.thickness > 0) surfaceLayerNormals(l);
			}
			syncSdf(world, true);
			const encoder = device.createCommandEncoder();
			clearEmission(encoder);
			render3dOptions.width = width;
			render3dOptions.height = height;
			render3dOptions.dpr = dpr;
			render3dOptions.msaa = Boolean(options?.msaa);
			render3dOptions.wireframe = Boolean(options?.wireframe);
			wgpu3dPass.render(encoder, targetViews[0], world, camera, render3dOptions);
			settings[6] = world.lighting?.dim ? DIM_FACTOR : 1;
			present(encoder, 0, false);
		};
		const refreshMatch = (s) => {
			if (disposed || lost) return;
			if (!s && typeof matchScene !== 'undefined') s = matchScene;
			if (!s?.generated || !s.lower || !s.upper) { clearMatch(); return; }
			if (matchSize !== s.size) {
				clearMatch();
				matchLower = makeTexture(s.size, s.size, 'r8unorm', textureUsage);
				matchUpper = makeTexture(s.size, s.size, 'r8unorm', textureUsage);
				matchSize = s.size;
				matchGroup = makeGroup(pipelines.match, [
					{ binding: 0, resource: matchLower.createView() }, { binding: 1, resource: matchUpper.createView() },
					{ binding: 2, resource: sampler }, { binding: 3, resource: { buffer: matchBuffer } },
				]);
			}
			device.queue.writeTexture({ texture: matchLower }, s.lower, { bytesPerRow: s.size }, [s.size, s.size]);
			device.queue.writeTexture({ texture: matchUpper }, s.upper, { bytesPerRow: s.size }, [s.size, s.size]);
			lowerBytes = s.lower; upperBytes = s.upper;
		};
		const renderMatch = (s) => {
			if (disposed || lost) return;
			const dpr = resize();
			if (s.lower !== lowerBytes || s.upper !== upperBytes || s.size !== matchSize) refreshMatch(s);
			const encoder = device.createCommandEncoder();
			clearEmission(encoder);
			if (matchGroup) {
				matchU[0] = s.lx * dpr; matchU[1] = s.ly * dpr;
				matchU[2] = s.ux * dpr; matchU[3] = s.uy * dpr; matchU[4] = s.size * dpr;
				device.queue.writeBuffer(matchBuffer, 0, matchU);
				draw(encoder, targetViews[0], pipelines.match, matchGroup);
			} else {
				clearPass(encoder, targetViews[0], 0, 0, 0);
			}
			settings[6] = 1.0;
			present(encoder, 0, true);
		};
		const snapshot = async () => {
			if (disposed || lost) throw Error('WebGPU device unavailable; try again after CPU fallback.');
			if (!hasFrame || snapshotBusy) throw Error('No frame available or a snapshot is already running.');
			if (width > 8192 || height > 8192 || width * height > 8388608) throw Error('Snapshot exceeds the 8 megapixel limit; reduce the window size.');
			snapshotBusy = true;
			const w = width, h = height;
			const row = Math.ceil(w * 4 / 256) * 256;
			let texture, buffer, uniform;
			try {
				return await scoped(async () => {
					if (!snapshotPipeline) {
						const shader = device.createShaderModule({ code: wgpuShaders.present });
						snapshotPipeline = device.createRenderPipeline({
							layout: 'auto', vertex: { module: shader, entryPoint: 'vertex' },
							fragment: { module: shader, entryPoint: 'fragment', targets: [{ format: 'rgba8unorm' }] },
							primitive: { topology: 'triangle-list' },
						});
					}
					texture = makeTexture(w, h, 'rgba8unorm', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC);
					buffer = device.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
					uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
					for (const resource of [texture, buffer, uniform]) snapshots.add(resource);
					const values = new Float32Array([settings[0], 1, lastMatch ? 1 : 0, 0, w, h, settings[6], 0]);
					device.queue.writeBuffer(uniform, 0, values);
					const group = makeGroup(snapshotPipeline, [
						{ binding: 0, resource: targetViews[Math.floor(lastIndex / 2)] },
						{ binding: 1, resource: emitViews[lastIndex % 2] }, { binding: 2, resource: { buffer: uniform } },
					]);
					const encoder = device.createCommandEncoder();
					draw(encoder, texture.createView(), snapshotPipeline, group);
					encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row, rowsPerImage: h }, [w, h]);
					// Submit before yielding: later animation, resize or scene swaps cannot change this pose.
					device.queue.submit([encoder.finish()]);
					await buffer.mapAsync(GPUMapMode.READ);
					if (disposed || lost) throw Error('WebGPU device lost during snapshot; try again.');
					const mapped = new Uint8Array(buffer.getMappedRange());
					const pixels = new Uint8ClampedArray(w * h * 4);
					for (let y = 0; y < h; y++) pixels.set(mapped.subarray(y * row, y * row + w * 4), y * w * 4);
					const result = document.createElement('canvas');
					result.width = w; result.height = h;
					result.getContext('2d').putImageData(new ImageData(pixels, w, h), 0, 0);
					return result;
				});
			} finally {
				if (buffer) buffer.unmap();
				for (const resource of [texture, buffer, uniform]) {
					if (!resource) continue;
					resource.destroy();
					snapshots.delete(resource);
				}
				snapshotBusy = false;
			}
		};

		if (lost) throw Error('Device lost during setup');
		return {
			render, render3D, renderMatch, refreshMatch, dispose, snapshot,
			has3D,
			wordMask: (size, word) => wordMask(size, word),
			get presentation() { return extended ? 'hdr' : 'sdr'; },
			get displayHint() { return Boolean(media?.matches); },
			get headroom() { return headroom; },
			get canSnapshot() { return true; },
			surfaceStatus: (L) => 'WebGPU · full resolution · ' + surfaceShadowLabel(L) + ' · ' + surfaceBounceLabel(L, bounceAvailable),
		};
	} catch (error) {
		dispose();
		if (options.onSetupError) options.onSetupError(error, 'renderer');
		return null;
	}
}

if (typeof module !== 'undefined') module.exports = { createWgpuRenderer, wgpuMapColor, wgpuBlend, wgpuShaders, wgpuCommon, COMPOSE_SLOTS, EMIT_SLOTS };
