// owns: WebGPU 3D pipeline, instancing, resize, mesh-cache and disposal regressions
// edit for: 3D render contracts and GPU resource lifecycle
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWgpu3dPass, wgpu3dShader, wgpu3dSpriteShader } = require('../renderer-wgpu-3d.js');
Object.assign(globalThis, require('../camera3d.js'), require('../renderer-wgpu-3d-frame.js'));
const { WGPU3D_UNIFORM_BYTES, WGPU3D_INSTANCE_CAP } = require('../renderer-wgpu-3d-frame.js');

globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, VERTEX: 4, INDEX: 8 };
globalThis.GPUTextureUsage = { RENDER_ATTACHMENT: 1 };
globalThis.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2 };

function harness() {
	const calls = { buffers: [], textures: [], pipelines: [], passes: [], groups: [], writes: [] };
	const device = {
		limits: { minUniformBufferOffsetAlignment: 256 },
		createBuffer(desc) {
			const buffer = { ...desc, destroy() { buffer.destroyed = true; } };
			calls.buffers.push(buffer); return buffer;
		},
		createTexture(desc) {
			const texture = { ...desc, destroy() { texture.destroyed = true; }, createView() { return { texture }; } };
			calls.textures.push(texture); return texture;
		},
		createBindGroupLayout: (desc) => desc,
		createPipelineLayout: (desc) => desc,
		createBindGroup: (desc) => { calls.groups.push(desc); return desc; },
		createShaderModule: (desc) => desc,
		async createRenderPipelineAsync(desc) { calls.pipelines.push(desc); return { ...desc }; },
		queue: {
			writeBuffer(buffer, offset, data, dataOffset = 0, size = data.length - dataOffset) {
				const bytesPerElement = data.BYTES_PER_ELEMENT || 1;
				if (dataOffset + size > data.length) throw new RangeError('writeBuffer source range exceeds the typed array');
				const bytes = size * bytesPerElement;
				if (offset + bytes > buffer.size) throw new RangeError('writeBuffer destination range exceeds the GPU buffer');
				calls.writes.push({ buffer, offset, data, dataOffset, size, bytes });
			},
		},
	};
	const encoder = {
		beginRenderPass(desc) {
			const draw = { desc, draws: [] }; calls.passes.push(draw);
			return {
				setPipeline(pipeline) { draw.pipeline = pipeline; },
				setBindGroup(index, group, offsets) { draw.groups = draw.groups || []; draw.groups.push({ index, group, offsets }); },
				setVertexBuffer(index, buffer, offset) { draw.vertexBuffers = draw.vertexBuffers || []; draw.vertexBuffers[index] = { buffer, offset }; },
				setIndexBuffer(buffer, format) { draw.index = { buffer, format }; },
				drawIndexed(indexCount, instanceCount) { draw.draws.push({ indexCount, instanceCount }); },
				draw(vertexCount, instanceCount) { draw.draws.push({ vertexCount, instanceCount }); },
				end() { draw.ended = true; },
			};
		},
	};
	return { calls, device, encoder };
}

const meshFor = () => ({
	vertices: new Float32Array([0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 1]),
	indices: new Uint32Array([0, 1, 2]), triCount: 1, originOffset: 0.002, sheet: false, version: 0,
});
const makeLayer = () => ({ visible: true, scale: 1, ox: 0, oy: 0, opacity: 1, material: { thickness: 0.5, roughness: 0.35, metallic: 0.2 }, mesh3d: meshFor(), pix: new Uint8ClampedArray(16) });

function installFrameMath() {
	globalThis.layerMesh3d = (layer) => layer.mesh3d;
	globalThis.camera3dTileRange = (_camera, _z0, _z1, _period, _ox, _oy, _fog, out) => {
		out.ixMin = -1; out.ixMax = 0; out.iyMin = 0; out.iyMax = 0; out.count = 2; return out;
	};
}

test('3D WGSL, uniform layout, depth and optional MSAA pipeline contracts', async () => {
	installFrameMath();
	const h = harness();
	const p = await createWgpu3dPass({ device: h.device, layerArrayView: {}, sampler: {}, sdfArrayView: {}, sdfSampler: {}, normalArrayView: {}, slotOf: () => 3 });
	assert.equal(WGPU3D_UNIFORM_BYTES, 128);
	assert.match(wgpu3dShader, /texture_2d_array/);
	assert.match(wgpu3dShader, /normalize\(frame\.camera\.xyz - receiver\)/);
	assert.match(wgpu3dShader, /fn solidNormal3d/);
	assert.match(wgpu3dShader, /textureSampleLevel\(normalField/);
	assert.doesNotMatch(wgpu3dShader, /receiver\s*=\s*solid\.position/);
	assert.match(wgpu3dShader, /out\.normal = normal;/);
	assert.match(wgpu3dShader, /fn shadowSelfNormal/);
	assert.match(wgpu3dShader, /rayP \+= rayNormal \* bias/);
	assert.match(wgpu3dShader, /shadowOcclusion\(receiver, frame\.lights\[i\]\.position\.xyz, own\)/);
	assert.match(wgpu3dShader, /distribution\(nh, rough\)/);
	assert.match(wgpu3dShader, /fn shadowOcclusion/);
	assert.match(wgpu3dShader, /fn shadowSlabBlock/);
	assert.match(wgpu3dShader, /sdfField/);
	assert.match(wgpu3dShader, /edgeHeight3d/);
	assert.match(wgpu3dShader, /else if \(frame\.emission\.x > 0\.0\)/, 'Solid layers honour the shared depth fade');
	assert.doesNotMatch(wgpu3dShader, /frame\.shadow\.w > 0\.5 && layer\.style\.y <= 0\.0/, 'the deep emitter is not emission-gated');
	assert.match(wgpu3dSpriteShader, /spriteVertex/);
	assert.match(wgpu3dSpriteShader, /instance_index/);
	assert.match(wgpu3dSpriteShader, /@location\(1\) @interpolate\(flat\) light: u32/);
	assert.deepEqual(h.calls.pipelines.map((v) => v.multisample.count).sort(), [1, 1, 1, 1, 1, 4, 4, 4, 4]);
	assert.ok(h.calls.pipelines.some((v) => v.fragment.entryPoint === 'backgroundFragment' && v.depthStencil.depthCompare === 'always'));
	assert.ok(h.calls.pipelines.every((v) => v.depthStencil.format === 'depth24plus'));
	assert.ok(h.calls.pipelines[0].vertex.buffers[1].stepMode === 'instance');
	const sprite = h.calls.pipelines.find((v) => v.vertex.entryPoint === 'spriteVertex');
	assert.equal(sprite.depthStencil.depthWriteEnabled, false);
	assert.equal(sprite.depthStencil.depthCompare, 'less-equal');
	p.dispose();
	assert.ok(h.calls.buffers.every((b) => b.destroyed));
});

test('mesh uploads are cached, one indexed instanced draw per layer, and removed meshes are evicted', async () => {
	installFrameMath();
	const h = harness();
	const p = await createWgpu3dPass({ device: h.device, layerArrayView: {}, sampler: {}, normalArrayView: {}, slotOf: () => 2 });
	const a = makeLayer(), b = makeLayer();
	const world = { layers: [a, b], lights: [], lighting: { depthScale: 0.2, ambient: 0.1 } };
	const camera = createCamera3d(world);
	camera.meshQuality = 'low'; camera.fog = 0.5;
	p.render(h.encoder, {}, world, camera, { width: 800, height: 600, dpr: 1, msaa: true });
	const layerUniformWrites = h.calls.writes.filter((write) => write.data.length === 768);
	assert.deepEqual(layerUniformWrites.slice(0, 1).map(({ offset, dataOffset, size, bytes }) => [offset, dataOffset, size, bytes]), [[0, 0, 256, 1024]], 'both draw slots for two layers upload in one bounded write');
	const tileWrites = h.calls.writes.filter((write) => write.buffer.size === 6 * WGPU3D_INSTANCE_CAP * 8);
	// Two layers with two visible tiles each pack back to back, so the upload is four instances.
	assert.deepEqual(tileWrites.slice(0, 1).map(({ size, bytes }) => [size, bytes]), [[4 * 2, 4 * 8]], 'instance uploads use Float32 element counts, not byte counts');
	assert.equal(h.calls.passes[0].draws.length, 2);
	assert.deepEqual(h.calls.passes[0].draws.map((d) => [d.indexCount, d.instanceCount]), [[3, 2], [3, 2]], 'one solid instanced draw per layer, no edge pass');
	assert.equal(h.calls.passes[0].desc.colorAttachments[0].resolveTarget !== undefined, true);
	assert.equal(h.calls.passes[0].desc.depthStencilAttachment.view.texture.sampleCount, 4);
	const allMeshUsage = h.calls.buffers.filter((v) => v.usage & (GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX));
	const meshBuffers = allMeshUsage.slice(4);
	assert.equal(allMeshUsage.length, 8, 'two cached mesh vertex/index pairs plus the shared instance/sheet/sprite buffers');
	p.render(h.encoder, {}, world, camera, { width: 800, height: 600, dpr: 1 });
	assert.equal(h.calls.buffers.filter((v) => v.usage & (GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX)).length, 8, 'a solid pass never allocates edge indices');
	const [vertex, index] = meshBuffers;
	const writes = h.calls.writes.length;
	a.mesh3d.version++;
	p.render(h.encoder, {}, world, camera, { width: 800, height: 600, dpr: 1 });
	assert.equal(h.calls.writes.filter((w, i) => i >= writes && w.buffer === vertex).length, 1, 'refit uploads only the vertex buffer');
	assert.equal(h.calls.writes.filter((w, i) => i >= writes && w.buffer === index).length, 0);
	assert.equal(h.calls.buffers.filter((v) => v.usage & (GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX)).length, 8);
	const old = a.mesh3d;
	a.mesh3d = meshFor();
	p.render(h.encoder, {}, world, camera, { width: 900, height: 600, dpr: 1 });
	assert.notEqual(old, a.mesh3d);
	assert.equal(h.calls.textures.filter((t) => t.format === 'depth24plus').length, 3, 'resize rebuilds single-sample depth; MSAA depth is retained for reuse');
	assert.ok(meshBuffers.slice(0, 2).every((v) => v.destroyed), 'replaced mesh GPU buffers are destroyed');
	world.layers = [a];
	p.render(h.encoder, {}, world, camera, { width: 900, height: 600, dpr: 1 });
	assert.ok(meshBuffers.slice(2, 4).every((v) => v.destroyed), 'removed layer mesh buffers are destroyed');
	assert.ok(h.calls.passes.every((v) => v.ended));
	assert.ok(h.calls.writes.some((v) => v.bytes === 1024), 'paired layer slots upload in one bounded region');
	assert.ok(WGPU3D_INSTANCE_CAP >= 2);
	p.dispose(); p.dispose();
	assert.ok(h.calls.buffers.every((v) => v.destroyed));
	assert.ok(h.calls.textures.every((v) => v.destroyed));
});

test('wireframe view draws only instanced edge lines, no solid fill and no drop shadow', async () => {
	installFrameMath();
	const h = harness();
	const p = await createWgpu3dPass({ device: h.device, layerArrayView: {}, sampler: {}, normalArrayView: {}, slotOf: () => 0 });
	const world = { layers: [makeLayer()], lights: [], lighting: { depthScale: 0.2 }, shadow: 0.4 };
	const camera = createCamera3d(world);
	camera.meshQuality = 'low';
	p.render(h.encoder, {}, world, camera, { width: 800, height: 600, dpr: 1, wireOnly: true });
	const draws = h.calls.passes[0].draws;
	assert.deepEqual(draws.map((d) => [d.indexCount, d.instanceCount]), [[6, 2]], 'edges only: skip the solid and the drop-shadow pass');
	assert.equal(h.calls.passes[0].pipeline.primitive.topology, 'line-list', 'edges use the line-list pipeline');
	assert.equal(h.calls.passes[0].pipeline.depthStencil.depthWriteEnabled, false, 'lines never write depth');
	assert.equal(h.calls.passes[0].groups[1].offsets[0], 0, 'edges shade with the layer slot, never the shadow slot');
	p.render(h.encoder, {}, world, camera, { width: 800, height: 600, dpr: 1 });
	assert.deepEqual(h.calls.passes[1].draws.map((d) => d.indexCount), [3], 'a plain 3D pass draws only the solid fill');
	p.dispose();
});

test('layer uniform uploads use element offsets and stay in bounds across the full layer stack', async () => {
	installFrameMath();
	const h = harness();
	const p = await createWgpu3dPass({ device: h.device, layerArrayView: {}, sampler: {}, normalArrayView: {}, slotOf: () => 1 });
	const layers = Array.from({ length: 6 }, makeLayer);
	for (const layer of layers) layer.material.thickness = 0;
	const world = { layers, lighting: { depthScale: 0.2 }, lights: [] };
	const camera = createCamera3d(world);
	p.render(h.encoder, {}, world, camera, { width: 200, height: 100, dpr: 1 });
	const writes = h.calls.writes.filter((write) => write.data.length === 768);
	assert.deepEqual(writes.map(({ offset, dataOffset, size, bytes }) => [offset, dataOffset, size, bytes]), [[0, 0, 768, 3072]]);
	assert.ok(writes.every(({ data, dataOffset, size, bytes }) => dataOffset + size <= data.length && bytes === size * Float32Array.BYTES_PER_ELEMENT));
	p.dispose();
});

test('zero-thickness layers draw alpha-tested instanced sheets without building mesh buffers', async () => {
	installFrameMath();
	const h = harness();
	const p = await createWgpu3dPass({ device: h.device, layerArrayView: {}, sampler: {}, normalArrayView: {}, slotOf: () => 1 });
	const layer = makeLayer(); layer.material.thickness = 0;
	const world = { layers: [layer], lighting: { depthScale: 0.2 }, lights: [] };
	const camera = createCamera3d(world);
	camera.meshQuality = 'medium'; camera.fog = 0;
	p.render(h.encoder, {}, world, camera, { width: 200, height: 100, dpr: 1 });
	assert.deepEqual(h.calls.passes[0].draws, [{ indexCount: 6, instanceCount: 2 }]);
	assert.equal(p.meshCount, 0);
	p.dispose();
});

test('point-light sprites draw once per light after the mesh draws, depth-tested without depth writes', async () => {
	installFrameMath();
	const h = harness();
	const p = await createWgpu3dPass({ device: h.device, layerArrayView: {}, sampler: {}, sdfArrayView: {}, sdfSampler: {}, normalArrayView: {}, slotOf: () => 0 });
	const layer = makeLayer();
	const world = { layers: [layer], lights: [{ x: 0.5, y: 0.5, z: 0, i: 1, color: [1, 0.9, 0.7], radius: 0.3 }], lighting: { depthScale: 0.2, ambient: 0.1, softness: 0.3 } };
	const camera = createCamera3d(world);
	p.render(h.encoder, {}, world, camera, { width: 200, height: 100, dpr: 1 });
	const draws = h.calls.passes[0].draws;
	assert.deepEqual(draws[0], { indexCount: 3, instanceCount: 2 });
	assert.deepEqual(draws[draws.length - 1], { vertexCount: 6, instanceCount: 1 });
	p.dispose();
});
