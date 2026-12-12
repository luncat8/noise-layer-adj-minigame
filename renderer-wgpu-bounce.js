// owns: WebGPU one-bounce direct-diffuse and gather passes over reduced-resolution plane buffers
// edit for: bounce WGSL, target uniforms, array views and per-plane draw order

function wgpuSurfaceBounceShader(kind) {
	const gather = kind === 'gather';
	return wgpuCommon + wgpuSurfaceLightingShader() + `
struct Target { plane: vec4f };
${gather ? '@group(0) @binding(3) var directBounce: texture_2d_array<f32>;\n@group(0) @binding(6) var<uniform> targetPlane: Target;' : '@group(0) @binding(3) var<uniform> targetPlane: Target;'}
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	let own = i32(targetPlane.plane.x);
	if (own < 0 || own >= i32(f.bounce.x)) { return vec4f(0.0); }
	${gather ? `
	let ownCov = textureLoad(directBounce, vec2i(p.xy), own, 0).a;
	if (ownCov <= 0.0) { return vec4f(0.0); }
	var P = vec3f((p.xy + vec2f(0.5)) * BOUNCE_STEP / f.view.x, f.bgLight.z);
	if (own < i32(f.view.w)) { P.z = f.planes[own].geo.w; }
	var sum = vec3f(0.0);
	for (var k = 0u; k < u32(f.bounce.x); k++) {
		if (k == u32(own)) { continue; }
		var sourceZ = f.bgLight.z;
		if (k < u32(f.view.w)) { sourceZ = f.planes[k].geo.w; }
		let dz = sourceZ - P.z;
		let reach = clamp(abs(dz) * 0.75, 0.08, 0.8);
		for (var j = 0u; j < ${SURFACE_BOUNCE_SAMPLES}u; j++) {
			let Q = P + vec3f(DISK[j] * reach, dz);
			let q = Q.xy * f.view.x / BOUNCE_STEP;
			let source = textureLoad(directBounce, vec2i(floor(q)), i32(k), 0);
			let dist = length(Q - P);
			let cosine = abs(dz) / max(dist, 1e-6);
			let weight = 1.0 / (dist * dist + MIN_RADIUS * MIN_RADIUS) * cosine * cosine * visibility(P, Q);
			sum += source.rgb * weight;
		}
	}
	return vec4f(sum / ${SURFACE_BOUNCE_SAMPLES}.0, ownCov);
	` : `
	let q = (p.xy + vec2f(0.5)) * BOUNCE_STEP;
	var P = vec3f(q / f.view.x, f.bgLight.z);
	if (own < i32(f.view.w)) { P.z = f.planes[own].geo.w; }
	if (own == i32(f.view.w)) {
		let diffuse = lights(P, f.bg.rgb, vec4f(1.0, 0.5, 0.0, 0.0), vec3f(0.0, 0.0, -1.0), -1, false, vec4f(0.0)).diffuse;
		return vec4f(diffuse, 1.0);
	}
	let pl = f.planes[own];
	let texel = tap(pl, q);
	let cov = clamp(texel.a * pl.mat.x, 0.0, 1.0);
	if (cov <= 0.0) { return vec4f(0.0); }
	let albedo = texel.rgb / max(texel.a, 1e-4);
	let solid = pl.solid.x > 0.0;
	var N = vec3f(0.0, 0.0, -1.0);
	var probe = vec4f(0.0);
	if (solid) {
		let rec = solidReceiver(pl, q);
		P.z = pl.geo.w + rec.x;
		N = rec.yzw;
	} else {
		probe = rimProbe(pl, q, texel.a);
	}
	let diffuse = lights(P, albedo, pl.mat, N, own, solid, probe).diffuse;
	return vec4f(diffuse * cov, cov);
	`}
}
`;
}

async function createWgpuBouncePass({ device, makeGroup, makeBuffer, surfaceBuffer, uniformStride, draw, layerArrayView, sampler, sdfArrayView, sdfSampler, normalArrayView }) {
	const arrayTexture = { visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d-array' } };
	const samplerBinding = { visibility: GPUShaderStage.FRAGMENT, sampler: {} };
	const uniform = { visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } };
	const target = { visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } };
	const directLayout = device.createBindGroupLayout({ entries: [
		{ binding: 0, ...arrayTexture }, { binding: 1, ...samplerBinding }, { binding: 2, ...uniform }, { binding: 3, ...target },
		{ binding: 4, ...arrayTexture }, { binding: 5, ...samplerBinding }, { binding: 7, ...arrayTexture },
	] });
	const gatherLayout = device.createBindGroupLayout({ entries: [
		{ binding: 0, ...arrayTexture }, { binding: 1, ...samplerBinding }, { binding: 2, ...uniform }, { binding: 3, ...arrayTexture },
		{ binding: 4, ...arrayTexture }, { binding: 5, ...samplerBinding }, { binding: 7, ...arrayTexture }, { binding: 6, ...target },
	] });
	const makePipeline = async (kind) => {
		const shader = device.createShaderModule({ code: wgpuSurfaceBounceShader(kind) });
		const layout = device.createPipelineLayout({ bindGroupLayouts: [kind === 'gather' ? gatherLayout : directLayout] });
		return device.createRenderPipelineAsync({
			layout, vertex: { module: shader, entryPoint: 'vertex' },
			fragment: { module: shader, entryPoint: 'fragment', targets: [{ format: 'rgba16float' }] },
			primitive: { topology: 'triangle-list' },
		});
	};
	const [directPipeline, gatherPipeline] = await Promise.all([makePipeline('direct'), makePipeline('gather')]);
	const targetBuffer = makeBuffer(uniformStride * (MAX_LAYERS + 1));
	const targetData = new Float32Array(uniformStride / 4 * (MAX_LAYERS + 1));
	for (let i = 0; i <= MAX_LAYERS; i++) targetData[i * uniformStride / 4] = i;
	device.queue.writeBuffer(targetBuffer, 0, targetData);
	let directGroup = null, gatherGroup = null, directViews = null, gatherViews = null;
	return {
		setViews(direct, gather, directArrayView) {
			if (direct === directViews && gather === gatherViews) return;
			directViews = direct; gatherViews = gather;
			directGroup = makeGroup(directPipeline, [
				{ binding: 0, resource: layerArrayView }, { binding: 1, resource: sampler },
				{ binding: 2, resource: { buffer: surfaceBuffer } }, { binding: 3, resource: { buffer: targetBuffer, size: 16 } },
				{ binding: 4, resource: sdfArrayView }, { binding: 5, resource: sdfSampler }, { binding: 7, resource: normalArrayView },
			]);
			gatherGroup = makeGroup(gatherPipeline, [
				{ binding: 0, resource: layerArrayView }, { binding: 1, resource: sampler },
				{ binding: 2, resource: { buffer: surfaceBuffer } }, { binding: 3, resource: directArrayView },
				{ binding: 4, resource: sdfArrayView }, { binding: 5, resource: sdfSampler }, { binding: 7, resource: normalArrayView }, { binding: 6, resource: { buffer: targetBuffer, size: 16 } },
			]);
		},
		render(encoder, count) {
			for (let i = 0; i < count; i++) draw(encoder, directViews[i], directPipeline, directGroup, i * uniformStride);
			for (let i = 0; i < count; i++) draw(encoder, gatherViews[i], gatherPipeline, gatherGroup, i * uniformStride);
		},
	};
}

if (typeof module !== 'undefined') module.exports = { wgpuSurfaceBounceShader, createWgpuBouncePass };
