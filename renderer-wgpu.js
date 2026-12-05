// owns: WebGPU device, presentation surface and temporary CPU scene bridge
// edit for: GPU setup, presentation transfer, resize and resource lifecycle

const wgpuShader = `
struct Settings { exposure: f32, headroom: f32, matchMode: f32, extended: f32 };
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
		c = max(c * exp2(settings.exposure), vec3f(0));
		let peak = max(c.r, max(c.g, c.b));
		let h = select(1.0, settings.headroom, settings.extended == 1.0);
		c *= inverseSqrt(1.0 + (peak / h) * (peak / h));
	}
	if (settings.extended < 0.5) { c = encode(c); }
	return vec4f(c, 1);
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

async function createWgpuRenderer(canvas, onLost, options = {}) {
	if (typeof navigator === 'undefined' || !navigator.gpu || (typeof isSecureContext !== 'undefined' && !isSecureContext)) return null;
	let device, context, scene, upload, uniform, cpu, media;
	let disposed = false;
	let lost = false;
	let mediaChange;
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		if (media && mediaChange && media.removeEventListener) media.removeEventListener('change', mediaChange);
		if (cpu) cpu.dispose();
		if (scene) scene.destroy();
		if (upload) upload.destroy();
		if (uniform) uniform.destroy();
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
			return [await build('linearize', 'rgba16float'), await build('present', format)];
		});
		await scoped(() => { uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); });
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
		const settings = new Float32Array([Number.isFinite(options.exposure) ? Math.max(-16, Math.min(16, options.exposure)) : 0, headroom, 0, extended ? 1 : format.endsWith('-srgb') ? 2 : 0]);
		let width = 0, height = 0, linearGroup, presentGroup, sceneView;
		const copySource = { source: staging };
		const copyTarget = { texture: null };
		const copySize = [0, 0];
		const attachment = { view: null, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] };
		const passDescriptor = { colorAttachments: [attachment] };
		const resize = () => {
			if (width === staging.width && height === staging.height) return;
			width = canvas.width = staging.width;
			height = canvas.height = staging.height;
			if (scene) scene.destroy();
			if (upload) upload.destroy();
			scene = device.createTexture({ size: [width, height], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
			upload = device.createTexture({ size: [width, height], format: 'rgba8unorm', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
			sceneView = scene.createView();
			copyTarget.texture = upload;
			copySize[0] = width; copySize[1] = height;
			linearGroup = device.createBindGroup({ layout: pipelines[0].getBindGroupLayout(0), entries: [{ binding: 0, resource: upload.createView() }] });
			presentGroup = device.createBindGroup({ layout: pipelines[1].getBindGroupLayout(0), entries: [{ binding: 0, resource: sceneView }, { binding: 1, resource: { buffer: uniform } }] });
		};
		const draw = (match) => {
			if (disposed || lost) return;
			resize();
			settings[1] = headroom;
			settings[2] = match ? 1 : 0;
			device.queue.writeBuffer(uniform, 0, settings);
			device.queue.copyExternalImageToTexture(copySource, copyTarget, copySize);
			const encoder = device.createCommandEncoder();
			for (let i = 0; i < 2; i++) {
				attachment.view = i ? context.getCurrentTexture().createView() : sceneView;
				const pass = encoder.beginRenderPass(passDescriptor);
				pass.setPipeline(pipelines[i]);
				pass.setBindGroup(0, i ? presentGroup : linearGroup);
				pass.draw(3);
				pass.end();
			}
			device.queue.submit([encoder.finish()]);
		};
		if (lost) throw Error('Device lost during setup');
		return {
			render(world) { if (!disposed && !lost) { cpu.render(world); draw(false); } },
			renderMatch(s) { if (!disposed && !lost) { cpu.renderMatch(s); draw(true); } },
			refreshMatch: cpu.refreshMatch, wordMask: cpu.wordMask, dispose,
			get presentation() { return extended ? 'hdr' : 'sdr'; },
			get displayHint() { return Boolean(media && media.matches); },
			get headroom() { return headroom; },
			snapshot: () => staging,
		};
	} catch (_) {
		dispose();
		return null;
	}
}

if (typeof module !== 'undefined') module.exports = { createWgpuRenderer, wgpuMapColor, wgpuShader };
