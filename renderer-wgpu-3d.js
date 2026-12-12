// owns: WebGPU perspective mesh pipelines, smooth field receivers, instanced tiles and GPU mesh lifecycle
// edit for: 3D depth/MSAA, mesh uploads, receiver normals, materials, shadows and tile draws

const WGPU3D_LAYER_CAP = 6;
const WGPU3D_SHADOW_STEP_CAP = 12;
const WGPU3D_WIRE_INDEX_CAP = 300000;

const wgpu3dFrameWGSL = `
const LIGHT_CAP = 9;
struct Light { position: vec4f, color: vec3f, spriteRadius: f32 };
struct Caster { a: vec4f, b: vec4f, c: vec4f };
struct Frame {
	vp: mat4x4f, camera: vec4f, ambient: vec4f, viewport: vec4f,
	lights: array<Light, LIGHT_CAP>, shadow: vec4f, lighting: vec4f, emission: vec4f,
	right: vec4f, up: vec4f, casters: array<Caster, 6>,
};
@group(0) @binding(0) var<uniform> frame: Frame;
`;

const wgpu3dShader = wgpu3dFrameWGSL + `
struct Layer {
	origin: vec4f, material: vec4f, misc: vec4f, tint: vec4f, emission: vec4f,
	pad: vec4f, style: vec4f, source: vec4f,
};
@group(0) @binding(1) var layers: texture_2d_array<f32>;
@group(0) @binding(2) var tileSampler: sampler;
@group(0) @binding(3) var sdfField: texture_2d_array<f32>;
@group(0) @binding(4) var sdfSampler: sampler;
@group(0) @binding(5) var normalField: texture_2d_array<f32>;
@group(1) @binding(0) var<uniform> layer: Layer;
struct VertexOut { @builtin(position) clip: vec4f, @location(0) world: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f };
@vertex fn vertex(@location(0) pos: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) tileOffset: vec2f) -> VertexOut {
	var out: VertexOut;
	let period = layer.origin.w;
	let dropOffset = select(vec2f(0.0), layer.style.zw, layer.style.y > 0.0);
	let xy = (pos.xy + vec2f(layer.misc.y)) * period + layer.origin.xy + tileOffset + dropOffset;
	let z = layer.origin.z + pos.z * layer.material.x;
	out.world = vec3f(xy, z);
	out.clip = frame.vp * vec4f(out.world, 1.0);
	out.normal = normal;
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
// Border-distance rim profile in CSS px, mirroring the Surface rim band.
fn rimProfile3d(dist: f32, width: f32) -> f32 {
	if (!(width > 0.0) || !(dist >= 0.0)) { return 0.0; }
	var body = 1.0;
	if (width > 2.0 && dist > 2.0) {
		let t = (width - dist) / (width - 2.0);
		body = select(0.0, pow(max(t, 0.0), 1.5), t > 0.0);
	}
	var outer = width + 0.5 - dist;
	outer = clamp(outer, 0.0, 1.0);
	outer = outer * outer * (3.0 - 2.0 * outer);
	return (1.0 + 0.55 * exp(-dist / 0.9)) * body * outer;
}
fn sdfTap(c: Caster, q: vec2f) -> f32 {
	return textureSampleLevel(sdfField, sdfSampler, (q - c.a.xy) / c.a.z, i32(c.b.y), 0.0).r;
}
fn alphaTap(c: Caster, q: vec2f) -> f32 {
	return textureSampleLevel(layers, tileSampler, (q - c.a.xy) / c.a.z, i32(c.b.y), 0.0).a;
}
fn profileDistance3d(raw: f32, smoothed: f32, feature: f32) -> f32 {
	let d = max(raw, 0.0);
	if (feature < 63.99 && d >= feature - 0.25) { return feature; }
	let a = clamp(d / 3.0, 0.0, 1.0);
	let b = clamp((feature - 4.0) / 4.0, 0.0, 1.0);
	let weight = a * a * (3.0 - 2.0 * a) * b * b * (3.0 - 2.0 * b);
	return max(0.0, d + clamp(smoothed - d, -2.0, 2.0) * weight);
}
fn profileBand3d(width: f32, feature: f32) -> f32 {
	return select(min(width, max(0.25, feature)), width, feature >= 63.99);
}
// Matching face bevels leave a small central wall at the contour.
fn edgeHeight3d(profile: f32, u: f32, thickness: f32) -> f32 {
	if (u >= 1.0 || profile < 0.5) { return 0.0; }
	let face = thickness * 0.4;
	if (u <= 0.0) { return face; }
	if (profile < 1.5) { return face * (1.0 - u); }
	let t = 1.0 - u;
	return face * (1.0 - sqrt(max(0.0, 1.0 - t * t)));
}
// RG supplies continuous lateral direction; B smooths the profile and A caps narrow features.
// The rasterized receiver position stays authoritative; the exact EDT remains the topology/shadow metric.
fn solidNormal3d(P: vec3f, fallback: vec3f, uv: vec2f, c: Caster) -> vec3f {
	if (c.b.w < 0.5 || !(c.c.x > 0.0)) { return fallback; }
	let thickness = c.c.y;
	let face = thickness * 0.4;
	let back = P.z > c.a.w + thickness * 0.5;
	let height = clamp(select(P.z - c.a.w, c.b.x - P.z, back), 0.0, thickness * 0.5);
	if (height <= thickness * 0.00001) { return vec3f(0.0, 0.0, select(-1.0, 1.0, back)); }
	let field = textureSampleLevel(normalField, sdfSampler, uv, i32(c.b.y), 0.0);
	let fieldLength = length(field.rg);
	if (!(fieldLength > 0.01)) { return fallback; }
	if (height > face + thickness * 0.0001) { return normalize(vec3f(field.rg / fieldLength, 0.0)); }
	let feature = select(field.a, 64.0, field.a <= 0.0);
	let width = c.c.x * 1024.0 / c.a.z;
	let band = profileBand3d(width, feature);
	let raw = textureSampleLevel(sdfField, sdfSampler, uv, i32(c.b.y), 0.0).r;
	let u = clamp(profileDistance3d(raw, field.b, feature) / band, 0.0, 1.0);
	if (u >= 1.0) { return vec3f(0.0, 0.0, select(-1.0, 1.0, back)); }
	let t = 1.0 - u;
	let bevel = band * c.a.z / 1024.0;
	let slope = select(-face / bevel, -(face / bevel) * t / sqrt(max(1e-8, 1.0 - t * t)), c.b.w > 1.5);
	return normalize(vec3f(-slope * field.x / fieldLength, -slope * field.y / fieldLength, select(-1.0, 1.0, back)));
}
// Periodic slab occlusion through one caster [z, z1], mirroring the Surface shadow march.
fn shadowSlabBlock(c: Caster, P: vec3f, S: vec3f, dz: f32, loIn: f32, hi: f32, isSelf: bool) -> f32 {
	var lo = loIn;
	let thickness = c.c.y;
	var span = length(S.xy - P.xy) * (hi - lo) * 1024.0 / c.a.z;
	if (isSelf) {
		if (!(span > 2.0)) { return 0.0; }
		lo += (hi - lo) * (2.0 / span);
		span -= 2.0;
	}
	let band = c.c.x * 1024.0 / c.a.z;
	let bias = select(0.0, thickness * 0.02, isSelf);
	let taps = select(1i, max(1i, min(i32(frame.lighting.x), ${WGPU3D_SHADOW_STEP_CAP}i)), span > 1.0);
	let stepK = (hi - lo) / f32(taps);
	let zA = P.z + lo * dz - c.a.w;
	let zB = P.z + hi * dz - c.a.w;
	let zMin = min(zA, zB);
	let zMax = max(zA, zB);
	var block = 0.0;
	for (var si = 0i; si < taps; si++) {
		let k = lo + stepK * (f32(si) + 0.5);
		let q = P.xy + k * (S.xy - P.xy);
		let texels = sdfTap(c, q);
		if (texels <= -0.5) { continue; }
		let zRel = P.z + k * dz - c.a.w;
		if (band > 0.0 && texels < band + 2.0) {
			let field = textureSampleLevel(normalField, sdfSampler, (q - c.a.xy) / c.a.z, i32(c.b.y), 0.0);
			let feature = select(field.a, 64.0, field.a <= 0.0);
			let effective = profileBand3d(band, feature);
			let distance = profileDistance3d(texels, field.b, feature);
			let hFront = edgeHeight3d(c.b.w, max(distance, 0.0) / effective, thickness);
			let hBack = thickness - hFront;
			if (taps == 1i) {
				if (zMax <= hFront + bias || zMin >= hBack - bias) { continue; }
			} else if (zRel <= hFront + bias || zRel >= hBack - bias) { continue; }
		} else if (isSelf && ((taps == 1i && (zMax <= bias || zMin >= thickness - bias)) || (taps != 1i && (zRel <= bias || zRel >= thickness - bias)))) {
			continue;
		}
		let hit = min(texels + 0.5, 1.0);
		if (hit > block) {
			block = hit;
			if (block >= 1.0) { return 1.0; }
		}
	}
	return block;
}
fn shadowSelfNormal(c: Caster, P: vec3f) -> vec3f {
	let e = vec2f(3.0 / 1024.0, 0.0);
	let slot = i32(c.b.y);
	let gx = sdfTap(c, P.xy + e * c.a.z) - sdfTap(c, P.xy - e * c.a.z);
	let gy = sdfTap(c, P.xy + e.yx * c.a.z) - sdfTap(c, P.xy - e.yx * c.a.z);
	let length = length(vec2f(gx, gy));
	let lateral = select(vec2f(0.0), -vec2f(gx, gy) / max(length, 1e-8), length > 1e-8);
	return normalize(vec3f(lateral, 0.0) + vec3f(0.0, 0.0, select(-1.0, 1.0, P.z > c.a.w + c.c.y * 0.5)));
}
fn shadowOcclusion(P: vec3f, S: vec3f, own: i32) -> f32 {
	var t = 1.0;
	for (var j = 0u; j < u32(frame.shadow.y); j++) {
		let c = frame.casters[j];
		let isSelf = i32(j) == own;
		var rayP = P;
		if (isSelf && c.b.x > c.a.w) {
			let rayNormal = shadowSelfNormal(c, P);
			let grazing = 1.0 - max(dot(rayNormal, normalize(S - P)), 0.0);
			let bias = (3.0 + 6.0 * grazing) * c.a.z / 1024.0;
			rayP += rayNormal * bias;
		}
		let dz = S.z - rayP.z;
		if (!(c.b.x > c.a.w)) {
			if (isSelf || dz == 0.0) { continue; }
			let k = (c.a.w - rayP.z) / dz;
			if (k <= 0.0 || k >= 1.0) { continue; }
			t *= 1.0 - clamp(alphaTap(c, rayP.xy + k * (S.xy - rayP.xy)) * c.b.z, 0.0, 1.0);
			if (t == 0.0) { return 0.0; }
			continue;
		}
		if (isSelf && rayP.z <= c.a.w && S.z <= c.a.w) { continue; }
		var lo = 0.0;
		var hi = 1.0;
		if (dz == 0.0) {
			if (rayP.z < c.a.w || rayP.z > c.b.x) { continue; }
		} else {
			let lo0 = (c.a.w - rayP.z) / dz;
			let hi0 = (c.b.x - rayP.z) / dz;
			lo = clamp(min(lo0, hi0), 0.0, 1.0);
			hi = clamp(max(lo0, hi0), 0.0, 1.0);
			if (hi <= lo || max(lo0, hi0) <= 0.0 || min(lo0, hi0) >= 1.0) { continue; }
		}
		let block = shadowSlabBlock(c, rayP, S, dz, lo, hi, isSelf);
		if (block <= 0.0) { continue; }
		t *= 1.0 - block * c.b.z;
		if (t == 0.0) { return 0.0; }
	}
	return t;
}
@fragment fn fragment(input: VertexOut) -> @location(0) vec4f {
	let uv = fract(input.uv);
	let tex = textureSampleLevel(layers, tileSampler, uv, i32(layer.misc.x), 0.0);
	if (tex.a < 0.08) { discard; }
	let albedo = tex.rgb / max(tex.a, 1e-3) * layer.tint.rgb;
	var receiver = input.world;
	var n = normalize(input.normal);
	let own = i32(layer.misc.w);
	let caster = frame.casters[own];
	if (layer.material.x > 0.0 && caster.b.w > 0.5 && caster.c.x > 0.0) {
		let dropOffset = select(vec2f(0.0), layer.style.zw, layer.style.y > 0.0);
		let geometryUv = fract((receiver.xy - layer.origin.xy - dropOffset) / layer.origin.w);
		n = solidNormal3d(receiver, n, geometryUv, caster);
	}
	let v = normalize(frame.camera.xyz - receiver);
	let metallic = clamp(layer.material.z, 0.0, 1.0);
	let rough = clamp(layer.material.y, 0.08, 1.0);
	let f0 = mix(vec3f(0.04), albedo, metallic);
	let transmission = clamp(layer.pad.x, 0.0, 1.0);
	let rim = clamp(layer.pad.y, 0.0, 1.0);
	// Neutral ambient like the Surface reference: tinting it with the background colour crushed every side that
	// faced away from a source to black, which reads as a shadow that should not be there.
	var color = albedo * frame.ambient.w * (1.0 - metallic) * (0.8 + 0.2 * abs(n.y));
	if (frame.shadow.w > 0.5) {
		color = albedo;
	} else {
	for (var i = 0; i < LIGHT_CAP; i++) {
		if (f32(i) >= frame.viewport.z) { break; }
		let delta = frame.lights[i].position.xyz - receiver;
		let distance = length(delta);
		let l = delta / max(distance, 1e-4);
		let nlRaw = dot(n, l);
		let nl = max(nlRaw, 0.0);
		let hasThin = transmission > 0.0 || rim > 0.0;
		if (nlRaw <= 0.0 && !hasThin) { continue; }
		let h = normalize(v + l);
		let nv = max(dot(n, v), 1e-4);
		let nh = max(dot(n, h), 0.0);
		let vh = max(dot(v, h), 0.0);
		let f = fresnel(vh, f0);
		let spec = distribution(nh, rough) * smith(nl, rough) * smith(nv, rough) * f / max(4.0 * nl * nv, 1e-4);
		let radius = frame.lights[i].position.w;
		let attenuation = 1.0 / (distance * distance + radius * radius);
		let radiance = frame.lights[i].color * attenuation;
		var vis = 1.0;
		if (frame.shadow.z > 0.5) {
			vis = shadowOcclusion(receiver, frame.lights[i].position.xyz, own);
			if (frame.shadow.x > 0.0 && frame.lighting.x > 3.0) {
				let reach = frame.shadow.x * radius;
				let S = frame.lights[i].position.xyz;
				vis = (vis + shadowOcclusion(receiver, S + vec3f(reach, 0.0, 0.0), own)
					+ shadowOcclusion(receiver, S + vec3f(-reach, 0.0, 0.0), own)
					+ shadowOcclusion(receiver, S + vec3f(0.0, reach, 0.0), own)
					+ shadowOcclusion(receiver, S + vec3f(0.0, -reach, 0.0), own)) / 5.0;
			}
		}
		var directDiffuse = vec3f(0.0);
		if (nl > 0.0) {
			directDiffuse = albedo * (vec3f(1.0) - f) * (1.0 - metallic) / 3.14159265 * radiance * nl * vis;
			color += directDiffuse + spec * radiance * nl * vis;
			if (layer.material.x > 0.0 && rim > 0.0) {
				let sdfTexels = textureSampleLevel(sdfField, sdfSampler, uv, i32(layer.misc.x), 0.0).r;
				let profile = rimProfile3d(abs(sdfTexels) * layer.pad.w, layer.pad.z);
				let lateral = length(n.xy);
				var facing = 1.0;
				if (lateral > 1e-6) {
					let lobe = dot(n.xy, l.xy) / (lateral * max(length(l.xy), 1e-6) * 0.5);
					facing = 0.06 + 0.94 * clamp(lobe, 0.0, 1.0);
				}
				let tint = albedo + (vec3f(1.0) - albedo) * 0.12;
				color += tint * 4.5 * rim * profile * facing / 3.14159265 * radiance * vis;
			}
		} else if (hasThin) {
			var back = albedo * transmission * (-nlRaw) / 3.14159265;
			if (rim > 0.0) {
				let sdfTexels = textureSampleLevel(sdfField, sdfSampler, uv, i32(layer.misc.x), 0.0).r;
				let distCss = abs(sdfTexels) * layer.pad.w;
				let profile = rimProfile3d(distCss, layer.pad.z);
				let tint = albedo + (vec3f(1.0) - albedo) * 0.12;
				back += tint * 4.5 * rim * profile / 3.14159265;
			}
			color += back * radiance * vis;
		}
		if (frame.lighting.y > 0.0 && nl > 0.0) {
			let planeZ = layer.origin.z + layer.material.x * 0.5;
			let bounceDelta = vec3f(delta.xy, 2.0 * planeZ - frame.lights[i].position.z - receiver.z);
			let bounceDistance = length(bounceDelta);
			let bounceL = bounceDelta / max(bounceDistance, 1e-4);
			let bounceNl = max(dot(n, bounceL), 0.0);
			if (bounceNl > 0.0) {
				let bounceH = normalize(v + bounceL);
				let bounceNv = max(dot(n, v), 1e-4);
				let bounceNh = max(dot(n, bounceH), 0.0);
				let bounceVh = max(dot(v, bounceH), 0.0);
				let bounceF = fresnel(bounceVh, f0);
				let bounceSpec = distribution(bounceNh, rough) * smith(bounceNl, rough) * smith(bounceNv, rough) * bounceF / max(4.0 * bounceNl * bounceNv, 1e-4);
				let bounceAttenuation = 1.0 / (bounceDistance * bounceDistance + radius * radius);
				let bounceRadiance = frame.lights[i].color * bounceAttenuation;
				let bounceColor = (albedo * (vec3f(1.0) - bounceF) * (1.0 - metallic) / 3.14159265 + bounceSpec) * bounceRadiance * bounceNl;
				color += min(bounceColor * (frame.lighting.y * 0.5), directDiffuse);
			}
		}
	}
	}
	let opacity = clamp(layer.material.w, 0.0, 1.0);
	let fogDistance = length(receiver.xy - frame.camera.xy);
	let fog = smoothstep(frame.viewport.w * 0.55, frame.viewport.w, fogDistance) * layer.misc.z;
	color = mix(color, frame.ambient.rgb, fog) + layer.emission.rgb * layer.emission.a;
	if (frame.shadow.w > 0.5) {
		if (layer.style.y > 0.0) { color = mix(color, frame.ambient.rgb, layer.style.y); }
		else { color = mix(color, frame.ambient.rgb, frame.emission.x * layer.style.x); }
	} else if (frame.emission.x > 0.0) {
		color = mix(color, frame.ambient.rgb, frame.emission.x * layer.style.x);
	}
	let alpha = tex.a * opacity;
	var premultiplied = color * alpha;
	if (layer.style.y <= 0.0 && i32(layer.misc.x) == i32(frame.lighting.w)) {
		let delta = (fract((receiver.xy - layer.source.xy) / layer.origin.w + vec2f(0.5)) - vec2f(0.5)) * layer.origin.w;
		let t = clamp(1.0 - length(delta) / layer.source.z, 0.0, 1.0);
		premultiplied += vec3f(1.0, 0.8, 0.5) * t * t * 4.0 * tex.a * opacity;
	}
	return vec4f(premultiplied, alpha);
}
@vertex fn backgroundVertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
	var p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
	return vec4f(p[i], 0.0, 1.0);
}
@fragment fn backgroundFragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	let center = frame.viewport.xy * 0.5;
	let radius = 0.55 * min(frame.viewport.x, frame.viewport.y);
	let t = clamp(1.0 - distance(p.xy, center) / radius, 0.0, 1.0);
	return vec4f(vec3f(1.0, 0.72, 0.42) * t * t * 4.0, 1.0);
}
`;

const wgpu3dSpriteShader = wgpu3dFrameWGSL + `
struct SpriteOut {
	@builtin(position) clip: vec4f, @location(0) corner: vec2f,
	@location(1) @interpolate(flat) light: u32, @location(2) pixels: vec2f
};
@vertex fn spriteVertex(@location(0) corner: vec2f, @builtin(instance_index) index: u32) -> SpriteOut {
	var out: SpriteOut;
	let light = frame.lights[index];
	let center = frame.vp * vec4f(light.position.xyz, 1.0);
	let axis = frame.vp * vec4f(frame.right.xyz * corner.x + frame.up.xyz * corner.y, 0.0);
	// Rasterize the whole one-pixel filter even if the projected bulb fits between samples.
	let pixel = 2.0 * max(center.w, 1e-6) / (abs(axis.y) * frame.viewport.y);
	let extent = max(light.spriteRadius, pixel);
	out.clip = center + axis * extent;
	out.corner = corner * (extent / light.spriteRadius);
	out.pixels = corner * (extent / pixel);
	out.light = index;
	return out;
}
@fragment fn spriteFragment(input: SpriteOut) -> @location(0) vec4f {
	let light = frame.lights[input.light];
	let t = max(0.0, 1.0 - dot(input.corner, input.corner));
	let weight = max(vec2f(0.0), vec2f(1.0) - abs(input.pixels));
	let glow = mix(t * t * t, 1.0, weight.x * weight.y);
	return vec4f(light.color * glow, glow);
}
`;

async function createWgpu3dPass({ device, layerArrayView, sampler, sdfArrayView, sdfSampler, normalArrayView, slotOf, maxLayers = WGPU3D_LAYER_CAP }) {
	const alignment = device.limits.minUniformBufferOffsetAlignment;
	const uniformStride = Math.ceil(WGPU3D_UNIFORM_BYTES / alignment) * alignment;
	const frameBuffer = device.createBuffer({ size: 1024, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
	const layerBuffer = device.createBuffer({ size: uniformStride * maxLayers * 2, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
	const tileBuffer = device.createBuffer({ size: maxLayers * WGPU3D_INSTANCE_CAP * 8, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
	const frameLayout = device.createBindGroupLayout({ entries: [
		{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
		{ binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
		{ binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
		{ binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
		{ binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
		{ binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
	] });
	const layerLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: WGPU3D_UNIFORM_BYTES } }] });
	const frameGroup = device.createBindGroup({ layout: frameLayout, entries: [
		{ binding: 0, resource: { buffer: frameBuffer } }, { binding: 1, resource: layerArrayView }, { binding: 2, resource: sampler },
		{ binding: 3, resource: sdfArrayView }, { binding: 4, resource: sdfSampler }, { binding: 5, resource: normalArrayView },
	] });
	const layerGroup = device.createBindGroup({ layout: layerLayout, entries: [{ binding: 0, resource: { buffer: layerBuffer, size: WGPU3D_UNIFORM_BYTES } }] });
	const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layerLayout] });
	const vertexBuffers = [
		{ arrayStride: 32, stepMode: 'vertex', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }, { shaderLocation: 2, offset: 24, format: 'float32x2' }] },
		{ arrayStride: 8, stepMode: 'instance', attributes: [{ shaderLocation: 3, offset: 0, format: 'float32x2' }] },
	];
	const meshModule = device.createShaderModule({ code: wgpu3dShader });
	const makePipeline = (sampleCount, topology = 'triangle-list', depthWriteEnabled = true) => {
		return device.createRenderPipelineAsync({
			layout: pipelineLayout,
			vertex: { module: meshModule, entryPoint: 'vertex', buffers: vertexBuffers },
			fragment: { module: meshModule, entryPoint: 'fragment', targets: [{ format: 'rgba16float', blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } } }] },
			primitive: { topology, cullMode: topology === 'triangle-list' ? 'back' : 'none' },
			depthStencil: { format: 'depth24plus', depthWriteEnabled, depthCompare: depthWriteEnabled ? 'less' : 'less-equal' },
			multisample: { count: sampleCount },
		});
	};
	const frameOnlyLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout] });
	const makeBackgroundPipeline = (sampleCount) => {
		return device.createRenderPipelineAsync({
			layout: frameOnlyLayout,
			vertex: { module: meshModule, entryPoint: 'backgroundVertex' },
			fragment: { module: meshModule, entryPoint: 'backgroundFragment', targets: [{ format: 'rgba16float', blend: { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } } }] },
			primitive: { topology: 'triangle-list', cullMode: 'none' },
			depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
			multisample: { count: sampleCount },
		});
	};
	const spriteModule = device.createShaderModule({ code: wgpu3dSpriteShader });
	const makeSpritePipeline = (sampleCount) => {
		return device.createRenderPipelineAsync({
			layout: frameOnlyLayout,
			vertex: { module: spriteModule, entryPoint: 'spriteVertex', buffers: [{ arrayStride: 8, stepMode: 'vertex', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] }] },
			fragment: { module: spriteModule, entryPoint: 'spriteFragment', targets: [{ format: 'rgba16float', blend: { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } } }] },
			primitive: { topology: 'triangle-list', cullMode: 'none' },
			depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
			multisample: { count: sampleCount },
		});
	};
	const optionalPipeline = async (make) => {
		if (device.pushErrorScope) device.pushErrorScope('validation');
		let result = null;
		try { result = await make(4); } catch (_) {}
		if (!device.popErrorScope) return result;
		return await device.popErrorScope() ? null : result;
	};
	let solid, wire, translucent, msaa, translucentMsaa, background, backgroundMsaa, sprite, spriteMsaa;
	try {
		solid = await makePipeline(1);
		wire = await makePipeline(1, 'line-list', false);
		translucent = await makePipeline(1, 'triangle-list', false);
		background = await makeBackgroundPipeline(1);
		sprite = await makeSpritePipeline(1);
		msaa = await optionalPipeline(makePipeline);
		translucentMsaa = await optionalPipeline((n) => makePipeline(n, 'triangle-list', false));
		backgroundMsaa = await optionalPipeline(makeBackgroundPipeline);
		spriteMsaa = await optionalPipeline(makeSpritePipeline);
	} catch (error) {
		frameBuffer.destroy(); layerBuffer.destroy(); tileBuffer.destroy();
		throw error;
	}
	const buffers = new Map();
	const frameState = createWgpu3dFrameState(maxLayers, uniformStride);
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
	const spriteVertices = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
	const spriteVertex = device.createBuffer({ size: spriteVertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
	device.queue.writeBuffer(spriteVertex, 0, spriteVertices);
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
		if (entry?.mesh === mesh) {
			if (entry.version !== mesh.version) { device.queue.writeBuffer(entry.vertex, 0, mesh.vertices); entry.version = mesh.version; }
			return entry;
		}
		if (entry) destroyBuffers(entry);
		const vertex = device.createBuffer({ size: mesh.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
		const index = device.createBuffer({ size: mesh.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
		device.queue.writeBuffer(vertex, 0, mesh.vertices);
		device.queue.writeBuffer(index, 0, mesh.indices);
		entry = { mesh, vertex, index, wire: null, wireTried: false, version: mesh.version };
		buffers.set(layer, entry);
		return entry;
	};
	// Edge indices are twice the mesh size, so build them only for a pass that draws edges.
	const wireGpu = (entry) => {
		if (entry.wire || entry.wireTried) return entry.wire;
		entry.wireTried = true;
		const indices = entry.mesh.indices;
		if (indices.length > WGPU3D_WIRE_INDEX_CAP) return null;
		const lines = new Uint32Array(indices.length * 2);
		for (let i = 0, j = 0; i < indices.length; i += 3) {
			const a = indices[i], b = indices[i + 1], c = indices[i + 2];
			lines[j++] = a; lines[j++] = b; lines[j++] = b; lines[j++] = c; lines[j++] = c; lines[j++] = a;
		}
		entry.wire = device.createBuffer({ size: lines.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
		device.queue.writeBuffer(entry.wire, 0, lines);
		return entry.wire;
	};
	// Wireframe view: edges instead of fill. A shadow pass never draws edges.
	const drawItem = (pass, item, pipeline, wireOnly, shadow) => {
		if (!wireOnly) {
			pass.setPipeline(pipeline);
			pass.setBindGroup(0, frameGroup);
			pass.setBindGroup(1, layerGroup, [(shadow ? item.shadowSlot : item.layerSlot) * 4]);
			pass.setVertexBuffer(0, item.isSheet ? sheetVertex : item.entry.vertex);
			pass.setVertexBuffer(1, tileBuffer, item.instanceOffset, WGPU3D_INSTANCE_CAP * 8);
			pass.setIndexBuffer(item.isSheet ? sheetIndex : item.entry.index, 'uint32');
			pass.drawIndexed(item.isSheet ? 6 : item.mesh.indices.length, item.instanceCount);
		}
		if (shadow || !wireOnly || item.isSheet) return;
		const edges = wireGpu(item.entry);
		if (!edges) return;
		pass.setPipeline(wire);
		pass.setBindGroup(0, frameGroup);
		pass.setBindGroup(1, layerGroup, [item.layerSlot * 4]);
		pass.setVertexBuffer(0, item.entry.vertex);
		pass.setVertexBuffer(1, tileBuffer, item.instanceOffset, WGPU3D_INSTANCE_CAP * 8);
		pass.setIndexBuffer(edges, 'uint32');
		pass.drawIndexed(item.mesh.indices.length * 2, item.instanceCount);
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
		const dpr = options.dpr || 1;
		updateCamera3d(camera, width / height);
		updateWgpu3dFrame(frameState, world, camera, width, height, dpr, slotOf, meshGpu);
		device.queue.writeBuffer(frameBuffer, 0, frameState.frame);
		if (frameState.count) {
			device.queue.writeBuffer(layerBuffer, 0, frameState.layerData, 0, frameState.count * 2 * uniformStride / 4);
			device.queue.writeBuffer(tileBuffer, 0, frameState.tiles, 0, frameState.instances * 2);
		}
		if (frameState.frame[WGPU3D_SETTINGS_BASE + 6] > 0.5) {
			pass.setPipeline(useMsaa && backgroundMsaa ? backgroundMsaa : background);
			pass.setBindGroup(0, frameGroup);
			pass.draw(3);
		}
		const wireOnly = Boolean(options.wireOnly);
		for (let i = 0; i < frameState.count; i++) {
			const item = frameState.draws[i];
			if (item.translucent) continue;
			if (item.dropShadow && !wireOnly) drawItem(pass, item, useMsaa && translucentMsaa ? translucentMsaa : translucent, false, true);
			drawItem(pass, item, useMsaa ? msaa : solid, wireOnly, false);
		}
		for (let i = frameState.count - 1; i >= 0; i--) {
			const item = frameState.draws[i];
			if (!item.translucent) continue;
			const pipeline = useMsaa && translucentMsaa ? translucentMsaa : translucent;
			if (item.dropShadow && !wireOnly) drawItem(pass, item, pipeline, false, true);
			drawItem(pass, item, pipeline, wireOnly, false);
		}
		if (frameState.lightCount > 0) {
			pass.setPipeline(useMsaa && spriteMsaa ? spriteMsaa : sprite);
			pass.setBindGroup(0, frameGroup);
			pass.setVertexBuffer(0, spriteVertex);
			pass.draw(6, frameState.lightCount);
		}
		for (const [layer, entry] of buffers) if (!world.layers.includes(layer)) { destroyBuffers(entry); buffers.delete(layer); }
		pass.end();
	};
	const dispose = () => {
		if (disposed) return;
		disposed = true;
		for (const entry of buffers.values()) destroyBuffers(entry);
		buffers.clear(); releaseTargets();
		frameBuffer.destroy(); layerBuffer.destroy(); tileBuffer.destroy(); sheetVertex.destroy(); sheetIndex.destroy(); spriteVertex.destroy();
	};
	return { render, resize, dispose, get meshCount() { return buffers.size; }, get target() { return target; } };
}

if (typeof module !== 'undefined') module.exports = { createWgpu3dPass, wgpu3dShader, wgpu3dSpriteShader, WGPU3D_LAYER_CAP, WGPU3D_SHADOW_STEP_CAP };
