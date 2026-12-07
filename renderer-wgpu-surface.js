// owns: WebGPU Surface pipelines, shared WGSL lighting, uniform packing and lit compose
// edit for: Surface GPU shading, bounce binding, uniform layout and resource lifecycle

const SURFACE_PLANE_FLOATS = 20;
const SURFACE_SOURCE_FLOATS = 8;
// Frame reserves carrier.zw for rim width in device pixels and the device scale. The sample
// pair lives at 16/17 and the bounce count/strength pair at 18/19; planes start at 20.
const SURFACE_HEADER_FLOATS = 20;

function wgpuSurfaceLightingShader() {
	const v3 = (a) => `vec3f(${a.join(', ')})`;
	const rimOffsets = SURFACE_RIM_OFFSETS.map(([x, y]) => `vec2f(${x.toFixed(8)}, ${y.toFixed(8)})`).join(', ');
	return `
const PI = 3.14159265;
const SCALE: f32 = ${SURFACE_LIGHT_SCALE};
const PEAK: f32 = ${SURFACE_EMITTER_PEAK};
const BG_RGB = ${v3(SURFACE_BACKGROUND_RGB)};
const BG_R: f32 = ${SURFACE_BACKGROUND_RADIUS};
const CARRIER_RGB = ${v3(SURFACE_CARRIER_RGB)};
const CARRIER_R: f32 = ${SURFACE_CARRIER_RADIUS};
const MIN_RADIUS: f32 = ${SURFACE_MIN_RADIUS};
const SPRITE_R: f32 = ${SURFACE_SPRITE_RADIUS};
const OPAQUE: f32 = ${SURFACE_OPAQUE};
const MIN_ROUGH: f32 = ${SURFACE_MIN_ROUGHNESS};
const F0: f32 = ${SURFACE_F0_DIELECTRIC};
const BOUNCE_STEP: f32 = ${SURFACE_BOUNCE_STEP};
const RIM_CONSTANT_WIDTH: f32 = ${SURFACE_RIM_CONSTANT_WIDTH};
const RIM_BODY_POWER: f32 = ${SURFACE_RIM_BODY_POWER};
const RIM_FLAT_POWER: f32 = ${SURFACE_RIM_FLAT_POWER};
const RIM_BAND: f32 = ${SURFACE_RIM_BAND};
const RIM_STEPS: f32 = ${SURFACE_RIM_STEPS};
const RIM_STEPS_U: u32 = ${SURFACE_RIM_STEPS}u;
const RIM_CORE: f32 = ${SURFACE_RIM_CORE};
const RIM_CORE_PX: f32 = ${SURFACE_RIM_CORE_PX};
const RIM_BOOST: f32 = ${SURFACE_RIM_BOOST};
const RIM_SPREAD: f32 = ${SURFACE_RIM_SPREAD};
const RIM_FACING_FLOOR: f32 = ${SURFACE_RIM_FACING_FLOOR};
const RIM_TINT: f32 = ${SURFACE_RIM_TINT};
const RIM_MIN_ALPHA: f32 = ${SURFACE_RIM_MIN_ALPHA};
const RIM_OFFSETS: array<vec2f, ${SURFACE_RIM_OFFSETS.length}> = array<vec2f, ${SURFACE_RIM_OFFSETS.length}>(${rimOffsets});
const DISK: array<vec2f, 8> = array<vec2f, 8>(
	vec2f(0.0, 0.0), vec2f(0.5, 0.5), vec2f(-0.5, 0.5), vec2f(0.5, -0.5), vec2f(-0.5, -0.5),
	vec2f(0.35, 0.0), vec2f(-0.35, 0.0), vec2f(0.0, 0.35));
// geo: ox, oy, period (device px), z (world) | mat: opacity, roughness, metallic, transmission
// emit: emissive rgb, lod | extra: array slot, carrier flag, anchor u, anchor v | srf: rim
struct Plane { geo: vec4f, mat: vec4f, emit: vec4f, extra: vec4f, srf: vec4f };
struct Source { pos: vec4f, rgb: vec4f };
// carrier.zw carry rim width (device px) and device scale alongside emitter metadata.
struct Frame {
	view: vec4f, bg: vec4f, bgLight: vec4f, carrier: vec4f, sample: vec2f, bounce: vec2f,
	planes: array<Plane, ${MAX_LAYERS}>,
	sources: array<Source, ${MAX_LIGHTS + 1}>,
};
struct LightResult { total: vec3f, diffuse: vec3f };
@group(0) @binding(0) var layers: texture_2d_array<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> f: Frame;

fn tap(pl: Plane, q: vec2f) -> vec4f {
	return textureSampleLevel(layers, samp, (q - pl.geo.xy) / pl.geo.z, i32(pl.extra.x), pl.emit.w);
}
fn profile(d: f32) -> f32 { let t = clamp(1.0 - d, 0.0, 1.0); return t * t; }
fn strength(radius: f32) -> f32 { return PEAK / 6.0 * radius * radius; }

// A one-CSS-pixel bilinear alpha gradient gives the outward contour normal, and its magnitude is the
// alpha the texel loses across that pixel: its share of the flat border band. Wider rims walk eight
// rays outward in lockstep shells and fade from the first half-coverage crossing, which is already the
// nearest border. Relighting a soft border is per texel rather than per sample, so the covered alpha
// is divided back out.
fn rimProbe(pl: Plane, xy: vec2f, alpha: f32) -> vec4f {
	let rim = clamp(pl.srf.x, 0.0, 1.0);
	let d = f.carrier.z;
	if (rim <= 0.0 || d <= 0.0) { return vec4f(0.0); }
	let px = f.carrier.w;
	let center = tap(pl, xy).a;
	if (center <= 0.0) { return vec4f(0.0); }
	let normal = vec2f(tap(pl, xy - vec2f(px, 0.0)).a - tap(pl, xy + vec2f(px, 0.0)).a,
		tap(pl, xy - vec2f(0.0, px)).a - tap(pl, xy + vec2f(0.0, px)).a);
	let shaped = clamp(alpha, RIM_MIN_ALPHA, 1.0);
	var edge = 0.0;
	if (d <= RIM_CONSTANT_WIDTH * px) {
		edge = min(1.0, length(normal));
	} else {
		let band = max(d, RIM_BAND * px);
		let threshold = center * 0.5;
		var prevR = 0.0;
		var nearest = band;
		var dirOut = vec2f(0.0);
		var hit = false;
		for (var s = 1u; s <= RIM_STEPS_U; s++) {
			let r = band * f32(s) / RIM_STEPS;
			if (prevR >= d || hit) { break; }
			for (var i = 0u; i < ${SURFACE_RIM_OFFSETS.length}u; i++) {
				let dir = RIM_OFFSETS[i];
				let a = tap(pl, xy + dir * r).a;
				if (a >= threshold) { continue; }
				// A shell that starts below the threshold cannot straddle it; the hit is then at prevR.
				let pa = tap(pl, xy + dir * prevR).a;
				let t = select(0.0, (pa - threshold) / max(pa - a, 0.004), pa > threshold);
				nearest = prevR + (r - prevR) * t;
				dirOut = dir;
				hit = true;
				break;
			}
			prevR = r;
		}
		if (hit && nearest <= d) {
			let u = 1.0 - nearest / (band * 1.5);
			let power = RIM_BODY_POWER + (RIM_FLAT_POWER - RIM_BODY_POWER) * clamp((d / px - 2.0) / 6.0, 0.0, 1.0);
			let body = pow(max(u, 0.0), power);
			let core = RIM_CORE * exp(-nearest / (RIM_CORE_PX * px));
			edge = max(body, core) / shaped;
		}
	}

	// Deep inside a wide band the one-pixel gradient is flat, so the ray that found the border itself
	// supplies the wall direction the facing lobe needs.
	let wall = select(dirOut, normal, abs(normal.x) + abs(normal.y) >= 1e-6);
	return vec4f(edge, wall.x, wall.y, rim);
}

// The in-plane contour normal is the wall normal of the hole the light enters, so its cosine
// against the lateral light direction is the edge incidence; the far wall keeps a dim silhouette.
fn rimShape(probe: vec4f, L: vec2f) -> f32 {
	let edge = clamp(probe.x, 0.0, 1.0);
	if (edge <= 0.0 || probe.w <= 0.0) { return 0.0; }
	let normal = length(probe.yz);
	var facing = 1.0;
	if (normal > 1e-6) {
		let lobe = dot(probe.yz, L) / (normal * max(length(L), 1e-6) * RIM_SPREAD);
		facing = RIM_FACING_FLOOR + (1.0 - RIM_FACING_FLOOR) * clamp(lobe, 0.0, 1.0);
	}
	return RIM_BOOST * probe.w * edge * facing;
}

fn rimTint(albedo: vec3f) -> vec3f { return albedo + (vec3f(1.0) - albedo) * RIM_TINT; }

// Planes strictly between receiver and source attenuate by their wrapped coverage.
fn visibility(P: vec3f, S: vec3f) -> f32 {
	let dz = S.z - P.z;
	if (dz == 0.0) { return 1.0; }
	var t = 1.0;
	for (var j = 0u; j < u32(f.view.w); j++) {
		let pl = f.planes[j];
		let k = (pl.geo.w - P.z) / dz;
		if (k <= 0.0 || k >= 1.0) { continue; }
		let q = (P.xy + k * (S.xy - P.xy)) * f.view.x;
		t *= 1.0 - clamp(tap(pl, q).a * pl.mat.x, 0.0, 1.0);
	}
	return t;
}

fn diffuseBRDF(albedo: vec3f, mat: vec4f, L: vec3f, incident: vec3f, probe: vec4f) -> vec3f {
	let NdotL = -L.z;
	if (NdotL <= 0.0) {
		let shape = rimShape(probe, L.xy);
		return (albedo * clamp(mat.w, 0.0, 1.0) * -NdotL + rimTint(albedo) * shape) * incident / PI;
	}
	let h = vec3f(L.xy, L.z - 1.0);
	let NdotH = clamp(-h.z / max(length(h), 1e-6), 0.0, 1.0);
	let metal = clamp(mat.z, 0.0, 1.0);
	let f0 = mix(vec3f(F0), albedo, metal);
	let F = f0 + (vec3f(1.0) - f0) * pow(1.0 - NdotH, 5.0);
	return albedo / PI * NdotL * (vec3f(1.0) - F) * (1.0 - metal) * incident;
}

fn brdf(albedo: vec3f, mat: vec4f, L: vec3f, incident: vec3f, probe: vec4f) -> vec3f {
	let NdotL = -L.z;
	if (NdotL <= 0.0) { return diffuseBRDF(albedo, mat, L, incident, probe); }
	let h = vec3f(L.xy, L.z - 1.0);
	let NdotH = -h.z / max(length(h), 1e-6);
	let r = clamp(mat.y, MIN_ROUGH, 1.0);
	let a2 = r * r * r * r;
	let dd = NdotH * NdotH * (a2 - 1.0) + 1.0;
	let D = a2 / (PI * dd * dd);
	let kk = (r + 1.0) * (r + 1.0) / 8.0;
	let G = NdotL / (NdotL * (1.0 - kk) + kk);
	let metal = clamp(mat.z, 0.0, 1.0);
	let f0 = mix(vec3f(F0), albedo, metal);
	let F = f0 + (vec3f(1.0) - f0) * pow(1.0 - clamp(NdotH, 0.0, 1.0), 5.0);
	return diffuseBRDF(albedo, mat, L, incident, probe) + D * F * G / 4.0 * incident;
}

// Finite-source diffusion averages incident radiance before one BRDF evaluation at the centre.
fn incident(P: vec3f, S: vec3f, radius: f32, rgb: vec3f, mat: vec4f, probe: vec4f) -> vec3f {
	let d = S - P;
	if (d.z >= 0.0 && mat.w <= 0.0 && (probe.w <= 0.0 || probe.x <= 0.0)) { return vec3f(0.0); }
	let r = max(radius, MIN_RADIUS);
	let reach = radius * f.sample.y;
	let n = i32(f.sample.x);
	var sum = vec3f(0.0);
	for (var i = 0i; i < n; i++) {
		let o = DISK[i];
		let Ss = S + vec3f(o.x * reach, o.y * reach, 0.0);
		let ds = length(Ss - P);
		sum += rgb * (SCALE / (ds * ds + r * r) * visibility(P, Ss));
	}
	return sum / f32(max(n, 1));
}

fn shade(P: vec3f, S: vec3f, radius: f32, rgb: vec3f, albedo: vec3f, mat: vec4f, probe: vec4f) -> LightResult {
	let d = S - P;
	let direct = incident(P, S, radius, rgb, mat, probe);
	let L = d / max(length(d), 1e-6);
	return LightResult(brdf(albedo, mat, L, direct, probe), diffuseBRDF(albedo, mat, L, direct, probe));
}

fn lights(P: vec3f, albedo: vec3f, mat: vec4f, own: i32, probe: vec4f) -> LightResult {
	var sum = LightResult(vec3f(0.0), vec3f(0.0));
	for (var s = 0u; s < u32(f.bg.w); s++) {
		let src = f.sources[s];
		let shaded = shade(P, src.pos.xyz, src.pos.w, src.rgb.rgb, albedo, mat, probe);
		sum.total += shaded.total; sum.diffuse += shaded.diffuse;
	}
	if (f.bgLight.w > 0.5) {
		let shaded = shade(P, f.bgLight.xyz, BG_R, BG_RGB * strength(BG_R), albedo, mat, probe);
		sum.total += shaded.total; sum.diffuse += shaded.diffuse;
	}
	let ci = i32(f.carrier.x);
	if (ci < 0 || ci == own) { return sum; }
	let pl = f.planes[ci];
	let period = pl.geo.z;
	let base = floor((P.xy * f.view.x - pl.geo.xy) / period - pl.extra.zw);
	let re = CARRIER_R * period / f.view.x;
	let rgb = CARRIER_RGB * (strength(re) * f.carrier.y);
	for (var k = 0u; k < 4u; k++) {
		let cell = base + vec2f(f32(k & 1u), f32(k >> 1u)) + pl.extra.zw;
		let shaded = shade(P, vec3f((pl.geo.xy + cell * period) / f.view.x, pl.geo.w), re, rgb, albedo, mat, probe);
		sum.total += shaded.total; sum.diffuse += shaded.diffuse;
	}
	return sum;
}

fn sprite(s: u32, xy: vec2f) -> vec3f {
	let src = f.sources[s];
	return src.rgb.rgb * PEAK * profile(distance(xy, src.pos.xy) / (max(src.pos.w, MIN_RADIUS) * SPRITE_R));
}
`;
}

function wgpuSurfaceShader(withBounce = false) {
	return wgpuCommon + wgpuSurfaceLightingShader() + (withBounce ? '\n@group(0) @binding(3) var bounce: texture_2d_array<f32>;\n' : '') + `
${withBounce ? `fn reflected(P: vec3f, own: i32, albedo: vec3f, directDiffuse: vec3f) -> vec3f {
	if (f.bounce.y <= 0.0) { return vec3f(0.0); }
	let dims = vec2f(textureDimensions(bounce));
	let uv = clamp(P.xy * f.view.x / (BOUNCE_STEP * dims), vec2f(0.5) / dims, vec2f(1.0) - vec2f(0.5) / dims);
	let bounceSample = textureSampleLevel(bounce, samp, uv, own, 0);
	if (bounceSample.a <= 0.0) { return vec3f(0.0); }
	let incoming = bounceSample.rgb;
	return min(albedo / PI * incoming * f.bounce.y, directDiffuse);
}` : ''}

@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
	let ambient = f.view.z;
	var P = vec3f(p.xy / f.view.x, 0.0);
	var c = vec3f(0.0);
	var T = 1.0;
	var s = i32(f.bg.w) - 1;
	for (var k = i32(f.view.w) - 1; k >= 0 && T > OPAQUE; k--) {
		let pl = f.planes[k];
		while (s >= 0 && f.sources[s].pos.z <= pl.geo.w) { c += T * sprite(u32(s), P.xy); s--; }
		let texel = tap(pl, p.xy);
		let cov = clamp(texel.a * pl.mat.x, 0.0, 1.0);
		if (cov <= 0.0) { continue; }
		let albedo = texel.rgb / max(texel.a, 1e-4);
		P.z = pl.geo.w;
		let lit = lights(P, albedo, pl.mat, k, rimProbe(pl, p.xy, texel.a));
		var rad = albedo * ambient + pl.emit.rgb + lit.total;
		if (pl.extra.y > 0.5) {
			let delta = fract((p.xy - pl.geo.xy) / pl.geo.z - pl.extra.zw + vec2f(0.5)) - vec2f(0.5);
			rad += CARRIER_RGB * PEAK * profile(length(delta) / CARRIER_R);
		}
		${withBounce ? 'rad += reflected(P, k, albedo, lit.diffuse);' : ''}
		c += rad * (T * cov);
		T *= 1.0 - cov;
	}
	if (T <= OPAQUE) { return vec4f(c, 1.0); }
	while (s >= 0) { c += T * sprite(u32(s), P.xy); s--; }
	P.z = f.bgLight.z;
	let lit = lights(P, f.bg.rgb, vec4f(1.0, 0.5, 0.0, 0.0), i32(f.view.w), vec4f(0.0));
	var bgRad = f.bg.rgb * ambient + lit.total;
	if (f.bgLight.w > 0.5) { bgRad += BG_RGB * PEAK * profile(distance(P.xy, f.bgLight.xy) / BG_R); }
	${withBounce ? 'bgRad += reflected(P, i32(f.view.w), f.bg.rgb, lit.diffuse);' : ''}
	return vec4f(c + bgRad * T, 1.0);
}
`;
}

function surfaceUniformBytes() {
	return (SURFACE_HEADER_FLOATS + MAX_LAYERS * SURFACE_PLANE_FLOATS + (MAX_LIGHTS + 1) * SURFACE_SOURCE_FLOATS) * 4;
}

function createWgpuSurfacePacker(slotOf, lodOf) {
	const frame = createSurfaceFrame();
	const data = new Float32Array(surfaceUniformBytes() / 4);
	const pack = (world, cssW, cssH, dpr, lights, lightCount) => {
		buildSurfaceFrame(world, cssW, cssH, lights, lightCount, frame);
		data.fill(0);
		data[0] = frame.minDim * dpr; data[1] = frame.depthScale; data[2] = frame.ambient; data[3] = frame.planeCount;
		data[4] = frame.bg[0]; data[5] = frame.bg[1]; data[6] = frame.bg[2]; data[7] = frame.sourceCount;
		data[8] = frame.bgX; data[9] = frame.bgY; data[10] = frame.bgZ; data[11] = frame.background ? 1 : 0;
		data[12] = frame.carrier; data[13] = frame.carrierCov;
		data[14] = frame.rimWidth * dpr; data[15] = dpr;
		data[16] = frame.sampleCount; data[17] = frame.softness;
		data[18] = frame.planeCount + 1; data[19] = frame.indirect;
		for (let k = 0; k < frame.planeCount; k++) {
			const pl = frame.planes[k], o = SURFACE_HEADER_FLOATS + k * SURFACE_PLANE_FLOATS;
			data[o] = pl.ox * dpr; data[o + 1] = pl.oy * dpr; data[o + 2] = pl.period * dpr; data[o + 3] = pl.z;
			data[o + 4] = pl.opacity; data[o + 5] = pl.roughness; data[o + 6] = pl.metallic; data[o + 7] = pl.transmission;
			data[o + 8] = pl.emissive[0]; data[o + 9] = pl.emissive[1]; data[o + 10] = pl.emissive[2]; data[o + 11] = lodOf(pl.period * dpr);
			data[o + 12] = slotOf(pl.layer); data[o + 13] = k === frame.carrier ? 1 : 0; data[o + 14] = pl.ax; data[o + 15] = pl.ay;
			data[o + 16] = pl.rim;
		}
		const base = SURFACE_HEADER_FLOATS + MAX_LAYERS * SURFACE_PLANE_FLOATS;
		for (let s = 0; s < frame.sourceCount; s++) {
			const src = frame.sources[s], o = base + s * SURFACE_SOURCE_FLOATS;
			data[o] = src.x; data[o + 1] = src.y; data[o + 2] = src.z; data[o + 3] = src.radius;
			data[o + 4] = src.rgb[0]; data[o + 5] = src.rgb[1]; data[o + 6] = src.rgb[2];
		}
		return data;
	};
	return { pack, frame };
}

async function createWgpuSurfacePass({ device, makeGroup, surfaceBuffer, draw, layerArrayView, sampler, slotOf, lodOf }) {
	const makePipeline = async (code) => {
		const shader = device.createShaderModule({ code });
		return device.createRenderPipelineAsync({
			layout: 'auto', vertex: { module: shader, entryPoint: 'vertex' },
			fragment: { module: shader, entryPoint: 'fragment', targets: [{ format: 'rgba16float' }] },
			primitive: { topology: 'triangle-list' },
		});
	};
	const [pipeline, bouncePipeline] = await Promise.all([makePipeline(wgpuSurfaceShader()), makePipeline(wgpuSurfaceShader(true))]);
	const group = makeGroup(pipeline, [
		{ binding: 0, resource: layerArrayView },
		{ binding: 1, resource: sampler }, { binding: 2, resource: { buffer: surfaceBuffer } },
	]);
	const packer = createWgpuSurfacePacker(slotOf, lodOf);
	let bounceGroup = null, bounceView = null;
	return {
		update(world, cssW, cssH, dpr, lights, lightCount) {
			device.queue.writeBuffer(surfaceBuffer, 0, packer.pack(world, cssW, cssH, dpr, lights, lightCount));
			return packer.frame.indirect > 0 ? packer.frame.planeCount + 1 : 0;
		},
		setBounceView(view) {
			if (view === bounceView) return;
			bounceView = view;
			bounceGroup = view ? makeGroup(bouncePipeline, [
				{ binding: 0, resource: layerArrayView }, { binding: 1, resource: sampler },
				{ binding: 2, resource: { buffer: surfaceBuffer } }, { binding: 3, resource: view },
			]) : null;
		},
		render(encoder, targetView) {
			draw(encoder, targetView, packer.frame.indirect > 0 && bounceGroup ? bouncePipeline : pipeline, packer.frame.indirect > 0 && bounceGroup ? bounceGroup : group);
		},
	};
}

if (typeof module !== 'undefined') module.exports = {
	wgpuSurfaceShader, wgpuSurfaceLightingShader, surfaceUniformBytes, createWgpuSurfacePacker, createWgpuSurfacePass,
	SURFACE_PLANE_FLOATS, SURFACE_SOURCE_FLOATS, SURFACE_HEADER_FLOATS,
};
