// owns: WebGPU perspective mesh pipelines, instanced tile rendering and GPU mesh lifecycle
// edit for: 3D depth/MSAA, mesh uploads, materials and per-frame tile draws

const WGPU3D_INSTANCE_CAP = 169;
const WGPU3D_LAYER_CAP = 6;
const WGPU3D_UNIFORM_BYTES = 96;
const WGPU3D_LIGHT_CAP = 8;
const EMPTY_WGPU3D_LIGHTS = [];

const wgpu3dShader = `
struct Light { position: vec4f, color: vec4f };
struct Frame { vp: mat4x4f, camera: vec4f, ambient: vec4f, viewport: vec4f, lights: array<Light, 8> };
struct Layer { origin: vec4f, material: vec4f, misc: vec4f, tint: vec4f, emission: vec4f, pad: vec4f };
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var layers: texture_2d_array<f32>;
@group(0) @binding(2) var tileSampler: sampler;
@group(1) @binding(0) var<uniform> layer: Layer;
struct VertexOut { @builtin(position) clip: vec4f, @location(0) world: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f };
@vertex fn vertex(@location(0) pos: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) tileOffset: vec2f) -> VertexOut {
	var out: VertexOut;
	let period = layer.origin.w;
	let xy = (pos.xy + vec2f(layer.misc.y)) * period + layer.origin.xy + tileOffset;
	let z = layer.origin.z + pos.z * layer.material.x;
	out.world = vec3f(xy, z);
	out.clip = frame.vp * vec4f(out.world, 1.0);
	out.normal = normalize(vec3f(normal.xy / max(period, 1e-5), normal.z / max(layer.material.x, 1e-5)));
	out.uv = uv;
	return out;
}
fn fresnel(cosTheta: f32, f0: vec3f) -> vec3f { return f0 + (vec3f(1.0) - f0) * pow(1.0 - clamp(cosTheta, 0.0, 1.0), 5.0); }
fn distribution(nh: f32, rough: f32) -> f32 {
	let a = rough * rough;
	let a2 = a * a;
	let d = nh * nh * (a2 - 1.0) + 1.0;
	return a2 / max(3.14159265 * d * d, 1e-5);
}
fn smith(nx: f32, rough: f32) -> f32 {
	let k = (rough + 1.0) * (rough + 1.0) / 8.0;
	return nx / max(nx * (1.0 - k) + k, 1e-5);
}
@fragment fn fragment(input: VertexOut) -> @location(0) vec4f {
	let uv = clamp(input.uv, vec2f(0.5 / 1024.0), vec2f(1.0 - 0.5 / 1024.0));
	let tex = textureSampleLevel(layers, tileSampler, uv, i32(layer.misc.x), 0.0);
	if (tex.a < 0.08) { discard; }
	let albedo = tex.rgb / max(tex.a, 1e-3) * layer.tint.rgb;
	let n = normalize(input.normal);
	let v = normalize(frame.camera.xyz - input.world);
	let metallic = clamp(layer.material.z, 0.0, 1.0);
	let rough = clamp(layer.material.y, 0.08, 1.0);
	let f0 = mix(vec3f(0.04), albedo, metallic);
	var color = albedo * frame.ambient.rgb * frame.ambient.w * (1.0 - metallic) * (0.8 + 0.2 * abs(n.y));
	for (var i = 0; i < 8; i++) {
		if (f32(i) >= frame.viewport.z) { break; }
		let delta = frame.lights[i].position.xyz - input.world;
		let distance = length(delta);
		let l = delta / max(distance, 1e-4);
		let h = normalize(v + l);
		let nl = max(dot(n, l), 0.0);
		let nv = max(dot(n, v), 1e-4);
		let nh = max(dot(n, h), 0.0);
		let vh = max(dot(v, h), 0.0);
		let f = fresnel(vh, f0);
		let spec = distribution(nh, rough) * smith(nl, rough) * smith(nv, rough) * f / max(4.0 * nl * nv, 1e-4);
		let attenuation = 1.0 / (distance * distance + 0.04);
		let radiance = frame.lights[i].color.rgb * frame.lights[i].color.a * attenuation;
		color += (albedo * (vec3f(1.0) - f) * (1.0 - metallic) / 3.14159265 + spec) * radiance * nl;
	}
	let opacity = clamp(layer.material.w, 0.0, 1.0);
	let fogDistance = length(input.world.xy - frame.camera.xy);
	let fog = smoothstep(frame.viewport.w * 0.55, frame.viewport.w, fogDistance) * layer.misc.z;
	color = mix(color, frame.ambient.rgb, fog) + layer.emission.rgb * layer.emission.a;
	let alpha = tex.a * opacity;
	return vec4f(color * alpha, alpha);
}
`;

function wgpu3dLinearChannel(value) {
	return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function wgpu3dColor(hex, out, offset) {
	const value = Number.parseInt(String(hex || '#000000').slice(1), 16) || 0;
	out[offset] = wgpu3dLinearChannel(((value >> 16) & 255) / 255);
	out[offset + 1] = wgpu3dLinearChannel(((value >> 8) & 255) / 255);
	out[offset + 2] = wgpu3dLinearChannel((value & 255) / 255);
}

async function createWgpu3dPass({ device, layerArrayView, sampler, slotOf, maxLayers = WGPU3D_LAYER_CAP }) {
	const alignment = device.limits.minUniformBufferOffsetAlignment;
	const uniformStride = Math.ceil(WGPU3D_UNIFORM_BYTES / alignment) * alignment;
	const frameBuffer = device.createBuffer({ size: 512, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
	const layerBuffer = device.createBuffer({ size: uniformStride * maxLayers, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
	const tileBuffer = device.createBuffer({ size: maxLayers * WGPU3D_INSTANCE_CAP * 8, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
	const frameLayout = device.createBindGroupLayout({ entries: [
		{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
		{ binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
		{ binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
	] });
	const layerLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: WGPU3D_UNIFORM_BYTES } }] });
	const frameGroup = device.createBindGroup({ layout: frameLayout, entries: [
		{ binding: 0, resource: { buffer: frameBuffer } }, { binding: 1, resource: layerArrayView }, { binding: 2, resource: sampler },
	] });
	const layerGroup = device.createBindGroup({ layout: layerLayout, entries: [{ binding: 0, resource: { buffer: layerBuffer, size: WGPU3D_UNIFORM_BYTES } }] });
	const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layerLayout] });
	const vertexBuffers = [
		{ arrayStride: 32, stepMode: 'vertex', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }, { shaderLocation: 2, offset: 24, format: 'float32x2' }] },
		{ arrayStride: 8, stepMode: 'instance', attributes: [{ shaderLocation: 3, offset: 0, format: 'float32x2' }] },
	];
	const makePipeline = (sampleCount, topology = 'triangle-list', depthWriteEnabled = true) => {
		const module = device.createShaderModule({ code: wgpu3dShader });
		return device.createRenderPipelineAsync({
			layout: pipelineLayout,
			vertex: { module, entryPoint: 'vertex', buffers: vertexBuffers },
			fragment: { module, entryPoint: 'fragment', targets: [{ format: 'rgba16float', blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } } }] },
			primitive: { topology, cullMode: topology === 'triangle-list' ? 'back' : 'none' },
			depthStencil: { format: 'depth24plus', depthWriteEnabled, depthCompare: depthWriteEnabled ? 'less' : 'less-equal' },
			multisample: { count: sampleCount },
		});
	};
	const optionalPipeline = async () => {
		if (device.pushErrorScope) device.pushErrorScope('validation');
		let result = null;
		try { result = await makePipeline(4); } catch (_) {}
		if (!device.popErrorScope) return result;
		return await device.popErrorScope() ? null : result;
	};
	let solid, wire, msaa;
	try {
		solid = await makePipeline(1);
		wire = await makePipeline(1, 'line-list', false);
		msaa = await optionalPipeline();
	} catch (error) {
		frameBuffer.destroy(); layerBuffer.destroy(); tileBuffer.destroy();
		throw error;
	}
	const buffers = new Map();
	const frame = new Float32Array(128);
	const layerData = new Float32Array(uniformStride / 4 * maxLayers);
	const tiles = new Float32Array(WGPU3D_INSTANCE_CAP * 2);
	const colorScratch = new Float32Array(3);
	const range = { ixMin: 0, ixMax: -1, iyMin: 0, iyMax: -1, count: 0 };
	const target = { width: 0, height: 0, depth: null, depthView: null, msaaColor: null, msaaColorView: null, msaaDepth: null, msaaDepthView: null };
	const colorAttachment = { view: null, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } };
	const depthAttachment = { view: null, depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'store' };
	const passDescriptor = { colorAttachments: [colorAttachment], depthStencilAttachment: depthAttachment };
	const sheetVertices = new Float32Array([
		0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, -1, 1, 0,
		1, 1, 0, 0, 0, -1, 1, 1, 0, 1, 0, 0, 0, -1, 0, 1,
	]);
	const sheetIndices = new Uint32Array([0, 2, 1, 0, 3, 2]);
	const sheetVertex = device.createBuffer({ size: sheetVertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
	const sheetIndex = device.createBuffer({ size: sheetIndices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
	device.queue.writeBuffer(sheetVertex, 0, sheetVertices);
	device.queue.writeBuffer(sheetIndex, 0, sheetIndices);
	let disposed = false;
	const destroyBuffers = (entry) => {
		entry.vertex.destroy(); entry.index.destroy();
		if (entry.wire) entry.wire.destroy();
	};
	const releaseTargets = () => {
		for (const key of ['depth', 'msaaColor', 'msaaDepth']) if (target[key]) target[key].destroy();
		target.depth = target.depthView = target.msaaColor = target.msaaColorView = target.msaaDepth = target.msaaDepthView = null;
	};
	const resize = (width, height, useMsaa) => {
		if (width !== target.width || height !== target.height) {
			releaseTargets();
			target.width = width; target.height = height;
			target.depth = device.createTexture({ size: [width, height], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
			target.depthView = target.depth.createView();
		}
		if (useMsaa && !target.msaaColor) {
			try {
				target.msaaColor = device.createTexture({ size: [width, height], format: 'rgba16float', sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT });
				target.msaaDepth = device.createTexture({ size: [width, height], format: 'depth24plus', sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT });
				target.msaaColorView = target.msaaColor.createView();
				target.msaaDepthView = target.msaaDepth.createView();
			} catch (_) {
				if (target.msaaColor) target.msaaColor.destroy();
				if (target.msaaDepth) target.msaaDepth.destroy();
				target.msaaColor = target.msaaDepth = target.msaaColorView = target.msaaDepthView = null;
			}
		}
	};
	const meshGpu = (layer, quality) => {
		const mesh = layerMesh3d(layer, quality);
		let entry = buffers.get(layer);
		if (entry?.mesh === mesh) return entry;
		if (entry) destroyBuffers(entry);
		const vertex = device.createBuffer({ size: mesh.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
		const index = device.createBuffer({ size: mesh.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
		device.queue.writeBuffer(vertex, 0, mesh.vertices);
		device.queue.writeBuffer(index, 0, mesh.indices);
		let wire = null;
		if (mesh.indices.length <= 300000) {
			const lines = new Uint32Array(mesh.indices.length * 2);
			for (let i = 0, j = 0; i < mesh.indices.length; i += 3) {
				const a = mesh.indices[i], b = mesh.indices[i + 1], c = mesh.indices[i + 2];
				lines[j++] = a; lines[j++] = b; lines[j++] = b; lines[j++] = c; lines[j++] = c; lines[j++] = a;
			}
			wire = device.createBuffer({ size: lines.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
			device.queue.writeBuffer(wire, 0, lines);
		}
		entry = { mesh, vertex, index, wire };
		buffers.set(layer, entry);
		return entry;
	};
	const render = (encoder, outputView, world, camera, options = {}) => {
		if (disposed) return;
		const width = options.width, height = options.height;
		let useMsaa = Boolean(options.msaa && msaa);
		resize(width, height, useMsaa);
		useMsaa = useMsaa && Boolean(target.msaaColor && target.msaaDepth);
		colorAttachment.view = useMsaa ? target.msaaColorView : outputView;
		colorAttachment.storeOp = useMsaa ? 'discard' : 'store';
		colorAttachment.clearValue.r = options.clear?.[0] || 0;
		colorAttachment.clearValue.g = options.clear?.[1] || 0;
		colorAttachment.clearValue.b = options.clear?.[2] || 0;
		colorAttachment.resolveTarget = useMsaa ? outputView : undefined;
		depthAttachment.view = useMsaa ? target.msaaDepthView : target.depthView;
		depthAttachment.depthStoreOp = useMsaa ? 'discard' : 'store';
		const pass = encoder.beginRenderPass(passDescriptor);
		const dpr = options.dpr || 1, minDim = Math.min(width / dpr, height / dpr), depthScale = world.lighting?.depthScale ?? 0.2;
		updateCamera3d(camera, width / height);
		frame.set(camera.viewProjection, 0);
		frame.set(camera.position, 16);
		frame[19] = 1;
		const ambient = world.lighting?.ambient || 0;
		wgpu3dColor(world.bg, colorScratch, 0);
		frame[20] = colorScratch[0]; frame[21] = colorScratch[1]; frame[22] = colorScratch[2]; frame[23] = ambient;
		frame[24] = width; frame[25] = height; frame[26] = 0; frame[27] = Math.max(1, camera.fog * camera.distance * 8);
		let lightCount = 0;
		for (const light of world.lights || EMPTY_WGPU3D_LIGHTS) {
			if (lightCount >= WGPU3D_LIGHT_CAP) break;
			const o = 28 + lightCount * 8;
			frame[o] = (light.x * width / dpr - width / dpr * 0.5) / minDim;
			frame[o + 1] = (light.y * height / dpr - height / dpr * 0.5) / minDim;
			frame[o + 2] = light.z * depthScale;
			frame[o + 3] = 1;
			frame[o + 4] = light.color?.[0] ?? 1;
			frame[o + 5] = light.color?.[1] ?? 0.9;
			frame[o + 6] = light.color?.[2] ?? 0.7;
			frame[o + 7] = Math.max(0, light.i ?? 1) * 20;
			lightCount++;
		}
		if (typeof cursorLight !== 'undefined' && cursorLight.on && lightCount < WGPU3D_LIGHT_CAP) {
			const o = 28 + lightCount * 8;
			frame[o] = (cursorLight.x * width / dpr - width / dpr * 0.5) / minDim;
			frame[o + 1] = (cursorLight.y * height / dpr - height / dpr * 0.5) / minDim;
			frame[o + 2] = cursorLight.z * depthScale;
			frame[o + 4] = cursorLight.color[0]; frame[o + 5] = cursorLight.color[1]; frame[o + 6] = cursorLight.color[2];
			frame[o + 7] = Math.max(0, cursorLight.i) * 20;
			lightCount++;
		}
		frame[26] = lightCount;
		device.queue.writeBuffer(frameBuffer, 0, frame);
		let layerIndex = 0;
		for (let i = 0; i < world.layers.length && layerIndex < maxLayers; i++) {
			const layer = world.layers[i];
			if (!layer.visible) continue;
			const period = 512 * layer.scale / minDim;
			const frontZ = (i + 0.5) * depthScale;
			const backZ = frontZ + layer.material.thickness * depthScale;
			camera3dTileRange(camera, frontZ, backZ, period, layer.ox / minDim, layer.oy / minDim, Math.max(1, camera.fog * 8), range);
			const instanceCount = Math.min(WGPU3D_INSTANCE_CAP, range.count);
			if (!instanceCount) continue;
			let n = 0;
			for (let y = range.iyMin; y <= range.iyMax && n < instanceCount; y++) for (let x = range.ixMin; x <= range.ixMax && n < instanceCount; x++) {
				tiles[n * 2] = x * period; tiles[n * 2 + 1] = y * period; n++;
			}
			const isSheet = layer.material.thickness === 0;
			const entry = isSheet ? null : meshGpu(layer, camera.meshQuality);
			const mesh = entry?.mesh;
			const slot = isSheet ? slotOf(layer) : slotOf(layer);
			const base = layerIndex * uniformStride / 4;
			layerData[base] = layer.ox / minDim - width / dpr / minDim * 0.5;
			layerData[base + 1] = layer.oy / minDim - height / dpr / minDim * 0.5;
			layerData[base + 2] = (i + 0.5) * depthScale;
			layerData[base + 3] = period;
			layerData[base + 4] = layer.material.thickness * depthScale;
			layerData[base + 5] = layer.material.roughness;
			layerData[base + 6] = layer.material.metallic;
			layerData[base + 7] = layer.opacity;
			layerData[base + 8] = slot;
			layerData[base + 9] = isSheet ? 0 : mesh.originOffset;
			layerData[base + 10] = camera.fog;
			layerData[base + 11] = 0;
			layerData[base + 12] = layerData[base + 13] = layerData[base + 14] = layerData[base + 15] = 1;
			wgpu3dColor(layer.material.emissive, layerData, base + 16);
			layerData[base + 19] = layer.material.emissiveStrength || 0;
			device.queue.writeBuffer(layerBuffer, base * 4, layerData, base * 4, uniformStride);
			const instanceOffset = layerIndex * WGPU3D_INSTANCE_CAP * 8;
			device.queue.writeBuffer(tileBuffer, instanceOffset, tiles, 0, instanceCount * 2 * 4);
			pass.setPipeline(useMsaa ? msaa : solid);
			pass.setBindGroup(0, frameGroup);
			pass.setBindGroup(1, layerGroup, [layerIndex * uniformStride]);
			pass.setVertexBuffer(0, isSheet ? sheetVertex : entry.vertex);
			pass.setVertexBuffer(1, tileBuffer, instanceOffset, WGPU3D_INSTANCE_CAP * 8);
			pass.setIndexBuffer(isSheet ? sheetIndex : entry.index, 'uint32');
			pass.drawIndexed(isSheet ? 6 : mesh.indices.length, instanceCount);
			if (!isSheet && options.wireframe && entry.wire) {
				pass.setPipeline(wire);
				pass.setBindGroup(0, frameGroup);
				pass.setBindGroup(1, layerGroup, [layerIndex * uniformStride]);
				pass.setVertexBuffer(0, entry.vertex);
				pass.setVertexBuffer(1, tileBuffer, instanceOffset, WGPU3D_INSTANCE_CAP * 8);
				pass.setIndexBuffer(entry.wire, 'uint32');
				pass.drawIndexed(mesh.indices.length * 2, instanceCount);
			}
			layerIndex++;
		}
		for (const [layer, entry] of buffers) if (!world.layers.includes(layer)) { destroyBuffers(entry); buffers.delete(layer); }
		pass.end();
	};
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		for (const entry of buffers.values()) destroyBuffers(entry);
		buffers.clear(); releaseTargets();
		frameBuffer.destroy(); layerBuffer.destroy(); tileBuffer.destroy(); sheetVertex.destroy(); sheetIndex.destroy();
	};
	return { render, resize, dispose, get meshCount() { return buffers.size; }, get target() { return target; } };
}

if (typeof module !== 'undefined') module.exports = { createWgpu3dPass, wgpu3dShader, WGPU3D_INSTANCE_CAP, WGPU3D_UNIFORM_BYTES, WGPU3D_LAYER_CAP };
