// owns: WebGPU Surface pipelines, shared WGSL lighting, uniform/SDF/shading-field packing and compose
// edit for: Surface GPU shading, field packing, bounce binding, uniform layout and lifecycle

const SURFACE_PLANE_FLOATS = 24;
const SURFACE_SOURCE_FLOATS = 8;
// Frame reserves carrier.zw for rim width and signed device scale (w < 0 disables shadows), sample pair at 16/17, bounce at 18/19;
// planes start at 20 and carry six vec4f (geo/mat/emit/extra/srf/solid). WGSL pads every member
// to 16 bytes, so the JS packer must write the same 24 floats per plane.
const SURFACE_HEADER_FLOATS = 20;

function wgpuSurfaceLightingShader() {
	const v3 = (a) => `vec3f(${a.join(', ')})`;
	return `
const PI = 3.14159265;
const SCALE: f32 = ${SURFACE_LIGHT_SCALE};
const PEAK: f32 = ${SURFACE_EMITTER_PEAK};
const BG_RGB = ${v3(SURFACE_BACKGROUND_RGB)};
const BG_R: f32 = ${SURFACE_BACKGROUND_RADIUS};
const CARRIER_RGB = ${v3(SURFACE_CARRIER_RGB)};
const CARRIER_R: f32 = ${SURFACE_CARRIER_RADIUS};
const MIN_RADIUS: f32 = ${SURFACE_MIN_RADIUS};
const OPAQUE: f32 = ${SURFACE_OPAQUE};
const MIN_ROUGH: f32 = ${SURFACE_MIN_ROUGHNESS};
const F0: f32 = ${SURFACE_F0_DIELECTRIC};
const BOUNCE_STEP: f32 = ${SURFACE_BOUNCE_STEP};
const RIM_PLATEAU: f32 = ${SURFACE_RIM_PLATEAU};
const RIM_POWER: f32 = ${SURFACE_RIM_POWER};
const RIM_CORE: f32 = ${SURFACE_RIM_CORE};
const RIM_CORE_PX: f32 = ${SURFACE_RIM_CORE_PX};
const RIM_BOOST: f32 = ${SURFACE_RIM_BOOST};
const RIM_SPREAD: f32 = ${SURFACE_RIM_SPREAD};
const RIM_FACING_FLOOR: f32 = ${SURFACE_RIM_FACING_FLOOR};
const RIM_TINT: f32 = ${SURFACE_RIM_TINT};
const SHADOW_STEPS: i32 = ${SURFACE_SHADOW_STEPS};
const EDGE_FLAT: f32 = ${SURFACE_EDGE_PROFILES.flat}.0;
const EDGE_CHAMFER: f32 = ${SURFACE_EDGE_PROFILES.chamfer}.0;
const EDGE_ROUNDED: f32 = ${SURFACE_EDGE_PROFILES.rounded}.0;
const BEVEL_FACE: f32 = ${SURFACE_BEVEL_FACE};
const FEATURE_NONE: f32 = ${SURFACE_FEATURE_NONE}.0;
const RIM_CARDINALS: array<vec2f, 4> = array<vec2f, 4>(vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(-1.0, 0.0), vec2f(0.0, -1.0));
const DISK: array<vec2f, 8> = array<vec2f, 8>(
	vec2f(0.5, 0.0), vec2f(-0.5, 0.0), vec2f(0.0, 0.5), vec2f(0.0, -0.5),
	vec2f(0.5, 0.5), vec2f(-0.5, 0.5), vec2f(0.5, -0.5), vec2f(-0.5, -0.5));
// geo: ox, oy, period (device px), z (world) | mat: opacity, roughness, metallic, transmission
// emit: emissive rgb, lod | extra: array slot, carrier flag, anchor u, anchor v | srf: rim
// solid: thickness (world), bevel width (CSS px), profile index, back z (world, = front when thin)
struct Plane { geo: vec4f, mat: vec4f, emit: vec4f, extra: vec4f, srf: vec4f, solid: vec4f };
struct Source { pos: vec4f, rgb: vec3f, spriteRadius: f32 };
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
// r16float wrapped alpha SDF per layer (source texels), same slot as the layer array.
@group(0) @binding(4) var sdfField: texture_2d_array<f32>;
@group(0) @binding(5) var sdfSamp: sampler;
@group(0) @binding(7) var normalField: texture_2d_array<f32>;

fn tap(pl: Plane, q: vec2f) -> vec4f {
	return textureSampleLevel(layers, samp, (q - pl.geo.xy) / pl.geo.z, i32(pl.extra.x), pl.emit.w);
}
fn profile(d: f32) -> f32 { let t = clamp(1.0 - d, 0.0, 1.0); return t * t * t; }
fn strength(radius: f32) -> f32 { return PEAK / 6.0 * radius * radius; }

fn tapAlpha(pl: Plane, q: vec2f, lod: f32) -> f32 {
	return textureSampleLevel(layers, samp, (q - pl.geo.xy) / pl.geo.z, i32(pl.extra.x), lod).a;
}

// Border-distance profile in CSS pixels: constant-bright plateau with a hot first pixel,
// then a power falloff that reaches 0 at the set width (half-pixel smooth tail).
fn rimProfile(dist: f32, width: f32) -> f32 {
	if (width <= 0.0 || dist < 0.0) { return 0.0; }
	var body = 1.0;
	if (width > RIM_PLATEAU && dist > RIM_PLATEAU) {
		body = pow(max((width - dist) / (width - RIM_PLATEAU), 0.0), RIM_POWER);
	}
	var outer = clamp(width + 0.5 - dist, 0.0, 1.0);
	outer = outer * outer * (3.0 - 2.0 * outer);
	return (1.0 + RIM_CORE * exp(-dist / RIM_CORE_PX)) * body * outer;
}

// Border-distance probe. One coarse-mip tap (texel about twice the rim width) triggers the band
// test; four coarse taps at half width estimate the outward normal; a single march along it finds
// the alpha-0.5 crossing for the distance. Near the border a one-pixel gradient gives the normal.
fn rimProbe(pl: Plane, xy: vec2f, center: f32) -> vec4f {
	let rim = clamp(pl.srf.x, 0.0, 1.0);
	let d = f.carrier.z;
	if (rim <= 0.0 || d <= 0.0 || center <= 0.0) { return vec4f(0.0); }
	let px = abs(f.carrier.w);
	let coarseLod = min(pl.emit.w + log2(max(2.0 * d, 2.0 * px)), f32(textureNumLevels(layers) - 1));
	let coarse = tapAlpha(pl, xy, coarseLod);
	if (coarse > 0.96 && coarse >= center - 0.04) { return vec4f(0.0); }
	var dir = vec2f(0.0);
	var best = 0.0;
	var bestDir = vec2f(1.0, 0.0);
	for (var i = 0u; i < 4u; i++) {
		let deficit = max(coarse - tapAlpha(pl, xy + RIM_CARDINALS[i] * (d * 0.5), coarseLod), 0.0);
		dir += RIM_CARDINALS[i] * deficit;
		if (deficit > best) { best = deficit; bestDir = RIM_CARDINALS[i]; }
	}
	if (length(dir) < 1e-6) { dir = bestDir; } else { dir = normalize(dir); }
	let step = clamp(d / 8.0, 0.25 * px, 1.5 * px);
	var prevR = 0.0;
	var prevA = center;
	var dist = -1.0;
	for (var i = 0; i < 20; i++) {
		let r = step * f32(i + 1);
		if (r > d + step * 0.5) { break; }
		let a = tap(pl, xy + dir * r).a;
		if (a < 0.5) {
			dist = select(prevR, prevR + (r - prevR) * (prevA - 0.5) / max(prevA - a, 0.004), prevA > 0.5);
			break;
		}
		prevR = r;
		prevA = a;
	}
	if (dist < 0.0) { return vec4f(0.0); }
	let distCss = dist / px;
	if (distCss <= 2.5 || d <= RIM_PLATEAU * px) {
		let g = vec2f(tap(pl, xy - vec2f(px, 0.0)).a - tap(pl, xy + vec2f(px, 0.0)).a,
			tap(pl, xy - vec2f(0.0, px)).a - tap(pl, xy + vec2f(0.0, px)).a);
		if (length(g) > 1e-4) { dir = normalize(g); }
	}
	return vec4f(rimProfile(distCss, d / px), dir.x, dir.y, rim);
}

// Additive rim coefficient: the outward contour normal (probe.yz) against the lateral light
// direction sets facing, with a dim floor on the far wall.
fn rimShape(probe: vec4f, L: vec2f) -> f32 {
	let edge = clamp(probe.x, 0.0, 2.0);
	if (edge <= 0.0 || probe.w <= 0.0) { return 0.0; }
	let normal = length(probe.yz);
	var facing = 1.0;
	if (normal > 1e-6) {
		let lobe = dot(probe.yz, L) / (normal * max(length(L), 1e-6) * RIM_SPREAD);
		facing = RIM_FACING_FLOOR + (1.0 - RIM_FACING_FLOOR) * clamp(lobe, 0.0, 1.0);
	}
	return RIM_BOOST * clamp(probe.w, 0.0, 1.0) * edge * facing;
}

fn rimTint(albedo: vec3f) -> vec3f { return albedo + (vec3f(1.0) - albedo) * RIM_TINT; }

// Wrapped r16float field sample: alpha-0.5 distance in source texels, positive in material.
fn sdfUV(pl: Plane, q: vec2f) -> vec2f {
	return (q - pl.geo.xy) / pl.geo.z;
}

fn sdfTap(pl: Plane, q: vec2f) -> f32 {
	return textureSampleLevel(sdfField, sdfSamp, sdfUV(pl, q), i32(pl.extra.x), 0.0).r;
}

fn sdfAt(pl: Plane, q: vec2f, dx: f32, dy: f32) -> f32 {
	return textureSampleLevel(sdfField, sdfSamp, sdfUV(pl, q) + vec2f(dx, dy) / ${TILE}.0, i32(pl.extra.x), 0.0).r;
}

fn profileDistance(raw: f32, smoothed: f32, feature: f32) -> f32 {
	let d = max(raw, 0.0);
	if (feature < FEATURE_NONE - 0.01 && d >= feature - 0.25) { return feature; }
	let a = clamp(d / 3.0, 0.0, 1.0);
	let b = clamp((feature - 4.0) / 4.0, 0.0, 1.0);
	let weight = a * a * (3.0 - 2.0 * a) * b * b * (3.0 - 2.0 * b);
	return max(0.0, d + clamp(smoothed - d, -2.0, 2.0) * weight);
}
fn profileBand(width: f32, feature: f32) -> f32 {
	return select(min(width, max(0.25, feature)), width, feature >= FEATURE_NONE - 0.01);
}
fn fieldTap(pl: Plane, q: vec2f) -> vec4f {
	return textureSampleLevel(normalField, sdfSamp, sdfUV(pl, q), i32(pl.extra.x), 0.0);
}

// A small central wall leaves matching front/back bevels instead of a knife-edge silhouette.
fn edgeHeight(profile: f32, u: f32, thickness: f32) -> f32 {
	if (u >= 1.0 || profile < EDGE_FLAT + 0.5) { return 0.0; }
	let face = thickness * BEVEL_FACE;
	if (u <= 0.0) { return face; }
	if (profile < EDGE_CHAMFER + 0.5) { return face * (1.0 - u); }
	let t = 1.0 - u;
	return face * (1.0 - sqrt(max(0.0, 1.0 - t * t)));
}

// Solid receiver at one covered point: (depth below front face, viewer-facing unit normal).
fn solidReceiver(pl: Plane, q: vec2f) -> vec4f {
	let thickness = pl.solid.x;
	let width = pl.solid.y;
	if (pl.solid.z < EDGE_FLAT + 0.5 || thickness <= 0.0 || width <= 0.0) { return vec4f(0.0, 0.0, 0.0, -1.0); }
	let texelCss = pl.geo.z / abs(f.carrier.w) / ${TILE}.0;
	let raw = sdfTap(pl, q);
	let widthTexels = width / texelCss;
	if (raw >= widthTexels + 2.0) { return vec4f(0.0, 0.0, 0.0, -1.0); }
	let field = fieldTap(pl, q);
	let feature = select(field.a, FEATURE_NONE, field.a <= 0.0);
	let distance = profileDistance(raw, field.b, feature);
	let band = profileBand(widthTexels, feature);
	if (distance >= band) { return vec4f(0.0, 0.0, 0.0, -1.0); }
	var lateral = field.rg;
	if (length(lateral) <= 0.01) {
		let gx = sdfAt(pl, q, 3.0, 0.0) - sdfAt(pl, q, -3.0, 0.0);
		let gy = sdfAt(pl, q, 0.0, 3.0) - sdfAt(pl, q, 0.0, -3.0);
		lateral = -vec2f(gx, gy);
	}
	let gl = length(lateral);
	if (gl <= 1e-8) { return vec4f(0.0, 0.0, 0.0, -1.0); }
	let ox = lateral.x / gl;
	let oy = lateral.y / gl;
	let u = clamp(distance / band, 0.0, 1.0);
	let bevel = band * texelCss * abs(f.carrier.w) / f.view.x;
	let face = thickness * BEVEL_FACE;
	if (pl.solid.z < EDGE_CHAMFER + 0.5) {
		let slope = -face / bevel;
		return vec4f(face * (1.0 - u), normalize(vec3f(-slope * ox, -slope * oy, -1.0)));
	}
	let t = 1.0 - u;
	let root = sqrt(max(0.0, 1.0 - t * t));
	if (u <= 0.0 || root <= 1e-6) { return vec4f(face, ox, oy, 0.0); }
	let slope = -(face / bevel) * t / root;
	return vec4f(face * (1.0 - root), normalize(vec3f(-slope * ox, -slope * oy, -1.0)));
}

// Bounded height-aware occlusion through one solid slab [z, z1], mirroring shadowSlabBlock.
fn shadowSlabBlock(pl: Plane, P: vec3f, S: vec3f, dz: f32, loIn: f32, hi: f32, isSelf: bool) -> f32 {
	var lo = loIn;
	let q0 = P.xy * f.view.x;
	let qs = S.xy * f.view.x;
	var span = length(qs - q0) * (hi - lo) * ${TILE}.0 / pl.geo.z;
	if (isSelf) {
		if (!(span > 2.0)) { return 0.0; }
		lo += (hi - lo) * (2.0 / span);
		span -= 2.0;
	}
	var band = 0.0;
	if (pl.solid.z >= EDGE_FLAT + 0.5) {
		band = pl.solid.y * abs(f.carrier.w) * ${TILE}.0 / pl.geo.z;
	}
	let bias = select(0.0, pl.solid.x * 0.02, isSelf);
	let taps = select(1i, SHADOW_STEPS, span > 1.0);
	let stepK = (hi - lo) / f32(taps);
	let zA = P.z + lo * dz;
	let zB = P.z + hi * dz;
	let zMin = min(zA, zB);
	let zMax = max(zA, zB);
	var block = 0.0;
	for (var si = 0i; si < taps; si++) {
		let k = lo + stepK * (f32(si) + 0.5);
		let q = q0 + k * (qs - q0);
		let texels = sdfTap(pl, q);
		if (texels <= -0.5) { continue; }
		let zRay = P.z + k * dz;
		if (band > 0.0 && texels < band + 2.0) {
			let field = fieldTap(pl, q);
			let feature = select(field.a, FEATURE_NONE, field.a <= 0.0);
			let effective = profileBand(band, feature);
			let distance = profileDistance(texels, field.b, feature);
			let u = max(distance, 0.0) / effective;
			let h = edgeHeight(pl.solid.z, u, pl.solid.x);
			let z = zRay - pl.geo.w;
			if (taps == 1i) {
				if (zMax - pl.geo.w <= h + bias || zMin - pl.geo.w >= pl.solid.x - h - bias) { continue; }
			} else if (z <= h + bias || z >= pl.solid.x - h - bias) { continue; }
		} else if (isSelf && ((taps == 1i && (zMax - pl.geo.w <= bias || zMin - pl.geo.w >= pl.solid.x - bias)) || (taps != 1i && (zRay - pl.geo.w <= bias || zRay - pl.geo.w >= pl.solid.x - bias)))) {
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

// Height-aware occluders for stacks containing a solid layer; thin sheets keep one alpha tap.
fn shadowOcclusion(P: vec3f, S: vec3f, own: i32) -> f32 {
	let dz = S.z - P.z;
	var t = 1.0;
	for (var j = 0u; j < u32(f.view.w); j++) {
		let pl = f.planes[j];
		let isSelf = i32(j) == own;
		if (!(pl.solid.w > pl.geo.w)) {
			if (isSelf || dz == 0.0) { continue; }
			let k = (pl.geo.w - P.z) / dz;
			if (k <= 0.0 || k >= 1.0) { continue; }
			let q = (P.xy + k * (S.xy - P.xy)) * f.view.x;
			t *= 1.0 - clamp(tap(pl, q).a * pl.mat.x, 0.0, 1.0);
			if (t == 0.0) { return 0.0; }
			continue;
		}
		if (isSelf && P.z <= pl.geo.w && S.z <= pl.geo.w) { continue; }
		var lo = 0.0;
		var hi = 1.0;
		if (dz == 0.0) {
			if (P.z < pl.geo.w || P.z > pl.solid.w) { continue; }
		} else {
			let lo0 = (pl.geo.w - P.z) / dz;
			let hi0 = (pl.solid.w - P.z) / dz;
			lo = clamp(min(lo0, hi0), 0.0, 1.0);
			hi = clamp(max(lo0, hi0), 0.0, 1.0);
			if (hi <= lo || max(lo0, hi0) <= 0.0 || min(lo0, hi0) >= 1.0) { continue; }
		}
		let block = shadowSlabBlock(pl, P, S, dz, lo, hi, isSelf);
		if (block <= 0.0) { continue; }
		t *= 1.0 - block * pl.mat.x;
		if (t == 0.0) { return 0.0; }
	}
	return t;
}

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

fn diffuseBRDF(albedo: vec3f, mat: vec4f, N: vec3f, L: vec3f, incident: vec3f, probe: vec4f, solid: bool) -> vec3f {
	let NdotL = dot(N, L);
	if (NdotL <= 0.0) {
		let shape = rimShape(probe, L.xy);
		return (albedo * clamp(mat.w, 0.0, 1.0) * -NdotL + rimTint(albedo) * shape) * incident / PI;
	}
	let h = vec3f(L.xy, L.z - 1.0);
	let VdotH = clamp(-h.z / max(length(h), 1e-6), 0.0, 1.0);
	let metal = clamp(mat.z, 0.0, 1.0);
	let f0 = mix(vec3f(F0), albedo, metal);
	let F = f0 + (vec3f(1.0) - f0) * pow(1.0 - VdotH, 5.0);
	var diffuse = albedo / PI * NdotL * (vec3f(1.0) - F) * (1.0 - metal) * incident;
	if (solid) { diffuse += rimTint(albedo) * rimShape(probe, L.xy) * incident / PI; }
	return diffuse;
}

fn brdf(albedo: vec3f, mat: vec4f, N: vec3f, L: vec3f, incident: vec3f, probe: vec4f, solid: bool) -> vec3f {
	let NdotL = dot(N, L);
	let diff = diffuseBRDF(albedo, mat, N, L, incident, probe, solid);
	if (NdotL <= 0.0) { return diff; }
	let NdotV = -N.z;
	if (NdotV <= 0.0) { return diff; }
	let h = vec3f(L.xy, L.z - 1.0);
	let invH = 1.0 / max(length(h), 1e-6);
	let NdotH = dot(N, h) * invH;
	if (NdotH <= 0.0) { return diff; }
	let nH = min(NdotH, 1.0);
	let VdotH = clamp(-h.z * invH, 0.0, 1.0);
	let r = clamp(mat.y, MIN_ROUGH, 1.0);
	let a2 = r * r * r * r;
	let dd = nH * nH * (a2 - 1.0) + 1.0;
	let D = a2 / (PI * dd * dd);
	let kk = (r + 1.0) * (r + 1.0) / 8.0;
	let G = (NdotV / (NdotV * (1.0 - kk) + kk)) * (NdotL / (NdotL * (1.0 - kk) + kk));
	let metal = clamp(mat.z, 0.0, 1.0);
	let f0 = mix(vec3f(F0), albedo, metal);
	let F = f0 + (vec3f(1.0) - f0) * pow(1.0 - VdotH, 5.0);
	return diff + D * F * G / 4.0 / NdotV * incident;
}

// Finite-source diffusion averages incident radiance before one BRDF evaluation at the centre.
fn incident(P: vec3f, S: vec3f, radius: f32, rgb: vec3f, mat: vec4f, N: vec3f, own: i32, solid: bool, probe: vec4f) -> vec3f {
	let d = S - P;
	if (solid) {
		if (dot(N, d) <= 0.0 && (probe.w <= 0.0 || probe.x <= 0.0)) { return vec3f(0.0); }
	} else if (d.z >= 0.0 && mat.w <= 0.0 && (probe.w <= 0.0 || probe.x <= 0.0)) {
		return vec3f(0.0);
	}
	let shadowsOn = f.carrier.w > 0.0;
	var hasSolid = false;
	if (shadowsOn) {
		for (var j = 0u; j < u32(f.view.w); j++) {
			if (f.planes[j].solid.w > f.planes[j].geo.w) { hasSolid = true; break; }
		}
	}
	let r = max(radius, MIN_RADIUS);
	let reach = radius * f.sample.y;
	let n = i32(f.sample.x);
	var sum = vec3f(0.0);
	for (var i = 0i; i < n; i++) {
		let o = select(DISK[i], vec2f(0.0), n == 1i);
		let Ss = S + vec3f(o.x * reach, o.y * reach, 0.0);
		let ds = length(Ss - P);
		var vis = 1.0;
		if (shadowsOn) {
			if (hasSolid) { vis = shadowOcclusion(P, Ss, own); } else { vis = visibility(P, Ss); }
		}
		sum += rgb * (SCALE / (ds * ds + r * r) * vis);
	}
	return sum / f32(max(n, 1));
}

fn shade(P: vec3f, S: vec3f, radius: f32, rgb: vec3f, albedo: vec3f, mat: vec4f, N: vec3f, own: i32, solid: bool, probe: vec4f) -> LightResult {
	let d = S - P;
	let direct = incident(P, S, radius, rgb, mat, N, own, solid, probe);
	let L = d / max(length(d), 1e-6);
	return LightResult(brdf(albedo, mat, N, L, direct, probe, solid), diffuseBRDF(albedo, mat, N, L, direct, probe, solid));
}

fn lights(P: vec3f, albedo: vec3f, mat: vec4f, N: vec3f, own: i32, solid: bool, probe: vec4f) -> LightResult {
	var sum = LightResult(vec3f(0.0), vec3f(0.0));
	for (var s = 0u; s < u32(f.bg.w); s++) {
		let src = f.sources[s];
		let shaded = shade(P, src.pos.xyz, src.pos.w, src.rgb, albedo, mat, N, own, solid, probe);
		sum.total += shaded.total; sum.diffuse += shaded.diffuse;
	}
	if (f.bgLight.w > 0.5) {
		let shaded = shade(P, f.bgLight.xyz, BG_R, BG_RGB * strength(BG_R), albedo, mat, N, own, solid, probe);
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
		let shaded = shade(P, vec3f((pl.geo.xy + cell * period) / f.view.x, pl.geo.w), re, rgb, albedo, mat, N, own, solid, probe);
		sum.total += shaded.total; sum.diffuse += shaded.diffuse;
	}
	return sum;
}

fn sprite(s: u32, xy: vec2f) -> vec3f {
	let src = f.sources[s];
	let delta = abs(xy - src.pos.xy);
	let weight = max(vec2f(0.0), vec2f(1.0) - delta * f.view.x);
	let glow = profile(length(delta) / src.spriteRadius);
	return src.rgb * PEAK * mix(glow, 1.0, weight.x * weight.y);
}
`;
}

function wgpuSurfaceShader(withBounce = false) {
	return wgpuCommon + wgpuSurfaceLightingShader() + (withBounce ? '\n@group(0) @binding(3) var bounce: texture_2d_array<f32>;\n' : '') + `
${withBounce ? `fn reflected(P: vec3f, own: i32, albedo: vec3f, directDiffuse: vec3f) -> vec3f {
	if (f.bounce.y <= 0.0) { return vec3f(0.0); }
	let dims = vec2f(textureDimensions(bounce));
	let uv = clamp(P.xy * f.view.x / (BOUNCE_STEP * dims), vec2f(0.5) / dims, vec2f(1.0) - vec2f(0.5) / dims);
	let bounceSample = textureSampleLevel(bounce, samp, uv, own, 0.0);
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
		let solid = pl.solid.x > 0.0;
		var N = vec3f(0.0, 0.0, -1.0);
		var probe = vec4f(0.0);
		P.z = pl.geo.w;
		if (solid) {
			let rec = solidReceiver(pl, p.xy);
			P.z = pl.geo.w + rec.x;
			N = rec.yzw;
		}
		probe = rimProbe(pl, p.xy, texel.a);
		let lit = lights(P, albedo, pl.mat, N, k, solid, probe);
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
	let lit = lights(P, f.bg.rgb, vec4f(1.0, 0.5, 0.0, 0.0), vec3f(0.0, 0.0, -1.0), -1, false, vec4f(0.0));
	var bgRad = f.bg.rgb * ambient + lit.total;
	if (f.bgLight.w > 0.5) { bgRad += BG_RGB * PEAK * profile(distance(P.xy, f.bgLight.xy) / BG_R); }
	${withBounce ? 'bgRad += reflected(P, i32(f.view.w), f.bg.rgb, lit.diffuse);' : ''}
	return vec4f(c + bgRad * T, 1.0);
}
`;
}

const sdfFloatScratch = new Float32Array(1);
const sdfUintScratch = new Uint32Array(sdfFloatScratch.buffer);

function floatToHalf(v) {
	sdfFloatScratch[0] = v;
	const x = sdfUintScratch[0];
	const sign = (x >>> 16) & 0x8000;
	let exp = ((x >>> 23) & 0xff) - 112;
	let mant = x & 0x7fffff;
	if (exp <= 0) {
		if (exp < -10) return sign;
		mant = (mant | 0x800000) >>> (1 - exp);
		return sign | ((mant + 0x1000) >>> 13);
	}
	if (exp >= 31) return sign | 0x7bff;
	const rounded = mant + 0x1000;
	if (rounded & 0x800000) {
		exp++;
		return exp >= 31 ? sign | 0x7bff : sign | (exp << 10);
	}
	return sign | (exp << 10) | (rounded >>> 13);
}

// Core WebGPU r16float SDF packing: filterable on every adapter without optional snorm16 formats,
// storing signed source-texel distances directly for high precision near the zero contour.
function surfaceSdfTextureData(sdf, out, limit = SURFACE_SDF_LIMIT) {
	const target = out && out.length === sdf.length ? out : new Uint16Array(sdf.length);
	for (let i = 0; i < sdf.length; i++) {
		const v = sdf[i];
		target[i] = floatToHalf(v > limit ? limit : v < -limit ? -limit : v);
	}
	return target;
}

function surfaceNormalTextureData(normals, out) {
	const rgba = normals.length % 4 === 0 && Number.isInteger(Math.sqrt(normals.length / 4));
	const stride = rgba ? 4 : 3, pixels = normals.length / stride;
	const target = out && out.length === pixels * 4 ? out : new Uint16Array(pixels * 4);
	for (let i = 0; i < pixels; i++) {
		const src = i * stride, dst = i * 4;
		target[dst] = floatToHalf(normals[src]);
		target[dst + 1] = floatToHalf(normals[src + 1]);
		target[dst + 2] = floatToHalf(normals[src + 2]);
		target[dst + 3] = stride === 4 ? floatToHalf(normals[src + 3]) : floatToHalf(SURFACE_FEATURE_NONE);
	}
	return target;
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
		data[14] = frame.rimWidth * dpr; data[15] = dpr * (frame.shadows ? 1 : -1);
		data[16] = frame.sampleCount; data[17] = frame.softness;
		data[18] = frame.planeCount + 1; data[19] = frame.indirect;
		for (let k = 0; k < frame.planeCount; k++) {
			const pl = frame.planes[k], o = SURFACE_HEADER_FLOATS + k * SURFACE_PLANE_FLOATS;
			data[o] = pl.ox * dpr; data[o + 1] = pl.oy * dpr; data[o + 2] = pl.period * dpr; data[o + 3] = pl.z;
			data[o + 4] = pl.opacity; data[o + 5] = pl.roughness; data[o + 6] = pl.metallic; data[o + 7] = pl.transmission;
			data[o + 8] = pl.emissive[0]; data[o + 9] = pl.emissive[1]; data[o + 10] = pl.emissive[2]; data[o + 11] = lodOf(pl.period * dpr);
			data[o + 12] = slotOf(pl.layer); data[o + 13] = k === frame.carrier ? 1 : 0; data[o + 14] = pl.ax; data[o + 15] = pl.ay;
			data[o + 16] = pl.rim;
			data[o + 20] = pl.thickness; data[o + 21] = pl.edgeWidth; data[o + 22] = SURFACE_EDGE_PROFILES[pl.profile] ?? 0; data[o + 23] = pl.z1;
		}
		const base = SURFACE_HEADER_FLOATS + MAX_LAYERS * SURFACE_PLANE_FLOATS;
		for (let s = 0; s < frame.sourceCount; s++) {
			const src = frame.sources[s], o = base + s * SURFACE_SOURCE_FLOATS;
			data[o] = src.x; data[o + 1] = src.y; data[o + 2] = src.z; data[o + 3] = src.radius;
			data[o + 4] = src.rgb[0]; data[o + 5] = src.rgb[1]; data[o + 6] = src.rgb[2]; data[o + 7] = src.spriteRadius;
		}
		return data;
	};
	return { pack, frame };
}

async function createWgpuSurfacePass({ device, makeGroup, surfaceBuffer, draw, layerArrayView, sampler, sdfArrayView, sdfSampler, normalArrayView, slotOf, lodOf }) {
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
		{ binding: 4, resource: sdfArrayView }, { binding: 5, resource: sdfSampler }, { binding: 7, resource: normalArrayView },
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
				{ binding: 4, resource: sdfArrayView }, { binding: 5, resource: sdfSampler }, { binding: 7, resource: normalArrayView },
			]) : null;
		},
		render(encoder, targetView) {
			draw(encoder, targetView, packer.frame.indirect > 0 && bounceGroup ? bouncePipeline : pipeline, packer.frame.indirect > 0 && bounceGroup ? bounceGroup : group);
		},
	};
}

if (typeof module !== 'undefined') module.exports = {
	wgpuSurfaceShader, wgpuSurfaceLightingShader, surfaceUniformBytes, createWgpuSurfacePacker, createWgpuSurfacePass,
	SURFACE_PLANE_FLOATS, SURFACE_SOURCE_FLOATS, SURFACE_HEADER_FLOATS, surfaceSdfTextureData, surfaceNormalTextureData,
};
