// owns: WebGPU device, layer uploads, playground/match composition, HDR/SDR presentation and SDR snapshots
// edit for: GPU pipelines, presentation, resize and resource lifecycle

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
struct Settings { exposure: f32, headroom: f32, matchMode: f32, extended: f32, vw: f32, vh: f32 };
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var emission: texture_2d<f32>;
@group(0) @binding(2) var<uniform> settings: Settings;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	var b = textureLoad(image, vec2i(p.xy), 0).rgb;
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
	// One lamp: radial falloff in screen space, optionally repeating with the
	// carrier's period. Colour is linear radiance already scaled by the peak.
	glow: wgpuCommon + `
struct GlowU { lx: f32, ly: f32, period: f32, wrap: f32, radius: f32, r: f32, g: f32, b: f32 };
@group(0) @binding(0) var<uniform> u: GlowU;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	var delta = p.xy - vec2f(u.lx, u.ly);
	if (u.wrap > 0.5) {
		delta = (fract(delta / u.period + vec2f(0.5)) - vec2f(0.5)) * u.period;
	}
	let t = clamp(1.0 - length(delta) / u.radius, 0.0, 1.0);
	let i = t * t;
	return vec4f(u.r * i, u.g * i, u.b * i, 1.0);
}
`,
	// Attenuate one lamp by every layer in front of it: same-pixel transmission
	// (1 - a) plus the lamp ray crossing the layer at the projected position,
	// which is what casts the silhouette shadow away from the lamp.
	occlude: wgpuCommon + `
struct OcclU { ox: f32, oy: f32, period: f32, opacity: f32, lx: f32, ly: f32, ratio: f32, lod: f32 };
@group(0) @binding(0) var previous: texture_2d<f32>;
@group(0) @binding(1) var layer: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> u: OcclU;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	let uv = (p.xy - vec2f(u.ox, u.oy)) / u.period;
	let a1 = textureSampleLevel(layer, samp, uv, u.lod).a * u.opacity;
	let q = vec2f(u.lx, u.ly) + (p.xy - vec2f(u.lx, u.ly)) * u.ratio;
	let uv2 = (q - vec2f(u.ox, u.oy)) / u.period;
	let a2 = textureSampleLevel(layer, samp, uv2, u.lod).a * u.opacity;
	let e = textureLoad(previous, vec2i(p.xy), 0).rgb;
	return vec4f(e * (1.0 - a1) * (1.0 - a2), 1.0);
}
`,
	// Add a finished lamp into the shared emission sum (blend one/one).
	accumulate: wgpuCommon + `
@group(0) @binding(0) var image: texture_2d<f32>;
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	return textureLoad(image, vec2i(p.xy), 0);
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
struct ComposeU { blend: f32, opacity: f32, ox: f32, oy: f32, period: f32, shadow: f32, fade: f32, lod: f32, bgR: f32, bgG: f32, bgB: f32, pad: f32 };
@group(0) @binding(0) var previous: texture_2d<f32>;
@group(0) @binding(1) var layer: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> u: ComposeU;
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
	let a = textureSampleLevel(lower, samp, (p.xy - vec2f(u.lx, u.ly)) / u.period, 0).r;
	let b = textureSampleLevel(upper, samp, (p.xy - vec2f(u.ux, u.uy)) / u.period, 0).r;
	return vec4f(decode(vec3f((a + b) * 0.5)), 1);
}
`,
};

// Above-white linear radiance uses the same final shoulder as the surfaces.
const EMIT_PEAK = 4.0;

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
	let emitScratch = [], scratchViews = [], emitSum = null, emitSumView = null, emitViews = [];
	let layerStage, mipStage, settingsBuffer, composeBuffer, matchBuffer, glowBuffer, occlBuffer;
	let matchLower, matchUpper, matchGroup, matchSize = 0, lowerBytes, upperBytes;
	const layers = new Map();
	const snapshots = new Set();
	const settings = new Float32Array(8);
	const matchU = new Float32Array(8);
	const bg = new Float32Array(3);
	const noLighting = { on: false, cursor: false, points: [] };
	const resources = [];
	// Distinct aligned slots: every lamp and every occlusion pass writes its own
	// range once per frame, so later queue writes cannot move earlier draws.
	let uniformStride = 256;
	let glowData, occlData;
	const MAX_LAMP_SLOTS = MAX_LIGHTS + 1;
	const MAX_OCCL_SLOTS = MAX_LAMP_SLOTS * MAX_LAYERS;
	const own = (resource) => { resources.push(resource); return resource; };
	const clearMatch = () => {
		if (matchLower) matchLower.destroy();
		if (matchUpper) matchUpper.destroy();
		matchLower = matchUpper = matchGroup = lowerBytes = upperBytes = null;
		matchSize = 0;
	};
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		if (media && mediaChange) media.removeEventListener('change', mediaChange);
		layers.forEach((e) => e.texture.destroy());
		layers.clear();
		clearMatch();
		targets.forEach((t) => t.destroy());
		emitScratch.forEach((t) => t.destroy());
		if (emitSum) emitSum.destroy();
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
		uniformStride = Math.max(256, device.limits.minUniformBufferOffsetAlignment);
		const composeData = new Float32Array(uniformStride / 4 * 12);
		glowData = new Float32Array(uniformStride / 4 * MAX_LAMP_SLOTS);
		occlData = new Float32Array(uniformStride / 4 * MAX_OCCL_SLOTS);
		const dynamicOffset = [0];
		const composeLayout = device.createBindGroupLayout({ entries: [
			{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
			{ binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 48 } },
		] });
		const occlLayout = device.createBindGroupLayout({ entries: [
			{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
			{ binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 32 } },
		] });
		const glowLayout = device.createBindGroupLayout({ entries: [
			{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 32 } },
		] });
		const pipelines = await scoped(async () => {
			const result = {};
			for (const name of Object.keys(wgpuShaders)) {
				const shader = device.createShaderModule({ code: wgpuShaders[name] });
				const bindings = name === 'compose' ? composeLayout : name === 'occlude' ? occlLayout : name === 'glow' ? glowLayout : null;
				const layout = bindings ? device.createPipelineLayout({ bindGroupLayouts: [bindings] }) : 'auto';
				result[name] = await device.createRenderPipelineAsync({
					layout,
					vertex: { module: shader, entryPoint: 'vertex' },
					fragment: {
						module: shader, entryPoint: 'fragment',
						targets: [{
							format: name === 'present' ? format : 'rgba16float',
							// accumulate keeps every earlier lamp in the shared sum.
							...(name === 'accumulate' ? { blend: { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' } } } : {}),
						}],
					},
					primitive: { topology: 'triangle-list' },
				});
			}
			return result;
		});
		const makeGroup = (pipeline, entries) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries });
		const makeTexture = (w, h, texFormat, usage, count = 1) => device.createTexture({ size: [w, h], format: texFormat, usage, mipLevelCount: count });
		const makeBuffer = (size) => own(device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
		const textureUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
		await scoped(() => {
			settingsBuffer = makeBuffer(32);
			composeBuffer = makeBuffer(composeData.byteLength);
			matchBuffer = makeBuffer(32);
			glowBuffer = makeBuffer(glowData.byteLength);
			occlBuffer = makeBuffer(occlData.byteLength);
			layerStage = own(makeTexture(tileSize, tileSize, 'rgba8unorm-srgb', textureUsage));
			mipStage = own(makeTexture(tileSize, tileSize, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC, mipLevels));
		});
		const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
		const uploadGroup = makeGroup(pipelines.upload, [{ binding: 0, resource: layerStage.createView() }]);
		const glowGroup = makeGroup(pipelines.glow, [{ binding: 0, resource: { buffer: glowBuffer, size: 32 } }]);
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
		const attachment = { view: null, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] };
		const passDescriptor = { colorAttachments: [attachment] };
		const draw = (encoder, view, pipeline, group, offset) => {
			attachment.view = view;
			const pass = encoder.beginRenderPass(passDescriptor);
			pass.setPipeline(pipeline);
			if (offset === undefined) pass.setBindGroup(0, group);
			else { dynamicOffset[0] = offset; pass.setBindGroup(0, group, dynamicOffset); }
			pass.draw(3);
			pass.end();
		};
		let accumulateGroups = [];
		const rebuildLayerGroups = (entry) => {
			entry.groups = targetViews.map((view) => makeGroup(pipelines.compose, [
				{ binding: 0, resource: view }, { binding: 1, resource: entry.view },
				{ binding: 2, resource: sampler }, { binding: 3, resource: { buffer: composeBuffer, size: 48 } },
			]));
			entry.occlGroups = scratchViews.map((view) => makeGroup(pipelines.occlude, [
				{ binding: 0, resource: view }, { binding: 1, resource: entry.view },
				{ binding: 2, resource: sampler }, { binding: 3, resource: { buffer: occlBuffer, size: 32 } },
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
			emitScratch.forEach((t) => t.destroy());
			if (emitSum) emitSum.destroy();
			targets = [makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING), makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING)];
			targetViews = targets.map((t) => t.createView());
			// Two scratch buffers ping-pong one lamp's occlusion chain; the sum
			// accumulates every finished lamp and is what presentation reads.
			emitScratch = [makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING), makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING)];
			emitSum = makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
			scratchViews = emitScratch.map((t) => t.createView());
			emitSumView = emitSum.createView();
			emitViews = [scratchViews[0], scratchViews[1], emitSumView];
			accumulateGroups = scratchViews.map((view) => makeGroup(pipelines.accumulate, [{ binding: 0, resource: view }]));
			presentGroups = [];
			for (let b = 0; b < 2; b++) {
				presentGroups.push(makeGroup(pipelines.present, [
					{ binding: 0, resource: targetViews[b] }, { binding: 1, resource: emitSumView },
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
				const texture = makeTexture(tileSize, tileSize, 'rgba16float', textureUsage, mipLevels);
				entry = { texture, view: texture.createView(), groups: null, mips: [] };
				for (let level = 0; level < mipLevels - 1; level++) entry.mips.push(makeGroup(pipelines.mip, [{ binding: 0, resource: texture.createView({ baseMipLevel: level, mipLevelCount: 1 }) }]));
				layers.set(l, entry);
				rebuildLayerGroups(entry);
			}
			device.queue.writeTexture({ texture: layerStage }, l.pix, { bytesPerRow: tileSize * 4 }, [tileSize, tileSize]);
			const encoder = device.createCommandEncoder();
			// Separate staging avoids sampling the texture being rendered into.
			for (let level = 0; level < mipLevels; level++) {
				draw(encoder, mipViews[level], level ? pipelines.mip : pipelines.upload, level ? entry.mips[level - 1] : uploadGroup);
				encoder.copyTextureToTexture({ texture: mipStage, mipLevel: level }, { texture: entry.texture, mipLevel: level }, [tileSize >> level, tileSize >> level]);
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
		const setCompose = (slot, l, blend, fade, shadow, dpr) => {
			const i = slot * uniformStride / 4;
			composeData[i] = blend;
			composeData[i + 1] = l.opacity;
			composeData[i + 2] = (l.ox + (shadow ? 7 : 0)) * dpr;
			composeData[i + 3] = (l.oy + (shadow ? 11 : 0)) * dpr;
			composeData[i + 4] = span * l.scale * dpr;
			composeData[i + 5] = shadow;
			composeData[i + 6] = fade;
			composeData[i + 7] = Math.min(mipLevels - 1, Math.max(0, Math.log2(tileSize / (span * l.scale * dpr))));
			composeData[i + 8] = bg[0]; composeData[i + 9] = bg[1]; composeData[i + 10] = bg[2];
		};
		let lastIndex = 0, lastMatch = false, hasFrame = false, snapshotBusy = false;
		let snapshotPipeline = null;
		const present = (encoder, index, match) => {
			lastIndex = index; lastMatch = match; hasFrame = true;
			settings[1] = headroom;
			settings[2] = match ? 1 : 0;
			attachment.loadOp = 'clear';
			device.queue.writeBuffer(settingsBuffer, 0, settings);
			draw(encoder, context.getCurrentTexture().createView(), pipelines.present, presentGroups[index]);
			device.queue.submit([encoder.finish()]);
		};
		// Emission accumulators start black every frame so a lights-off scene (and the
		// match view) never shows stale light left over from a previous playground frame.
		const clearEmission = (encoder) => {
			attachment.loadOp = 'clear';
			attachment.clearValue[0] = attachment.clearValue[1] = attachment.clearValue[2] = 0;
			for (const v of emitViews) {
				attachment.view = v;
				encoder.beginRenderPass(passDescriptor).end();
			}
		};
		const linearCache = new Map();
		const linearRGB = (hex) => {
			let rgb = linearCache.get(hex);
			if (!rgb) {
				const n = parseInt(hex.slice(1), 16);
				rgb = [0, 0, 0];
				for (let k = 0; k < 3; k++) {
					const v = ((n >> (16 - k * 8)) & 255) / 255;
					rgb[k] = (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * EMIT_PEAK;
				}
				linearCache.set(hex, rgb);
			}
			return rgb;
		};
		// Each lamp runs its own occlusion chain into the scratch pair, then adds
		// into the shared sum; slots stay distinct so one buffer write serves all.
		const encodeEmission = (encoder, world, L, dpr) => {
			const n = world.layers.length;
			const minSide = Math.min(width, height);
			let lampSlot = 0, occlSlot = 0;
			const encodeLamp = (lx, ly, radius, color, period, wrap, depth, frontCount) => {
				const slot = lampSlot++;
				const o = slot * uniformStride / 4;
				const rgb = linearRGB(color);
				glowData[o] = lx;
				glowData[o + 1] = ly;
				glowData[o + 2] = period;
				glowData[o + 3] = wrap;
				glowData[o + 4] = radius;
				glowData[o + 5] = rgb[0];
				glowData[o + 6] = rgb[1];
				glowData[o + 7] = rgb[2];
				attachment.loadOp = 'clear';
				draw(encoder, scratchViews[0], pipelines.glow, glowGroup, slot * uniformStride);
				let read = 0;
				for (let j = 0; j < frontCount; j++) {
					const occl = world.layers[j];
					if (!occl.visible) continue;
					const entry = layers.get(occl);
					if (!entry) continue;
					const q = occlSlot * uniformStride / 4;
					const periodO = span * occl.scale * dpr;
					occlData[q] = occl.ox * dpr;
					occlData[q + 1] = occl.oy * dpr;
					occlData[q + 2] = periodO;
					occlData[q + 3] = occl.opacity;
					occlData[q + 4] = lx;
					occlData[q + 5] = ly;
					occlData[q + 6] = occluderRatio(depth, j);
					occlData[q + 7] = Math.min(mipLevels - 1, Math.max(0, Math.log2(tileSize / periodO)));
					draw(encoder, scratchViews[1 - read], pipelines.occlude, entry.occlGroups[read], occlSlot * uniformStride);
					occlSlot++;
					read = 1 - read;
				}
				attachment.loadOp = 'load';
				draw(encoder, emitSumView, pipelines.accumulate, accumulateGroups[read]);
				attachment.loadOp = 'clear';
			};
			for (let pi = 0; pi < L.points.length; pi++) {
				const point = L.points[pi];
				let idx = -1;
				for (let i = 0; i < n; i++) {
					const l = world.layers[i];
					if (l.id === point.id && l.visible) { idx = i; break; }
				}
				if (idx < 0) continue;
				const layer = world.layers[idx];
				const periodCss = span * layer.scale;
				const lx = (layer.ox + point.x * periodCss) * dpr;
				const ly = (layer.oy + point.y * periodCss) * dpr;
				const radius = Math.min(point.r * minSide, periodCss * 0.5) * dpr;
				encodeLamp(lx, ly, radius, point.color, periodCss * dpr, 1, lightDepth(idx, n), idx);
			}
			if (L.cursor) {
				// Pointer arrives in CSS pixels; the centre default is already device space.
				const lx = L.cx >= 0 ? L.cx * dpr : width / 2;
				const ly = L.cy >= 0 ? L.cy * dpr : height / 2;
				encodeLamp(lx, ly, CURSOR_LIGHT.radius * minSide * dpr, CURSOR_LIGHT.color, 1, 0, lightDepth(-1, n), n);
			}
			if (lampSlot) device.queue.writeBuffer(glowBuffer, 0, glowData, 0, lampSlot * uniformStride / 4);
			if (occlSlot) device.queue.writeBuffer(occlBuffer, 0, occlData, 0, occlSlot * uniformStride / 4);
		};
		const render = (world) => {
			if (disposed || lost) return;
			const dpr = resize();
			for (const [l, entry] of layers) {
				if (world.layers.includes(l)) continue;
				entry.texture.destroy();
				layers.delete(l);
			}
			for (const l of world.layers) if (l.visible && (l.dirty || !layers.has(l))) uploadLayer(l);
			updateBackground(world.bg);
			const encoder = device.createCommandEncoder();
			clearEmission(encoder);
			attachment.view = targetViews[0];
			attachment.clearValue[0] = bg[0]; attachment.clearValue[1] = bg[1]; attachment.clearValue[2] = bg[2];
			encoder.beginRenderPass(passDescriptor).end();
			let read = 0, slot = 0, drawn = 0;
			for (let i = world.layers.length - 1; i >= 0; i--) {
				const l = world.layers[i];
				if (!l.visible) continue;
				const entry = layers.get(l);
				let fade = drawn++ ? world.fade : 0;
				if (l.blend === 'normal' && world.shadow > 0) {
					setCompose(slot, l, 3, fade, world.shadow, dpr);
					draw(encoder, targetViews[1 - read], pipelines.compose, entry.groups[read], slot++ * uniformStride);
					read = 1 - read;
					fade = 0;
				}
				setCompose(slot, l, l.blend === 'add' ? 1 : l.blend === 'screen' ? 2 : 0, fade, 0, dpr);
				draw(encoder, targetViews[1 - read], pipelines.compose, entry.groups[read], slot++ * uniformStride);
				read = 1 - read;
			}
			// Distinct aligned slots keep later queue writes from changing earlier draws.
			if (slot) device.queue.writeBuffer(composeBuffer, 0, composeData, 0, slot * uniformStride / 4);
			const L = world.lighting || noLighting;
			if (L.on) encodeEmission(encoder, world, L, dpr);
			present(encoder, read, false);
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
				attachment.view = targetViews[0];
				attachment.clearValue[0] = attachment.clearValue[1] = attachment.clearValue[2] = 0;
				encoder.beginRenderPass(passDescriptor).end();
			}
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
					const values = new Float32Array([settings[0], 1, lastMatch ? 1 : 0, 0, w, h, 0, 0]);
					device.queue.writeBuffer(uniform, 0, values);
					const group = makeGroup(snapshotPipeline, [
						{ binding: 0, resource: targetViews[lastIndex] },
						{ binding: 1, resource: emitSumView }, { binding: 2, resource: { buffer: uniform } },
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
			render, renderMatch, refreshMatch, dispose, snapshot,
			wordMask: (size, word) => wordMask(size, word),
			get presentation() { return extended ? 'hdr' : 'sdr'; },
			get displayHint() { return Boolean(media?.matches); },
			get headroom() { return headroom; },
			get canSnapshot() { return true; },
		};
	} catch (_) {
		dispose();
		return null;
	}
}

if (typeof module !== 'undefined') module.exports = { createWgpuRenderer, wgpuMapColor, wgpuBlend, wgpuShaders };
