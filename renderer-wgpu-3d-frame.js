// owns: CPU packing for 3D frame, light, caster and per-layer uniforms
// edit for: 3D lighting controls, uniform layout, visible-layer draw records

const WGPU3D_INSTANCE_CAP = 169;
// Eight placed lights plus the session cursor, matching the other views.
const WGPU3D_LIGHT_CAP = 9;
const WGPU3D_SETTINGS_BASE = 28 + WGPU3D_LIGHT_CAP * 8;
const WGPU3D_FRAME_FLOATS = 256;
const WGPU3D_UNIFORM_BYTES = 128;
const WGPU3D_CASTER_BASE = WGPU3D_SETTINGS_BASE + 20;
const WGPU3D_QUALITY_STEPS = { low: 3, medium: 6, high: 12 };
const EMPTY_WGPU3D_LIGHTS = [];
const EMPTY_WGPU3D_LIGHTING = {};
const WGPU3D_DEFAULT_ANCHOR = [0.5, 0.5];
const WGPU3D_DROP_X = 7;
const WGPU3D_DROP_Y = 11;

function wgpu3dLinearChannel(value) {
	return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function wgpu3dColor(hex, out, offset) {
	const value = Number.parseInt(String(hex || '#000000').slice(1), 16) || 0;
	out[offset] = wgpu3dLinearChannel(((value >> 16) & 255) / 255);
	out[offset + 1] = wgpu3dLinearChannel(((value >> 8) & 255) / 255);
	out[offset + 2] = wgpu3dLinearChannel((value & 255) / 255);
}

function createWgpu3dFrameState(maxLayers, uniformStride) {
	const draws = Array.from({ length: maxLayers }, () => ({
		worldIndex: 0, layerIndex: 0, layerSlot: 0, shadowSlot: 0, instanceOffset: 0,
		instanceCount: 0, isSheet: false, entry: null, mesh: null, translucent: false, dropShadow: false,
	}));
	return {
		frame: new Float32Array(WGPU3D_FRAME_FLOATS),
		layerData: new Float32Array(uniformStride / 4 * maxLayers * 2),
		tiles: new Float32Array(maxLayers * WGPU3D_INSTANCE_CAP * 2),
		draws, count: 0, lightCount: 0, instances: 0,
		range: { ixMin: 0, ixMax: -1, iyMin: 0, iyMax: -1, count: 0 },
		colorScratch: new Float32Array(3),
	};
}

function packWgpu3dLight(frame, offset, light, width, height, dpr, minDim, depthScale) {
	frame[offset] = (light.x * width / dpr - width / dpr * 0.5) / minDim;
	frame[offset + 1] = (light.y * height / dpr - height / dpr * 0.5) / minDim;
	frame[offset + 2] = light.z * depthScale;
	// Folding intensity into RGB leaves a separate sprite radius in the eight-float light record.
	const radius = light.radius ?? 0.3;
	const intensity = Math.max(0, light.i ?? 1) * 20;
	frame[offset + 3] = Math.max(0.05, light.sourceRadius ?? radius);
	frame[offset + 4] = (light.color?.[0] ?? 1) * intensity;
	frame[offset + 5] = (light.color?.[1] ?? 0.9) * intensity;
	frame[offset + 6] = (light.color?.[2] ?? 0.7) * intensity;
	frame[offset + 7] = radius * 0.125;
}

function updateWgpu3dFrame(state, world, camera, width, height, dpr, slotOf, meshOf) {
	const frame = state.frame;
	const minDim = Math.min(width / dpr, height / dpr);
	const lighting = world.lighting || EMPTY_WGPU3D_LIGHTING;
	// Same spacing rule as the Surface frame: the stack keeps its order and depth.
	const depthScale = typeof effectiveDepthScale === 'function' ? effectiveDepthScale(world) : (lighting.depthScale ?? 1);
	const emission = lighting.mode === 'emission';
	const uniformStride = state.layerData.length / (state.draws.length * 2);
	frame.fill(0);
	frame.set(camera.viewProjection, 0);
	frame.set(camera.position, 16);
	frame[19] = 1;
	wgpu3dColor(world.bg, state.colorScratch, 0);
	frame[20] = state.colorScratch[0]; frame[21] = state.colorScratch[1]; frame[22] = state.colorScratch[2];
	frame[23] = lighting.ambient || 0;
	frame[24] = width; frame[25] = height;
	frame[27] = Math.max(1, camera.fog * camera.distance * 8);
	const settings = WGPU3D_SETTINGS_BASE;
	const softness = lighting.softness ?? (typeof DEFAULT_LIGHT_SOFTNESS === 'number' ? DEFAULT_LIGHT_SOFTNESS : 0.02);
	const maxSoftness = typeof MAX_LIGHT_SOFTNESS === 'number' ? MAX_LIGHT_SOFTNESS : 0.04;
	frame[settings] = softness < 0 ? 0 : softness > maxSoftness ? maxSoftness : softness;
	frame[settings + 2] = world.lightShadow === 'off' ? 0 : 1;
	frame[settings + 3] = emission ? 1 : 0;
	frame[settings + 4] = WGPU3D_QUALITY_STEPS[lighting.quality] || WGPU3D_QUALITY_STEPS.medium;
	frame[settings + 5] = emission ? 0 : lighting.indirect || 0;
	frame[settings + 6] = lighting.background ? 1 : 0;
	frame[settings + 8] = world.fade || 0;
	frame[settings + 12] = Math.cos(camera.yaw); frame[settings + 14] = Math.sin(camera.yaw);
	frame[settings + 16] = -Math.sin(camera.pitch) * Math.sin(camera.yaw); frame[settings + 17] = Math.cos(camera.pitch); frame[settings + 18] = Math.sin(camera.pitch) * Math.cos(camera.yaw);
	let lightCount = 0;
	const lights = world.lights || EMPTY_WGPU3D_LIGHTS;
	for (let i = 0; i < lights.length && lightCount < WGPU3D_LIGHT_CAP - 1; i++) {
		packWgpu3dLight(frame, 28 + lightCount * 8, lights[i], width, height, dpr, minDim, depthScale);
		lightCount++;
	}
	if (typeof cursorLight !== 'undefined' && cursorLight.on) {
		packWgpu3dLight(frame, 28 + lightCount * 8, cursorLight, width, height, dpr, minDim, depthScale);
		lightCount++;
	}
	frame[26] = lightCount;
	let visibleCount = 0, carrier = null;
	for (let i = world.layers.length - 1; i >= 0; i--) {
		if (!world.layers[i].visible) continue;
		visibleCount++;
		if (!carrier) carrier = world.layers[i];
	}
	frame[settings + 7] = lighting.deep && carrier ? slotOf(carrier) : -1;
	const rimWidth = lighting.rimWidth ?? 4;
	const tilePx = typeof TILE !== 'undefined' ? TILE : 1024;
	let layerIndex = 0, visibleIndex = 0, instanceCursor = 0;
	for (let i = 0; i < world.layers.length && layerIndex < state.draws.length; i++) {
		const layer = world.layers[i];
		if (!layer.visible) continue;
		const period = 512 * layer.scale / minDim;
		const frontZ = (i + 0.5) * depthScale;
		const thickness = layer.material.thickness * depthScale;
		const backZ = frontZ + thickness;
		const viewOx = layer.ox / minDim - width / (2 * dpr * minDim);
		const viewOy = layer.oy / minDim - height / (2 * dpr * minDim);
		// Fog only tints the mesh; even distant tiles remain visible. Use the frustum and 13×13 cap.
		camera3dTileRange(camera, frontZ, backZ, period, viewOx, viewOy, Infinity, state.range);
		const instanceCount = Math.min(WGPU3D_INSTANCE_CAP, state.range.count);
		if (!instanceCount) continue;
		const isSheet = layer.material.thickness === 0;
		const entry = isSheet ? null : meshOf(layer, camera.meshQuality);
		const mesh = entry?.mesh;
		const slot = slotOf(layer);
		const caster = WGPU3D_CASTER_BASE + layerIndex * 12;
		frame[caster] = viewOx;
		frame[caster + 1] = viewOy;
		frame[caster + 2] = period;
		frame[caster + 3] = frontZ;
		frame[caster + 4] = backZ;
		frame[caster + 5] = slot;
		frame[caster + 6] = layer.opacity;
		frame[caster + 7] = layer.material.edge === 'chamfer' ? 1 : layer.material.edge === 'rounded' ? 2 : 0;
		frame[caster + 8] = (layer.material.edgeWidth ?? 0) / minDim;
		frame[caster + 9] = thickness;
		frame[settings + 1] = layerIndex + 1;
		const base = layerIndex * 2 * uniformStride;
		const shadowBase = base + uniformStride;
		const data = state.layerData;
		data[base] = frame[caster]; data[base + 1] = frame[caster + 1];
		data[base + 2] = frontZ; data[base + 3] = period;
		data[base + 4] = thickness; data[base + 5] = layer.material.roughness;
		data[base + 6] = layer.material.metallic; data[base + 7] = layer.opacity;
		data[base + 8] = slot; data[base + 9] = isSheet ? 0 : mesh.originOffset;
		data[base + 10] = camera.fog; data[base + 11] = layerIndex;
		data[base + 12] = data[base + 13] = data[base + 14] = data[base + 15] = 1;
		wgpu3dColor(layer.material.emissive, data, base + 16);
		data[base + 19] = layer.material.emissiveStrength || 0;
		data[base + 20] = layer.material.transmission ?? 0;
		data[base + 21] = layer.material.rim ?? 0;
		data[base + 22] = rimWidth;
		data[base + 23] = period * minDim / tilePx;
		const dropStrength = emission && world.shadow > 0 ? world.shadow : 0;
		data[base + 24] = visibleCount > 1 ? visibleIndex / (visibleCount - 1) : 0;
		data[base + 25] = 0;
		data[base + 26] = WGPU3D_DROP_X / minDim; data[base + 27] = WGPU3D_DROP_Y / minDim;
		const anchor = layer.lightAnchor || WGPU3D_DEFAULT_ANCHOR;
		data[base + 28] = data[base] + anchor[0] * period;
		data[base + 29] = data[base + 1] + anchor[1] * period;
		data[base + 30] = period * 0.35;
		for (let j = 0; j < 32; j++) data[shadowBase + j] = data[base + j];
		data[shadowBase + 2] = frontZ - Math.max(0.001, thickness * 0.02);
		data[shadowBase + 25] = dropStrength;
		// Tiles pack back to back across layers instead of reserving the 13×13 cap per layer:
		// reads that see only a few repeats upload only those, and every draw reuses one buffer.
		let n = 0;
		const tileBase = instanceCursor * 2;
		for (let y = state.range.iyMin; y <= state.range.iyMax && n < instanceCount; y++) for (let x = state.range.ixMin; x <= state.range.ixMax && n < instanceCount; x++) {
			state.tiles[tileBase + n * 2] = x * period; state.tiles[tileBase + n * 2 + 1] = y * period; n++;
		}
		const draw = state.draws[layerIndex];
		draw.worldIndex = i; draw.layerIndex = layerIndex; draw.layerSlot = base; draw.shadowSlot = shadowBase;
		draw.instanceOffset = instanceCursor * 8; draw.instanceCount = instanceCount;
		instanceCursor += instanceCount;
		draw.isSheet = isSheet; draw.entry = entry; draw.mesh = mesh;
		draw.translucent = layer.opacity < 0.999; draw.dropShadow = dropStrength > 0;
		visibleIndex++;
		layerIndex++;
	}
	state.count = layerIndex;
	state.lightCount = lightCount;
	state.instances = instanceCursor;
	return state;
}

if (typeof module !== 'undefined') module.exports = {
	WGPU3D_INSTANCE_CAP, WGPU3D_LIGHT_CAP, WGPU3D_SETTINGS_BASE, WGPU3D_FRAME_FLOATS, WGPU3D_UNIFORM_BYTES, WGPU3D_CASTER_BASE, WGPU3D_QUALITY_STEPS,
	wgpu3dLinearChannel, wgpu3dColor, createWgpu3dFrameState, updateWgpu3dFrame,
};
