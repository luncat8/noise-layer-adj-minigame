// owns: WebGPU device, layer uploads, playground composition and HDR/SDR presentation
// edit for: GPU setup, composition pipelines, presentation, resize and resource lifecycle

const wgpuShader = `
struct Settings { exposure: f32, headroom: f32, matchMode: f32, extended: f32, vw: f32, vh: f32, pad0: f32, pad1: f32 };
struct ComposeU { blend: f32, opacity: f32, ox: f32, oy: f32, period: f32, shadow: f32, fade: f32, lod: f32, bgR: f32, bgG: f32, bgB: f32, pad: f32 };
struct MipU { lod: f32, size: f32, pad0: f32, pad1: f32 };
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var<uniform> settings: Settings;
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
@fragment fn linearize(@builtin(position) p: vec4f) -> @location(0) vec4f {
	return vec4f(decode(textureLoad(image, vec2i(p.xy), 0).rgb), 1);
}
@fragment fn present(@builtin(position) p: vec4f) -> @location(0) vec4f {
	var c = textureLoad(image, vec2i(p.xy), 0).rgb;
	if (settings.matchMode < 0.5) {
		// Vignette once after composition: transparent to 0.3 black at the frame edges.
		let half = vec2f(settings.vw * 0.5, settings.vh * 0.5);
		let r = distance(p.xy, half) / distance(vec2f(0.0), half);
		c *= 1.0 - clamp((r - 0.3) / 0.6, 0.0, 1.0) * 0.3;
		c = max(c * exp2(settings.exposure), vec3f(0));
		let peak = max(c.r, max(c.g, c.b));
		let h = select(1.0, settings.headroom, settings.extended == 1.0);
		c *= inverseSqrt(1.0 + (peak / h) * (peak / h));
	}
	if (settings.extended < 0.5) { c = encode(c); }
	return vec4f(c, 1);
}
@group(0) @binding(0) var src: texture_2d<f32>;
@fragment fn upload(@builtin(position) p: vec4f) -> @location(0) vec4f {
	// sRGB target decodes RGB automatically; alpha is coverage and stays linear.
	let c = textureLoad(src, vec2i(p.xy), 0);
	return vec4f(c.rgb * c.a, c.a);
}
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> mip: MipU;
@fragment fn mip(@builtin(position) p: vec4f) -> @location(0) vec4f {
	// 2x2 box average from the parent mip level in linear premultiplied space.
	let s = vec2f(mip.size);
	let uv = (p.xy + vec2f(0.5)) / s;
	let t = vec2f(0.25 / s.x, 0.25 / s.y);
	let a = textureSampleLevel(src, samp, uv + vec2f(-t.x, -t.y), mip.lod);
	let b = textureSampleLevel(src, samp, uv + vec2f(t.x, -t.y), mip.lod);
	let c = textureSampleLevel(src, samp, uv + vec2f(-t.x, t.y), mip.lod);
	let d = textureSampleLevel(src, samp, uv + vec2f(t.x, t.y), mip.lod);
	return (a + b + c + d) * 0.25;
}
@group(0) @binding(0) var prev: texture_2d<f32>;
@group(0) @binding(1) var layer: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> u: ComposeU;
@fragment fn compose(@builtin(position) p: vec4f) -> @location(0) vec4f {
	var dst = textureLoad(prev, vec2i(p.xy), 0).rgb;
	if (u.fade > 0.0) { dst = mix(dst, vec3f(u.bgR, u.bgG, u.bgB), u.fade); }
	let uv = (p.xy - vec2f(u.ox, u.oy)) / u.period;
	let s = textureSampleLevel(layer, samp, uv, u.lod);
	if (u.blend > 2.5) {
		// Shadow silhouette: black shaped by the layer alpha, offset on screen.
		let sa = s.a * u.shadow * u.opacity;
		return vec4f(dst * (1.0 - sa), 1.0);
	}
	let a = s.a * u.opacity;
	let prem = s.rgb * u.opacity;
	var out: vec3f;
	if (u.blend < 0.5) { out = prem + dst * (1.0 - a); }
	else if (u.blend < 1.5) { out = dst + prem; }
	else { out = dst + prem * (1.0 - clamp(dst, vec3f(0.0), vec3f(1.0))); }
	return vec4f(out, 1.0);
}
`;

function wgpuMapColor(rgb, exposure, headroom, extended) {
	const c = rgb.map((v) => Math.max(v * Math.pow(2, exposure), 0));
	const peak = Math.max(...c);
	const h = extended ? headroom : 1;
	const scale = 1 / Math.sqrt(1 + (peak / h) ** 2);
	return c.map((v) => {
		const x = v * scale;
		return extended ? x : x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
	});
}

// Mirror of the compose fragment blend for node tests: dst is linear scene RGB,
// prem is the opacity-scaled premultiplied layer RGB, a the effective coverage.
function wgpuBlend(dst, prem, a, blend, shadow = 0) {
	if (blend > 2.5) {
		const k = 1 - a * shadow;
		return [dst[0] * k, dst[1] * k, dst[2] * k];
	}
	if (blend < 0.5) return [prem[0] + dst[0] * (1 - a), prem[1] + dst[1] * (1 - a), prem[2] + dst[2] * (1 - a)];
	if (blend < 1.5) return [dst[0] + prem[0], dst[1] + prem[1], dst[2] + prem[2]];
	const k = [1 - Math.min(1, Math.max(0, dst[0])), 1 - Math.min(1, Math.max(0, dst[1])), 1 - Math.min(1, Math.max(0, dst[2]))];
	return [dst[0] + prem[0] * k[0], dst[1] + prem[1] * k[1], dst[2] + prem[2] * k[2]];
}

async function createWgpuRenderer(canvas, onLost, options = {}) {
	if (typeof navigator === 'undefined' || !navigator.gpu || (typeof isSecureContext !== 'undefined' && !isSecureContext)) return null;
	// TILE/SPAN are browser globals from noise.js; fall back to known values so
	// the module can be imported and exercised in Node test harnesses.
	const TILE = typeof globalThis.TILE !== 'undefined' ? globalThis.TILE : 1024;
	const SPAN = typeof globalThis.SPAN !== 'undefined' ? globalThis.SPAN : 512;
	const MIP_LEVELS = Math.log2(TILE) + 1;
	let device, context, cpu, media;
	let disposed = false;
	let lost = false;
	let mediaChange;
	let targets = [], targetViews = [], bridgeUpload = null, bridgeView = null, bridgeScene = null, bridgeView2 = null;
	let readback = null, readbackView = null, readbackBuffer = null;
	let layerStage = null, layerStageView = null, uploadBuffer = null;
	let mipStage = null;
	let settingsBuffer = null, composeBuffer = null, mipBuffer = null;
	let samplers = null, uploadGroup = null;
	let presentGroups = null, bridgePresentGroup = null, linearGroup = null;
	let width = 0, height = 0;
	let lastMatch = false;
	let lastSceneView = null;
	const layers = new Map();
	const settings = new Float32Array(8);
	const composeU = new Float32Array(12);
	const mipArray = new Float32Array(MIP_LEVELS * 4);
	for (let lvl = 1; lvl < MIP_LEVELS; lvl++) {
		mipArray[lvl * 4] = lvl - 1;
		mipArray[lvl * 4 + 1] = TILE >> lvl;
	}
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		if (media && mediaChange && media.removeEventListener) media.removeEventListener('change', mediaChange);
		if (cpu) cpu.dispose();
		layers.forEach((e) => e.texture.destroy());
		layers.clear();
		if (readbackBuffer) readbackBuffer.destroy();
		if (readback) readback.destroy();
		if (bridgeUpload) bridgeUpload.destroy();
		if (bridgeScene) bridgeScene.destroy();
		if (layerStage) layerStage.destroy();
		if (mipStage) mipStage.destroy();
		if (uploadBuffer) uploadBuffer.destroy();
		if (composeBuffer) composeBuffer.destroy();
		if (mipBuffer) mipBuffer.destroy();
		if (settingsBuffer) settingsBuffer.destroy();
		if (context && context.unconfigure) context.unconfigure();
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
		if (device.addEventListener) device.addEventListener('uncapturederror', (event) => fail(event.error));
		context = canvas.getContext('webgpu');
		if (!context) throw Error('WebGPU canvas unavailable');
		const configure = async (format, extended) => {
			await scoped(() => {
				const config = { device, format, alphaMode: 'opaque', colorSpace: 'srgb' };
				if (extended) config.toneMapping = { mode: 'extended' };
				context.configure(config);
				if (context.getConfiguration) {
					const actual = context.getConfiguration();
					if (!actual || actual.format !== format || (extended && (!actual.toneMapping || actual.toneMapping.mode !== 'extended'))) throw Error('Canvas configuration not supported');
				}
			});
		};
		let extended = true;
		let format = 'rgba16float';
		try { await configure(format, true); } catch (_) {
			extended = false;
			format = navigator.gpu.getPreferredCanvasFormat();
			await configure(format, false);
		}
		const pipelines = await scoped(async () => {
			const module = device.createShaderModule({ code: wgpuShader });
			const build = (entryPoint, target) => device.createRenderPipelineAsync({
				layout: 'auto', vertex: { module, entryPoint: 'vertex' },
				fragment: { module, entryPoint, targets: [{ format: target }] },
				primitive: { topology: 'triangle-list' },
			});
			return {
				linearize: await build('linearize', 'rgba16float'),
				present: await build('present', format),
				upload: await build('upload', 'rgba16float'),
				mip: await build('mip', 'rgba16float'),
				compose: await build('compose', 'rgba16float'),
			};
		});
		await scoped(() => {
			settingsBuffer = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
			composeBuffer = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
			mipBuffer = device.createBuffer({ size: MIP_LEVELS * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
			device.queue.writeBuffer(mipBuffer, 0, mipArray);
			uploadBuffer = device.createBuffer({ size: TILE * TILE * 4, usage: GPUBufferUsage.COPY_DST });
			layerStage = device.createTexture({ size: [TILE, TILE], format: 'rgba8unorm-srgb', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
			layerStageView = layerStage.createView();
			// Staging render target for mip generation: WebGPU forbids sampling a
			// texture while rendering into the same texture (feedback loop).
			// mipStage has its own mip chain; each level is rendered here then
			// copied to the layer texture at the same mip level.
			mipStage = device.createTexture({ size: [TILE, TILE], format: 'rgba16float', mipLevelCount: MIP_LEVELS, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
			const layerSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
			const mipSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
			samplers = { layer: layerSampler, mip: mipSampler };
			uploadGroup = device.createBindGroup({ layout: pipelines.upload.getBindGroupLayout(0), entries: [{ binding: 0, resource: layerStageView }] });
		});
		const staging = document.createElement('canvas');
		const proxy = {
			get clientWidth() { return canvas.clientWidth; }, get clientHeight() { return canvas.clientHeight; },
			get width() { return staging.width; }, set width(v) { staging.width = v; },
			get height() { return staging.height; }, set height(v) { staging.height = v; },
			getContext: (...args) => staging.getContext(...args),
		};
		cpu = createRenderer(proxy);
		media = typeof window.matchMedia === 'function' ? window.matchMedia('(dynamic-range: high)') : null;
		const override = Number(options.headroom);
		const hasOverride = options.headroom !== undefined && Number.isFinite(override);
		let headroom = hasOverride ? Math.max(1, Math.min(4, override)) : media && media.matches ? 4 : 1;
		mediaChange = () => {
			if (!hasOverride) headroom = media.matches ? 4 : 1;
			if (options.onDisplayChange) options.onDisplayChange();
		};
		if (media && media.addEventListener) media.addEventListener('change', mediaChange);
		settings[0] = Number.isFinite(options.exposure) ? Math.max(-16, Math.min(16, options.exposure)) : 0;
		settings[1] = headroom;
		settings[3] = extended ? 1 : format.endsWith('-srgb') ? 2 : 0;
		const copySource = { source: staging };
		const copyTarget = { texture: null };
		const copySize = [0, 0];
		const attachment = { view: null, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] };
		const passDescriptor = { colorAttachments: [attachment] };
		const makeTexture = (w, h, texFormat, usage) => device.createTexture({ size: [w, h], format: texFormat, usage });
		const resize = () => {
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			const pw = Math.max(1, Math.round(canvas.clientWidth * dpr));
			const ph = Math.max(1, Math.round(canvas.clientHeight * dpr));
			if (pw === width && ph === height) return;
			width = pw;
			height = ph;
			canvas.width = pw;
			canvas.height = ph;
			targets.forEach((t) => t.destroy());
			targets = [
				makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING),
				makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING),
			];
			targetViews = [targets[0].createView(), targets[1].createView()];
			if (bridgeUpload) bridgeUpload.destroy();
			bridgeUpload = makeTexture(pw, ph, 'rgba8unorm', GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT);
			bridgeView = bridgeUpload.createView();
			copyTarget.texture = bridgeUpload;
			if (bridgeScene) bridgeScene.destroy();
			bridgeScene = makeTexture(pw, ph, 'rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
			bridgeView2 = bridgeScene.createView();
			if (readback) readback.destroy();
			readback = makeTexture(pw, ph, 'rgba8unorm', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC);
			readbackView = readback.createView();
			if (readbackBuffer) readbackBuffer.destroy();
			const rowBytes = Math.ceil(pw * 4 / 256) * 256;
			readbackBuffer = device.createBuffer({ size: rowBytes * ph, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
			copySize[0] = pw; copySize[1] = ph;
			settings[4] = pw;
			settings[5] = ph;
			rebuildGroups();
		};
			const makePresentGroup = (view) => device.createBindGroup({
				layout: pipelines.present.getBindGroupLayout(0),
				entries: [{ binding: 0, resource: view }, { binding: 1, resource: { buffer: settingsBuffer } }],
			});
			const makeSnapshotGroup = () => device.createBindGroup({
				layout: pipelines.present.getBindGroupLayout(0),
				entries: [{ binding: 0, resource: lastSceneView || targetViews[0] }, { binding: 1, resource: { buffer: settingsBuffer } }],
			});
		const makeComposeGroup = (prevView, layerView) => device.createBindGroup({
			layout: pipelines.compose.getBindGroupLayout(0),
			entries: [
				{ binding: 0, resource: prevView }, { binding: 1, resource: layerView },
				{ binding: 2, resource: samplers.layer }, { binding: 3, resource: { buffer: composeBuffer } },
			],
		});
		const rebuildLayerGroups = (entry) => {
			entry.groups = [makeComposeGroup(targetViews[0], entry.view), makeComposeGroup(targetViews[1], entry.view)];
		};
		const rebuildGroups = () => {
			presentGroups = [makePresentGroup(targetViews[0]), makePresentGroup(targetViews[1])];
			bridgePresentGroup = makePresentGroup(bridgeView2);
			linearGroup = device.createBindGroup({ layout: pipelines.linearize.getBindGroupLayout(0), entries: [{ binding: 0, resource: bridgeView }] });
			layers.forEach(rebuildLayerGroups);
		};
		const mipLod = (scale, dpr) => {
			const t = TILE / (SPAN * scale * dpr);
			return Math.min(MIP_LEVELS - 1, Math.max(0, Math.floor(Math.log2(t))));
		};
		const hexLinear = (h) => {
			const n = parseInt(h.slice(1), 16) || 0;
			return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
				v /= 255;
				return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
			});
		};
		// One layer upload: encoded sRGB bytes -> linear premultiplied float level 0,
		// then explicit mip levels averaged down in linear premultiplied space.
		// Mip generation renders into mipStage (a separate texture) and copies each
		// level to the layer texture — WebGPU forbids sampling a texture while
		// rendering into the same texture (feedback loop).
		const uploadLayer = (l) => {
			let entry = layers.get(l);
			if (!entry) {
				entry = {
					texture: device.createTexture({ size: [TILE, TILE], format: 'rgba16float', mipLevelCount: MIP_LEVELS, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }),
					view: null, groups: null, mipGroups: [],
				};
				entry.view = entry.texture.createView();
				for (let lvl = 1; lvl < MIP_LEVELS; lvl++) {
					entry.mipGroups.push(device.createBindGroup({
						layout: pipelines.mip.getBindGroupLayout(0),
						entries: [
							{ binding: 0, resource: entry.view }, { binding: 1, resource: samplers.mip },
							{ binding: 2, resource: { buffer: mipBuffer, offset: lvl * 16, size: 16 } },
						],
					}));
				}
				layers.set(l, entry);
			}
			device.queue.writeBuffer(uploadBuffer, 0, l.pix);
			device.queue.copyBufferToTexture({ buffer: uploadBuffer, offset: 0, bytesPerRow: TILE * 4, rowsPerImage: TILE }, { texture: layerStage, origin: { x: 0, y: 0, z: 0 } }, { size: { width: TILE, height: TILE, depthOrArrayLayers: 1 } });
			// Level 0: upload shader decodes sRGB from layerStage into mipStage level 0.
			{
				const encoder = device.createCommandEncoder();
				const pass = encoder.beginRenderPass({ colorAttachments: [{ view: mipStage.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
				pass.setPipeline(pipelines.upload);
				pass.setBindGroup(0, uploadGroup);
				pass.draw(3);
				pass.end();
				device.queue.submit([encoder.finish()]);
			}
			device.queue.copyTextureToTexture({ texture: mipStage, origin: { x: 0, y: 0, z: 0 } }, { texture: entry.texture, origin: { x: 0, y: 0, z: 0 } }, { size: { width: TILE, height: TILE, depthOrArrayLayers: 1 }, mipLevel: 0 });
			// Mip levels 1..N-1: render into mipStage level N (sampling layer level
			// N-1), then copy to the layer texture level N.
			for (let lvl = 1; lvl < MIP_LEVELS; lvl++) {
				const encoder = device.createCommandEncoder();
				const pass = encoder.beginRenderPass({ colorAttachments: [{ view: mipStage.createView({ baseMipLevel: lvl, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
				pass.setPipeline(pipelines.mip);
				pass.setBindGroup(0, entry.mipGroups[lvl - 1]);
				pass.draw(3);
				pass.end();
				device.queue.submit([encoder.finish()]);
				const ms = TILE >> lvl;
				device.queue.copyTextureToTexture({ texture: mipStage, origin: { x: 0, y: 0, z: 0 } }, { texture: entry.texture, origin: { x: 0, y: 0, z: 0 } }, { size: { width: ms, height: ms, depthOrArrayLayers: 1 }, mipLevel: lvl });
			}
			rebuildLayerGroups(entry);
			l.dirty = false;
		};
		const setCompose = (blend, l, fade, bg, shadow, dpr) => {
			composeU[0] = blend;
			composeU[1] = l.opacity;
			composeU[2] = (l.ox + (shadow ? 7 : 0)) * dpr;
			composeU[3] = (l.oy + (shadow ? 11 : 0)) * dpr;
			composeU[4] = SPAN * l.scale * dpr;
			composeU[5] = shadow;
			composeU[6] = fade;
			composeU[7] = mipLod(l.scale, dpr);
			composeU[8] = bg[0];
			composeU[9] = bg[1];
			composeU[10] = bg[2];
			device.queue.writeBuffer(composeBuffer, 0, composeU);
		};
		const blendId = (name) => (name === 'add' ? 1 : name === 'screen' ? 2 : 0);
		const composePass = (encoder, read, entry) => {
			const pass = encoder.beginRenderPass({ colorAttachments: [{ view: targetViews[1 - read], loadOp: 'load', storeOp: 'store' }] });
			pass.setPipeline(pipelines.compose);
			pass.setBindGroup(0, entry.groups[read]);
			pass.draw(3);
			pass.end();
		};
		const presentPass = (encoder, group, match) => {
			settings[2] = match ? 1 : 0;
			device.queue.writeBuffer(settingsBuffer, 0, settings);
			const pass = encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
			pass.setPipeline(pipelines.present);
			pass.setBindGroup(0, group);
			pass.draw(3);
			pass.end();
		};
		// Playground composition on GPU: ping-pong targets, one compose draw per
		// visible layer (shadow first for normal layers), then one present draw.
		const render = (world) => {
			if (disposed || lost) return;
			resize();
			lastMatch = false;
			const wlayers = Array.isArray(world && world.layers) ? world.layers : [];
			for (const [l, entry] of layers) {
				if (!wlayers.includes(l)) {
					entry.texture.destroy();
					layers.delete(l);
				}
			}
			for (const l of wlayers) {
				if (l.visible && (l.dirty || !layers.has(l))) uploadLayer(l);
			}
			const bg = hexLinear(world.bg || '#000000');
			const encoder = device.createCommandEncoder();
			{
				const pass = encoder.beginRenderPass({ colorAttachments: [{ view: targetViews[0], loadOp: 'clear', storeOp: 'store', clearValue: [bg[0], bg[1], bg[2], 1] }] });
				pass.end();
			}
			let read = 0;
			let drawn = 0;
			for (let i = wlayers.length - 1; i >= 0; i--) {
				const l = wlayers[i];
				if (!l.visible) continue;
				const entry = layers.get(l);
				const fade = drawn > 0 ? (world.fade || 0) : 0;
				const dpr = Math.min(window.devicePixelRatio || 1, 2);
				if (l.blend === 'normal' && (world.shadow || 0) > 0) {
					// CPU order: fade once, then shadow, then blend. Shadow pass
					// carries the fade; the blend pass sees the already-faded scene.
					setCompose(3, l, fade, bg, world.shadow || 0, dpr);
					composePass(encoder, read, entry);
					read = 1 - read;
					setCompose(blendId(l.blend), l, 0, bg, 0, dpr);
					composePass(encoder, read, entry);
					read = 1 - read;
				} else {
					setCompose(blendId(l.blend), l, fade, bg, 0, dpr);
					composePass(encoder, read, entry);
					read = 1 - read;
				}
				drawn++;
			}
			lastSceneView = targetViews[read];
			presentPass(encoder, presentGroups[read], false);
			device.queue.submit([encoder.finish()]);
		};
		// Match stays on the CPU bridge until stage 2: bridge draws encoded bytes to
		// staging, linearize decodes once, present writes the match without exposure.
		const renderMatch = (s) => {
			if (disposed || lost) return;
			resize();
			lastMatch = true;
			cpu.renderMatch(s);
			device.queue.copyExternalImageToTexture(copySource, copyTarget, copySize);
			const encoder = device.createCommandEncoder();
			{
				const pass = encoder.beginRenderPass({ colorAttachments: [{ view: bridgeView2, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
				pass.setPipeline(pipelines.linearize);
				pass.setBindGroup(0, linearGroup);
				pass.draw(3);
				pass.end();
			}
			lastSceneView = bridgeView2;
			presentPass(encoder, bridgePresentGroup, true);
			device.queue.submit([encoder.finish()]);
		};
		if (lost) throw Error('Device lost during setup');
		return {
			render,
			renderMatch,
			refreshMatch: cpu.refreshMatch,
			wordMask: cpu.wordMask,
			dispose,
			get presentation() { return extended ? 'hdr' : 'sdr'; },
			get displayHint() { return Boolean(media && media.matches); },
			get headroom() { return headroom; },
			// PNG export is explicitly SDR: re-present the current scene through the
			// present pipeline into a readback texture instead of reading the canvas.
			snapshot: async () => {
				if (disposed || lost) return staging;
				resize();
				settings[2] = lastMatch ? 1 : 0;
				settings[3] = 0;
				device.queue.writeBuffer(settingsBuffer, 0, settings);
				const encoder = device.createCommandEncoder();
				{
					const pass = encoder.beginRenderPass({ colorAttachments: [{ view: readbackView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
					pass.setPipeline(pipelines.present);
					pass.setBindGroup(0, makeSnapshotGroup());
					pass.draw(3);
					pass.end();
				}
				device.queue.submit([encoder.finish()]);
				const rowBytes = Math.ceil(width * 4 / 256) * 256;
				device.queue.copyTextureToBuffer({ texture: readback, origin: { x: 0, y: 0, z: 0 } }, readbackBuffer, { size: { width, height, depthOrArrayLayers: 1 } });
				await readbackBuffer.mapAsync(GPUMapMode.READ);
				const mapped = readbackBuffer.getMapledRange();
				const data = new Uint8ClampedArray(width * height * 4);
				for (let y = 0; y < height; y++) data.set(mapled.subarray(y * rowBytes, y * rowBytes + width * 4), y * width * 4);
				readbackBuffer.unmap();
				const out = document.createElement('canvas');
				out.width = width;
				out.height = height;
				out.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
				return out;
			},
		};
	} catch (_) {
		dispose();
		return null;
	}
}

if (typeof module !== 'undefined') module.exports = { createWgpuRenderer, wgpuMapColor, wgpuBlend, wgpuShader };
