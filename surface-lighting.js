// owns: receiver-based surface lighting reference math (geometry, segment visibility, BRDF, backlit rim, solid bevel receivers) and the CPU Surface frame
// edit for: falloff, Fresnel/GGX/Smith, emitter/source semantics, solid receiver normals, per-sample Surface shading
const SURFACE_REFERENCE_DISTANCE = 1;
const SURFACE_MIN_ROUGHNESS = 0.08;
const SURFACE_F0_DIELECTRIC = 0.04;
const SURFACE_MIN_RADIUS = 0.02;
// Rim band profile: flat-bright within the plateau, then a power falloff to the set width.
const SURFACE_RIM_PLATEAU = 2;
const SURFACE_RIM_POWER = 1.5;
// First-pixel core above the plateau: the first covered pixel stays the brightest in the band.
const SURFACE_RIM_CORE = 0.55;
const SURFACE_RIM_CORE_PX = 0.9;
// Rim radiance before attenuation and facing: a full-strength rim reaches this in HDR.
const SURFACE_RIM_BOOST = 4.5;
const SURFACE_RIM_SPREAD = 0.5;
// Walls turned away from a backlight keep a dim silhouette instead of going black.
const SURFACE_RIM_FACING_FLOOR = 0.06;
// Rim tint lifted toward white by this fraction so dark sheets still read as glass.
const SURFACE_RIM_TINT = 0.12;
const SURFACE_RIM_CARDINALS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const SURFACE_RIM_RADII = [0.25, 0.5, 1];

function layerZ(i) { return i + 0.5; }
function backgroundZ(n) { return n + 0.5; }
function clampLightZ(z, n) { return z < 0 ? 0 : z > n ? n : z; }
function surfaceMin(w, h) { return w < h ? w : h; }

function sourceWorld(light, w, h, depthScale, n, out) {
	const m = w < h ? w : h;
	out.x = (light.x * w) / m;
	out.y = (light.y * h) / m;
	out.z = clampLightZ(light.z, n) * depthScale;
	return out;
}

function receiverWorld(px, py, layerIndex, depthScale, minDim, out) {
	out.x = px / minDim;
	out.y = py / minDim;
	out.z = (layerIndex + 0.5) * depthScale;
	return out;
}

function backgroundWorld(px, py, n, depthScale, minDim, out) {
	out.x = px / minDim;
	out.y = py / minDim;
	out.z = (n + 0.5) * depthScale;
	return out;
}

// Reference distance 1 world unit: intensity 1 gives falloff 1 at distance 1 with a point source.
function distanceFalloff(distance, radius) {
	const r = radius < SURFACE_MIN_RADIUS ? SURFACE_MIN_RADIUS : radius;
	const d = distance < 0 ? 0 : distance;
	return (SURFACE_REFERENCE_DISTANCE * SURFACE_REFERENCE_DISTANCE) / (d * d + r * r);
}

function segmentT(zReceiver, zSource, zCaster) {
	if (zSource === zReceiver) return -1;
	const t = (zCaster - zReceiver) / (zSource - zReceiver);
	return t > 0 && t < 1 ? t : -1;
}

function segmentPoint(px, py, pz, sx, sy, sz, zCaster, out) {
	const t = segmentT(pz, sz, zCaster);
	if (t < 0) return -1;
	out.x = px + t * (sx - px);
	out.y = py + t * (sy - py);
	out.z = pz + t * (sz - pz);
	return t;
}

function casterUV(caster, qx, qy, minDim, out) {
	const period = SPAN * caster.scale;
	let u = ((qx * minDim - caster.ox) / period) % 1;
	if (u < 0) u += 1;
	let v = ((qy * minDim - caster.oy) / period) % 1;
	if (v < 0) v += 1;
	out.u = u;
	out.v = v;
	return out;
}

const surfaceUV = { u: 0, v: 0 };
const surfaceRimUV = { u: 0, v: 0 };
const surfaceShadowUV = { u: 0, v: 0 };
const surfaceShadowField = { x: 0, y: 0, distance: 0, feature: 64 };

// Bounded height-aware occlusion through one solid slab [c.z, c.z1] over parameter range [lo, hi].
// Self-shadowing skips the first two source texels and adds a small depth bias so a convex bevel
// never hits its own bilinear stencil, while concave hole walls still catch grazing opposite lips.
function shadowSlabBlock(c, px, py, pz, sx, sy, sz, dz, lo, hi, minDim, isSelf) {
	const dx = sx - px, dy = sy - py;
	const texPerCss = TILE / c.period;
	const scale = minDim * texPerCss;
	let span = Math.sqrt(dx * dx + dy * dy) * (hi - lo) * scale;
	if (isSelf) {
		if (!(span > 2)) return 0;
		lo += (hi - lo) * (2 / span);
		span -= 2;
	}
	const band = c.profile === 'flat' ? 0 : c.edgeWidth * texPerCss;
	const bias = isSelf ? c.thickness * 0.02 : 0;
	const taps = span > 1 ? SURFACE_SHADOW_STEPS : 1;
	const step = (hi - lo) / taps;
	const k0 = lo + step * 0.5;
	let fx = (px + k0 * dx) * scale - c.ox * texPerCss;
	let fy = (py + k0 * dy) * scale - c.oy * texPerCss;
	const dfx = step * dx * scale, dfy = step * dy * scale;
	const zA = pz + lo * dz, zB = pz + hi * dz;
	const zMin = Math.min(zA, zB), zMax = Math.max(zA, zB);
	let zRay = pz + k0 * dz;
	const dzStep = step * dz;
	const sdf = c.sdf;
	let block = 0;
	for (let s = 0; s < taps; s++, fx += dfx, fy += dfy, zRay += dzStep) {
		const texels = surfaceSdfSample(sdf, TILE, fx, fy);
		if (texels <= -0.5) continue;
		if (band > 0 && texels < band + 2) {
			let feature = 64, distance = texels;
			if (c.normals && typeof surfaceNormalSample === 'function') {
				const field = surfaceNormalSample(c.normals, TILE, fx, fy, surfaceShadowField);
				feature = field.feature; distance = surfaceProfileDistance(texels, field.distance, feature);
			}
			const effective = typeof surfaceProfileBand === 'function' ? surfaceProfileBand(band, feature) : band;
			const u = distance <= 0 ? 0 : distance / effective;
			const h = surfaceEdgeHeight(c.profile, u, c.thickness), z = zRay - c.z;
			if (taps === 1 ? zMax - c.z <= h + bias || zMin - c.z >= c.thickness - h - bias : z <= h + bias || z >= c.thickness - h - bias) continue;
		} else if (isSelf && (taps === 1 ? zMax - c.z <= bias || zMin - c.z >= c.thickness - bias : zRay - c.z <= bias || zRay - c.z >= c.thickness - bias)) {
			continue;
		}
		const hit = texels >= 0.5 ? 1 : texels + 0.5;
		if (hit > block) {
			block = hit;
			if (block >= 1) return 1;
		}
	}
	return block;
}

// Height-aware occluders for stacks containing at least one solid layer. Thin sheets keep their
// exact single-tap plane test; solid slabs march the segment slice inside [z, z1].
function shadowOcclusion(px, py, pz, sx, sy, sz, casters, minDim, sampleAlpha, self = -1) {
	const dz = sz - pz;
	let t = 1;
	for (let i = 0; i < casters.length; i++) {
		const c = casters[i];
		if (!c.visible || !c.opacity) continue;
		const isSelf = i === self;
		if (!(c.z1 > c.z)) {
			if (isSelf || dz === 0) continue;
			const k = (c.z - pz) / dz;
			if (k <= 0 || k >= 1) continue;
			casterUV(c, px + k * (sx - px), py + k * (sy - py), minDim, surfaceShadowUV);
			const cov = sampleAlpha(c, surfaceShadowUV.u, surfaceShadowUV.v) * c.opacity;
			t *= 1 - (cov < 0 ? 0 : cov > 1 ? 1 : cov);
			if (t === 0) return 0;
			continue;
		}
		if (isSelf && pz <= c.z && sz <= c.z) continue;
		let lo = 0, hi = 1;
		if (dz === 0) {
			if (pz < c.z || pz > c.z1) continue;
		} else {
			lo = (c.z - pz) / dz; hi = (c.z1 - pz) / dz;
			if (lo > hi) { const tmp = lo; lo = hi; hi = tmp; }
			if (hi <= 0 || lo >= 1) continue;
			if (lo < 0) lo = 0;
			if (hi > 1) hi = 1;
			if (!(hi > lo)) continue;
		}
		const block = shadowSlabBlock(c, px, py, pz, sx, sy, sz, dz, lo, hi, minDim, isSelf);
		if (block <= 0) continue;
		t *= 1 - block * c.opacity;
		if (t === 0) return 0;
	}
	return t;
}

// Visibility through planes strictly between receiver and source; endpoints never occlude.
// A solid bevel sits behind its own front plane, so its own layer is skipped by index.
function segmentVisibility(receiver, source, casters, minDim, sampleAlpha, self = -1) {
	let t = 1;
	for (let i = 0; i < casters.length; i++) {
		const c = casters[i];
		if (i === self || !c.visible || !c.opacity) continue;
		const k = segmentT(receiver.z, source.z, c.z);
		if (k < 0) continue;
		casterUV(c, receiver.x + k * (source.x - receiver.x), receiver.y + k * (source.y - receiver.y), minDim, surfaceUV);
		const cov = sampleAlpha(c, surfaceUV.u, surfaceUV.v) * c.opacity;
		t *= 1 - (cov < 0 ? 0 : cov > 1 ? 1 : cov);
		if (t === 0) return 0;
	}
	return t;
}

function srgbToLinear(v) { return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }
function linearToSrgb(v) { return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055; }

function hexToLinear(hex, out) {
	const n = parseInt(hex.slice(1), 16) || 0;
	out[0] = srgbToLinear(((n >> 16) & 255) / 255);
	out[1] = srgbToLinear(((n >> 8) & 255) / 255);
	out[2] = srgbToLinear((n & 255) / 255);
	return out;
}

function fresnelSchlick(F0, cosTheta) {
	const c = cosTheta < 0 ? 0 : cosTheta > 1 ? 1 : cosTheta;
	const f = F0 < 0 ? 0 : F0 > 1 ? 1 : F0;
	const m = 1 - c;
	return f + (1 - f) * m * m * m * m * m;
}

function ggxDistribution(NdotH, roughness) {
	if (NdotH <= 0) return 0;
	const r = roughness < SURFACE_MIN_ROUGHNESS ? SURFACE_MIN_ROUGHNESS : roughness > 1 ? 1 : roughness;
	const a = r * r;
	const n = NdotH > 1 ? 1 : NdotH;
	const d = n * n * (a * a - 1) + 1;
	const v = (a * a) / (Math.PI * d * d);
	return v < 0 || !Number.isFinite(v) ? 0 : v;
}

function smithG1(Ndot, roughness) {
	if (Ndot <= 0) return 0;
	const r = roughness < SURFACE_MIN_ROUGHNESS ? SURFACE_MIN_ROUGHNESS : roughness > 1 ? 1 : roughness;
	const k = ((r + 1) * (r + 1)) / 8;
	const v = Ndot / (Ndot * (1 - k) + k);
	return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smithG(NdotV, NdotL, roughness) { return smithG1(NdotV, roughness) * smithG1(NdotL, roughness); }

function specularBRDF(NdotL, NdotV, NdotH, VdotH, roughness, F0) {
	if (NdotL <= 0 || NdotV <= 0) return 0;
	const d = ggxDistribution(NdotH, roughness);
	const g = smithG(NdotV, NdotL, roughness);
	const f = fresnelSchlick(F0, VdotH);
	const v = (d * f * g) / (4 * NdotL * NdotV);
	return v < 0 || !Number.isFinite(v) ? 0 : v;
}

// Additive rim coefficient for sources behind a two-sided sheet. edgeX/edgeY are the unit
// outward contour normal (out of the material, into the hole); facing follows that normal
// against the lateral light direction, with a dim floor on the far wall.
function rimShape(rim, edge, edgeX = 0, edgeY = 0, lx = 0, ly = 0) {
	const r = rim < 0 ? 0 : rim > 1 ? 1 : rim;
	const e = edge < 0 ? 0 : edge > 2 ? 2 : edge;
	if (r === 0 || e === 0) return 0;
	const normal = Math.hypot(edgeX, edgeY);
	const lateral = Math.hypot(lx, ly);
	let facing = 1;
	if (normal > 1e-6 && lateral > 1e-6) {
		const lobe = (edgeX * lx + edgeY * ly) / (normal * lateral * SURFACE_RIM_SPREAD);
		const c = lobe < 0 ? 0 : lobe > 1 ? 1 : lobe;
		facing = SURFACE_RIM_FACING_FLOOR + (1 - SURFACE_RIM_FACING_FLOOR) * c;
	}
	return SURFACE_RIM_BOOST * r * e * facing;
}

// Rim colour is the sheet material seen edge-on: albedo lifted toward white, independent of
// how dark the flat transmission term is.
function rimTint(a) {
	const t = a + (1 - a) * SURFACE_RIM_TINT;
	return t < 0 ? 0 : t > 1 ? 1 : t;
}

// Border-distance profile in CSS pixels: constant-bright plateau with a hot first pixel,
// then a power falloff that reaches 0 at the set width (half-pixel smooth tail).
function rimProfile(dist, width) {
	if (!(width > 0) || !(dist >= 0)) return 0;
	let body = 1;
	if (width > SURFACE_RIM_PLATEAU && dist > SURFACE_RIM_PLATEAU) {
		const t = (width - dist) / (width - SURFACE_RIM_PLATEAU);
		body = t <= 0 ? 0 : t ** SURFACE_RIM_POWER;
	}
	let outer = width + 0.5 - dist;
	outer = outer < 0 ? 0 : outer > 1 ? 1 : outer;
	outer = outer * outer * (3 - 2 * outer);
	return (1 + SURFACE_RIM_CORE * Math.exp(-dist / SURFACE_RIM_CORE_PX)) * body * outer;
}

// Straight radiance before coverage premultiply; V = (0,0,-1), N defaults to the front face, L is the normalized source direction.
// Specular carries the rendering-equation cosine: DFG / (4 NdotL NdotV) * NdotL, which reduces to DFG / (4 NdotV).
function surfaceRadiance(albedo, roughness, metallic, emissive, transmission, lx, ly, lz, incident, out, edge = 0, rim = 0, edgeX = 0, edgeY = 0, nx = 0, ny = 0, nz = -1, solid = false) {
	const NdotL = nx * lx + ny * ly + nz * lz;
	const inv = 1 / Math.max(1e-6, Math.hypot(lx, ly, lz - 1));
	const VdotH = -(lz - 1) * inv;
	const NdotH = (nx * lx + ny * ly + nz * (lz - 1)) * inv;
	const NdotV = -nz;
	const r = roughness < SURFACE_MIN_ROUGHNESS ? SURFACE_MIN_ROUGHNESS : roughness > 1 ? 1 : roughness;
	const m = metallic < 0 ? 0 : metallic > 1 ? 1 : metallic;
	const tr = transmission < 0 ? 0 : transmission > 1 ? 1 : transmission;
	if (NdotL <= 0) {
		const shape = rimShape(rim, edge, edgeX, edgeY, lx, ly);
		for (let i = 0; i < 3; i++) {
			const back = (albedo[i] * tr * -NdotL + rimTint(albedo[i]) * shape) * incident[i] / Math.PI;
			out[i] = (back > 0 ? back : 0) + emissive[i];
		}
		return out;
	}
	const d = ggxDistribution(NdotH, r);
	const g = smithG(NdotV, NdotL, r);
	const specScale = NdotV > 0 ? 0.25 / NdotV : 0;
	const rimLight = solid ? rimShape(rim, edge, edgeX, edgeY, lx, ly) / Math.PI : 0;
	for (let i = 0; i < 3; i++) {
		const F0 = SURFACE_F0_DIELECTRIC + (albedo[i] - SURFACE_F0_DIELECTRIC) * m;
		const f = fresnelSchlick(F0, VdotH);
		const diffuse = (albedo[i] / Math.PI) * NdotL * incident[i] * (1 - f) * (1 - m);
		const spec = (d * f * g) * specScale * incident[i];
		out[i] = diffuse + spec + emissive[i] + rimTint(albedo[i]) * rimLight * incident[i];
	}
	return out;
}

// Direct diffuse only: bounce sources never include specular, emissive or ambient light.
function surfaceDiffuse(albedo, metallic, transmission, lx, ly, lz, incident, out, edge = 0, rim = 0, edgeX = 0, edgeY = 0, nx = 0, ny = 0, nz = -1, solid = false) {
	const NdotL = nx * lx + ny * ly + nz * lz;
	const inv = 1 / Math.max(1e-6, Math.hypot(lx, ly, lz - 1));
	const VdotH = -(lz - 1) * inv;
	const m = metallic < 0 ? 0 : metallic > 1 ? 1 : metallic;
	const tr = transmission < 0 ? 0 : transmission > 1 ? 1 : transmission;
	if (NdotL <= 0) {
		const shape = rimShape(rim, edge, edgeX, edgeY, lx, ly);
		for (let i = 0; i < 3; i++) out[i] = (albedo[i] * tr * -NdotL + rimTint(albedo[i]) * shape) * incident[i] / Math.PI;
		return out;
	}
	const rimLight = solid ? rimShape(rim, edge, edgeX, edgeY, lx, ly) / Math.PI : 0;
	for (let i = 0; i < 3; i++) {
		const F0 = SURFACE_F0_DIELECTRIC + (albedo[i] - SURFACE_F0_DIELECTRIC) * m;
		const F = fresnelSchlick(F0, VdotH);
		out[i] = albedo[i] / Math.PI * NdotL * incident[i] * (1 - F) * (1 - m) + rimTint(albedo[i]) * rimLight * incident[i];
	}
	return out;
}

function ambientTerm(albedo, ambient, out) {
	out[0] = albedo[0] * ambient;
	out[1] = albedo[1] * ambient;
	out[2] = albedo[2] * ambient;
	return out;
}

function coverageOf(alpha, opacity) {
	const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
	const o = opacity < 0 ? 0 : opacity > 1 ? 1 : opacity;
	return a * o;
}

function premultiplyCoverage(radiance, coverage, out) {
	out[0] = radiance[0] * coverage;
	out[1] = radiance[1] * coverage;
	out[2] = radiance[2] * coverage;
	return out;
}

// Intensity 1 at the reference distance, on axis, reflects exactly the albedo: incident = PI * i * falloff.
const SURFACE_LIGHT_SCALE = Math.PI;
const SURFACE_EMITTER_PEAK = 4;
const SURFACE_BACKGROUND_RGB = [1, 0.72, 0.42];
const SURFACE_BACKGROUND_RADIUS = 0.55;
const SURFACE_CARRIER_RGB = [1, 0.8, 0.5];
const SURFACE_CARRIER_RADIUS = 0.35;
// The visible bulb is a core of the source disk: a full-radius sprite would cover the highlight beneath it.
const SURFACE_SPRITE_RADIUS = 0.0625;
const SURFACE_CPU_STEP = { low: 8, medium: 4, high: 2 };
// Finite-source diffusion: quality picks how many deterministic points sample the source disk.
// Same offsets in the WGSL shader so CPU and GPU average the identical sample set.
const SURFACE_DISK_SAMPLES = { low: 1, medium: 4, high: 8 };
const SURFACE_DISK_OFFSETS = [
	[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5],
	[0.5, 0.5], [-0.5, 0.5], [0.5, -0.5], [-0.5, -0.5],
];
const SURFACE_DISK_CENTER = [0, 0];
// Default depth scale relative to the solid thickness when first entering a lit solid view.
const SURFACE_DEPTH_SCALE = 0.3;

function effectiveDepthScale(world) {
	return world.lighting?.depthScale ?? 1;
}
// Remaining transmittance below which deeper receivers cannot change an SDR/HDR pixel.
const SURFACE_OPAQUE = 1 / 4096;
// Height-aware solid shadows: every crossing is free; only a covering crossing needs the z-visibility
// march, and it shares one fixed step budget so a bevel shadow costs at most SHADOW_STEPS taps.
const SURFACE_SHADOW_STEPS = 6;
const SURFACE_SRGB_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) SURFACE_SRGB_LUT[i] = srgbToLinear(i / 255);
const SURFACE_NO_EMISSION = [0, 0, 0];
const SURFACE_BACKGROUND_MATERIAL = { roughness: 0.5, metallic: 0, transmission: 0, nx: 0, ny: 0, nz: -1 };
const surfaceCarrierScratch = {};
const surfaceP = { x: 0, y: 0, z: 0 };
const surfaceS = { x: 0, y: 0, z: 0 };
const surfaceAlbedo = [0, 0, 0];
const surfaceSum = [0, 0, 0];
const surfaceIncident = [0, 0, 0];
const surfaceTmp = [0, 0, 0];
const surfaceDiffuseTmp = [0, 0, 0];
const surfaceDirectDiffuse = [0, 0, 0];
const surfaceIndirect = [0, 0, 0];
const surfacePixel = [0, 0, 0];

function radialProfile(d) {
	const t = d < 0 ? 1 : d > 1 ? 0 : 1 - d;
	return t * t * t;
}

// A t² radial emitter of peak Le and radius R has mean radiance Le / 6, so it acts as a source of strength Le R² / 6.
function emitterStrength(radius) { return SURFACE_EMITTER_PEAK / 6 * radius * radius; }

// Planes are listed deep to front; unused slots stay invisible so they never cast.
function createSurfaceFrame() {
	const planes = [], sources = [];
	for (let i = 0; i < MAX_LAYERS; i++) {
		planes.push({ layer: null, visible: false, index: 0, z: 0, z1: 0, ox: 0, oy: 0, scale: 1, period: 1, opacity: 0, roughness: 0.5, metallic: 0, transmission: 0, rim: 0, edge: 0, edgeX: 0, edgeY: 0, thickness: 0, edgeWidth: 0, profile: 'flat', sdf: null, normals: null, nx: 0, ny: 0, nz: -1, emissive: [0, 0, 0], emissiveHex: '', emissiveStrength: 0, ax: 0.5, ay: 0.5 });
	}
	for (let i = 0; i <= MAX_LIGHTS; i++) sources.push({ x: 0, y: 0, z: 0, radius: SURFACE_MIN_RADIUS, spriteRadius: 0, rgb: [0, 0, 0] });
	return { w: 1, h: 1, minDim: 1, depthScale: 1, ambient: 0, rimWidth: DEFAULT_RIM_WIDTH, heightShadows: false, bg: [0, 0, 0], bgHex: '', bgX: 0, bgY: 0, bgZ: 0, background: false, carrier: -1, carrierCov: 0, sampleCount: SURFACE_DISK_SAMPLES.medium, softness: DEFAULT_LIGHT_SOFTNESS, indirect: 0, shadows: true, planeCount: 0, planes, sourceCount: 0, sources };
}

function texelOffset(u, v) {
	const tx = Math.min(TILE - 1, (u * TILE) | 0);
	const ty = Math.min(TILE - 1, (v * TILE) | 0);
	return (ty * TILE + tx) * 4;
}

function surfaceAlpha(plane, u, v) { return plane.layer.pix[texelOffset(u, v) + 3] / 255; }

function fillPlane(p, l, i, ds) {
	const m = l.material;
	p.layer = l; p.visible = true; p.index = i; p.z = (i + 0.5) * ds;
	p.ox = l.ox; p.oy = l.oy; p.scale = l.scale; p.period = SPAN * l.scale;
	p.opacity = l.opacity > 1 ? 1 : l.opacity;
	p.ax = l.lightAnchor ? l.lightAnchor[0] : 0.5;
	p.ay = l.lightAnchor ? l.lightAnchor[1] : 0.5;
	p.roughness = m ? m.roughness : 0.5;
	p.metallic = m ? m.metallic : 0;
	const thickness = m ? m.thickness ?? 0 : 0;
	const solid = thickness > 0;
	p.z1 = solid ? p.z + thickness * ds : p.z;
	p.thickness = solid ? thickness * ds : 0;
	p.edgeWidth = m ? m.edgeWidth ?? 0 : 0;
	p.profile = m ? m.edge ?? 'flat' : 'flat';
	p.sdf = solid ? surfaceLayerSdf(l) : null;
	p.normals = solid && p.profile !== 'flat' && p.edgeWidth > 0 && typeof surfaceLayerNormals === 'function' ? surfaceLayerNormals(l) : null;
	p.transmission = solid ? 0 : m ? m.transmission : 0;
	p.rim = m ? m.rim ?? 0 : 0;
	p.edge = 0; p.edgeX = 0; p.edgeY = 0;
	p.nx = 0; p.ny = 0; p.nz = -1;
	const hex = m ? m.emissive : '#000000', strength = m ? m.emissiveStrength : 0;
	if (p.emissiveHex === hex && p.emissiveStrength === strength) return;
	hexToLinear(hex, p.emissive);
	for (let c = 0; c < 3; c++) p.emissive[c] *= strength;
	p.emissiveHex = hex; p.emissiveStrength = strength;
}

// Lights must arrive deep-first (gatherLights order) so sprites enter the compose at their depth.
function buildSurfaceFrame(world, w, h, lights, lightCount, frame) {
	const L = world.lighting;
	const n = world.layers.length;
	const m = w < h ? w : h;
	// One spacing rule for Surface and 3D: the world's depth scale times the slab thickness
	// reads as the same stack depth in both views (app.syncStackDepth writes the world value).
	const ds = effectiveDepthScale(world);
	frame.w = w; frame.h = h; frame.minDim = m; frame.depthScale = ds; frame.ambient = L.ambient ?? 0;
	const rimWidth = L.rimWidth ?? DEFAULT_RIM_WIDTH;
	frame.rimWidth = rimWidth < 0 ? 0 : rimWidth > MAX_RIM_WIDTH ? MAX_RIM_WIDTH : rimWidth;
	frame.sampleCount = SURFACE_DISK_SAMPLES[L.quality] ?? SURFACE_DISK_SAMPLES.medium;
	const so = L.softness ?? DEFAULT_LIGHT_SOFTNESS;
	frame.softness = so < 0 ? 0 : so > MAX_LIGHT_SOFTNESS ? MAX_LIGHT_SOFTNESS : so;
	const indirect = L.indirect ?? 0;
	frame.indirect = indirect < 0 ? 0 : indirect > 1 ? 1 : indirect;
	frame.shadows = world.lightShadow !== 'off';
	if (frame.bgHex !== world.bg) { hexToLinear(world.bg, frame.bg); frame.bgHex = world.bg; }
	frame.background = Boolean(L.background);
	frame.bgX = w / 2 / m; frame.bgY = h / 2 / m; frame.bgZ = (n + 0.5) * ds;
	const carrier = L.deep ? pickCarrier(world, surfaceCarrierScratch) : null;
	frame.carrier = -1;
	let k = 0;
	for (let i = n - 1; i >= 0; i--) {
		const l = world.layers[i];
		if (!l.visible || !(l.opacity > 0)) continue;
		const p = frame.planes[k];
		fillPlane(p, l, i, ds);
		if (carrier && carrier.index === i) {
			frame.carrier = k;
			frame.carrierCov = l.pix[texelOffset(p.ax, p.ay) + 3] / 255 * p.opacity;
		}
		k++;
	}
	frame.planeCount = k;
	// Height-aware occlusion only pays off when a solid is in the stack; thin scenes keep the one-tap segment.
	let volumes = 0;
	for (let j = 0; j < k; j++) if (frame.planes[j].z1 > frame.planes[j].z) volumes = 1;
	frame.heightShadows = Boolean(volumes);
	for (; k < frame.planes.length; k++) { frame.planes[k].visible = false; frame.planes[k].layer = null; frame.planes[k].z1 = frame.planes[k].z; }
	frame.sourceCount = lightCount;
	for (let s = 0; s < lightCount; s++) {
		const light = lights[s], src = frame.sources[s];
		const c = light.color || DEFAULT_LIGHT_COLOR;
		sourceWorld(light, w, h, ds, n, src);
		const radius = light.radius ?? DEFAULT_LIGHT_RADIUS;
		src.radius = light.sourceRadius ?? radius;
		src.spriteRadius = Math.max(radius, SURFACE_MIN_RADIUS) * SURFACE_SPRITE_RADIUS;
		src.rgb[0] = c[0] * light.i; src.rgb[1] = c[1] * light.i; src.rgb[2] = c[2] * light.i;
	}
	return frame;
}

// Back sources can light thin-sheet transmission and contour rim; solid receivers accept the rim only at an edge.
// Incident radiance is averaged over deterministic source-disk samples before one BRDF
// evaluation at the centre: finite-source diffusion of visibility and falloff, not a blur
// of layer albedo. Softness 0 collapses every sample to the centre, the hard point model.
function shadeSource(frame, sx, sy, sz, radius, r, g, b, albedo, mat, self, out, diffuseOut) {
	const P = surfaceP;
	const dx = sx - P.x, dy = sy - P.y, dz = sz - P.z;
	const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
	const inv = 1 / Math.max(dist, 1e-6);
	if (mat.thickness > 0) {
		if (mat.nx * dx + mat.ny * dy + mat.nz * dz <= 0 && !(mat.rim > 0 && mat.edge > 0)) return;
	} else if (dz >= 0 && !(mat.transmission > 0) && !(mat.rim > 0 && mat.edge > 0)) {
		return;
	}
	const reach = radius * frame.softness;
	let kr = 0, kg = 0, kb = 0;
	for (let i = 0; i < frame.sampleCount; i++) {
		const o = frame.sampleCount === 1 ? SURFACE_DISK_CENTER : SURFACE_DISK_OFFSETS[i];
		surfaceS.x = sx + o[0] * reach; surfaceS.y = sy + o[1] * reach; surfaceS.z = sz;
		const edx = surfaceS.x - P.x, edy = surfaceS.y - P.y;
		const edist = Math.sqrt(edx * edx + edy * edy + dz * dz);
		const vis = !frame.shadows ? 1
			: frame.heightShadows
				? shadowOcclusion(P.x, P.y, P.z, surfaceS.x, surfaceS.y, surfaceS.z, frame.planes, frame.minDim, surfaceAlpha, self)
				: segmentVisibility(P, surfaceS, frame.planes, frame.minDim, surfaceAlpha, self);
		const k = SURFACE_LIGHT_SCALE * distanceFalloff(edist, radius) * vis;
		kr += r * k; kg += g * k; kb += b * k;
	}
	if (kr <= 0 && kg <= 0 && kb <= 0) return;
	const n = frame.sampleCount;
	surfaceIncident[0] = kr / n; surfaceIncident[1] = kg / n; surfaceIncident[2] = kb / n;
	const solid = mat.thickness > 0;
	surfaceRadiance(albedo, mat.roughness, mat.metallic, SURFACE_NO_EMISSION, mat.transmission, dx * inv, dy * inv, dz * inv, surfaceIncident, surfaceTmp, mat.edge, mat.rim, mat.edgeX, mat.edgeY, mat.nx, mat.ny, mat.nz, solid);
	out[0] += surfaceTmp[0]; out[1] += surfaceTmp[1]; out[2] += surfaceTmp[2];
	if (diffuseOut) {
		surfaceDiffuse(albedo, mat.metallic, mat.transmission, dx * inv, dy * inv, dz * inv, surfaceIncident, surfaceDiffuseTmp, mat.edge, mat.rim, mat.edgeX, mat.edgeY, mat.nx, mat.ny, mat.nz, solid);
		diffuseOut[0] += surfaceDiffuseTmp[0]; diffuseOut[1] += surfaceDiffuseTmp[1]; diffuseOut[2] += surfaceDiffuseTmp[2];
	}
}

// The carrier is a coverage-masked area source sampled at the 2x2 nearest tile anchors; it never lights itself.
function shadeCarrier(frame, albedo, mat, self, out, diffuseOut) {
	const pl = frame.planes[frame.carrier];
	const m = frame.minDim, period = pl.period;
	const bx = Math.floor((surfaceP.x * m - pl.ox) / period - pl.ax);
	const by = Math.floor((surfaceP.y * m - pl.oy) / period - pl.ay);
	const re = SURFACE_CARRIER_RADIUS * period / m;
	const k = emitterStrength(re) * frame.carrierCov;
	const rgb = SURFACE_CARRIER_RGB;
	for (let j = 0; j < 4; j++) {
		const ax = (pl.ox + (bx + (j & 1) + pl.ax) * period) / m;
		const ay = (pl.oy + (by + (j >> 1) + pl.ay) * period) / m;
		shadeSource(frame, ax, ay, pl.z, re, rgb[0] * k, rgb[1] * k, rgb[2] * k, albedo, mat, self, out, diffuseOut);
	}
}

function surfaceLightSum(frame, albedo, mat, self, out, diffuseOut) {
	out[0] = out[1] = out[2] = 0;
	if (diffuseOut) diffuseOut[0] = diffuseOut[1] = diffuseOut[2] = 0;
	for (let s = 0; s < frame.sourceCount; s++) {
		const src = frame.sources[s];
		shadeSource(frame, src.x, src.y, src.z, src.radius, src.rgb[0], src.rgb[1], src.rgb[2], albedo, mat, self, out, diffuseOut);
	}
	if (frame.background) {
		const k = emitterStrength(SURFACE_BACKGROUND_RADIUS), rgb = SURFACE_BACKGROUND_RGB;
		shadeSource(frame, frame.bgX, frame.bgY, frame.bgZ, SURFACE_BACKGROUND_RADIUS, rgb[0] * k, rgb[1] * k, rgb[2] * k, albedo, mat, self, out, diffuseOut);
	}
	if (frame.carrier >= 0 && frame.carrier !== self) shadeCarrier(frame, albedo, mat, self, out, diffuseOut);
	return out;
}

// A bilinear core keeps sub-sample bulbs visible between the four nearest sample centres.
function addSprite(src, t, out, resolution) {
	const dx = Math.abs(surfaceP.x - src.x), dy = Math.abs(surfaceP.y - src.y);
	const core = Math.max(0, 1 - dx * resolution) * Math.max(0, 1 - dy * resolution);
	const glow = radialProfile(Math.hypot(dx, dy) / src.spriteRadius);
	const k = t * SURFACE_EMITTER_PEAK * (glow + (1 - glow) * core);
	out[0] += src.rgb[0] * k; out[1] += src.rgb[1] * k; out[2] += src.rgb[2] * k;
}

function carrierGlow(pl, x, y) {
	let u = (x - pl.ox) / pl.period - pl.ax + 0.5;
	let v = (y - pl.oy) / pl.period - pl.ay + 0.5;
	u -= Math.floor(u) + 0.5;
	v -= Math.floor(v) + 0.5;
	return SURFACE_EMITTER_PEAK * radialProfile(Math.hypot(u, v) / SURFACE_CARRIER_RADIUS);
}

function tileUV(pl, x, y, out) {
	let u = ((x - pl.ox) / pl.period) % 1;
	if (u < 0) u += 1;
	let v = ((y - pl.oy) / pl.period) % 1;
	if (v < 0) v += 1;
	out.u = u; out.v = v;
	return out;
}

function wrap01(x) { const w = x % 1; return w < 0 ? w + 1 : w; }

// Linear straight albedo from the nearest texel; returns geometric coverage alpha * opacity.
function sampleAlbedo(pl, x, y, out) {
	const uv = tileUV(pl, x, y, surfaceUV);
	const pix = pl.layer.pix, o = texelOffset(uv.u, uv.v);
	out[0] = SURFACE_SRGB_LUT[pix[o]]; out[1] = SURFACE_SRGB_LUT[pix[o + 1]]; out[2] = SURFACE_SRGB_LUT[pix[o + 2]];
	return pix[o + 3] / 255 * pl.opacity;
}

// Filtered tile alpha so the gradient reads the same soft edge the GPU sampler shows.
function surfaceAlphaLinear(pl, u, v) {
	const pix = pl.layer.pix;
	const fx = u * TILE - 0.5, fy = v * TILE - 0.5;
	const x0 = Math.floor(fx), y0 = Math.floor(fy);
	const tx = fx - x0, ty = fy - y0;
	const xa = ((x0 % TILE) + TILE) % TILE, xb = (xa + 1) % TILE;
	const ya = ((y0 % TILE) + TILE) % TILE, yb = (ya + 1) % TILE;
	const o00 = (ya * TILE + xa) * 4 + 3, o10 = (ya * TILE + xb) * 4 + 3;
	const o01 = (yb * TILE + xa) * 4 + 3, o11 = (yb * TILE + xb) * 4 + 3;
	const top = pix[o00] + (pix[o10] - pix[o00]) * tx;
	const bottom = pix[o01] + (pix[o11] - pix[o01]) * tx;
	return (top + (bottom - top) * ty) / 255;
}

// Nearest texel alpha at float texel coordinates, wrapped; the CPU probe's cheap tap.
function rimTexelAlpha(pl, fx, fy) {
	let xi = Math.floor(fx) % TILE;
	if (xi < 0) xi += TILE;
	let yi = Math.floor(fy) % TILE;
	if (yi < 0) yi += TILE;
	return pl.layer.pix[(yi * TILE + xi) * 4 + 3] / 255;
}

// Border-distance rim probe. Cardinal taps at quarter/half/full width trigger the band test and
// estimate the outward normal; a single march along that normal finds the alpha-0.5 crossing for
// the distance. Near the border a one-pixel bilinear gradient supplies the exact normal.
function rimEdge(pl, x, y, width, center) {
	pl.edgeX = 0; pl.edgeY = 0;
	if (!(pl.rim > 0) || !(width > 0) || !(center > 0)) return 0;
	const uv = tileUV(pl, x, y, surfaceRimUV);
	const fx = uv.u * TILE, fy = uv.v * TILE;
	const texScale = TILE / pl.period;
	let dirX = 0, dirY = 0, best = 0, bestX = 1, bestY = 0, triggered = false;
	for (let k = 0; k < SURFACE_RIM_RADII.length && !triggered; k++) {
		const r = width * SURFACE_RIM_RADII[k] * texScale;
		for (let i = 0; i < SURFACE_RIM_CARDINALS.length; i++) {
			const d = SURFACE_RIM_CARDINALS[i];
			const a = rimTexelAlpha(pl, fx + d[0] * r, fy + d[1] * r);
			const deficit = center - a;
			if (deficit > 0) {
				dirX += d[0] * deficit; dirY += d[1] * deficit;
				if (deficit > best) { best = deficit; bestX = d[0]; bestY = d[1]; }
			}
			if (a < 0.5) triggered = true;
		}
	}
	if (!triggered && best <= 0.25) return 0;
	let len = Math.hypot(dirX, dirY);
	if (len < 1e-6) { dirX = bestX; dirY = bestY; len = best; }
	if (!(len > 1e-6)) return 0;
	dirX /= len; dirY /= len;
	let step = width / 8;
	if (step < 0.25) step = 0.25;
	else if (step > 1.5) step = 1.5;
	let prevR = 0, prevA = center, dist = -1;
	for (let r = step; r <= width + step * 0.5; r += step) {
		const a = rimTexelAlpha(pl, fx + dirX * r * texScale, fy + dirY * r * texScale);
		if (a < 0.5) {
			dist = prevA > 0.5 ? prevR + (r - prevR) * (prevA - 0.5) / Math.max(prevA - a, 0.004) : prevR;
			break;
		}
		prevR = r; prevA = a;
	}
	if (dist < 0) return 0;
	if (dist <= 2.5 || width <= SURFACE_RIM_PLATEAU) {
		const inv = 1 / pl.period;
		const gx = surfaceAlphaLinear(pl, wrap01(uv.u - inv), uv.v) - surfaceAlphaLinear(pl, wrap01(uv.u + inv), uv.v);
		const gy = surfaceAlphaLinear(pl, uv.u, wrap01(uv.v - inv)) - surfaceAlphaLinear(pl, uv.u, wrap01(uv.v + inv));
		const gl = Math.hypot(gx, gy);
		if (gl > 1e-4) { dirX = gx / gl; dirY = gy / gl; }
	}
	pl.edgeX = dirX; pl.edgeY = dirY;
	return rimProfile(dist, width);
}

const surfaceSolidUV = { u: 0, v: 0 };
const surfaceSolidOut = { depth: 0, nx: 0, ny: 0, nz: -1 };

// A solid receiver is the bevelled surface, not the front plane: its depth and normal come from the layer SDF.
function placeSolidReceiver(frame, pl, x, y) {
	const uv = tileUV(pl, x, y, surfaceSolidUV);
	const s = surfaceSolidOut;
	surfaceSolidSurface(pl.sdf, TILE, uv.u * TILE, uv.v * TILE, pl.period / TILE, frame.minDim, pl, s, pl.normals);
	surfaceP.z = pl.z + s.depth;
	pl.nx = s.nx; pl.ny = s.ny; pl.nz = s.nz;
}

function shadeSurfaceReceiver(frame, x, y, k, out, diffuseOut) {
	const pl = frame.planes[k], P = surfaceP;
	P.x = x / frame.minDim; P.y = y / frame.minDim; P.z = pl.z;
	const cov = sampleAlbedo(pl, x, y, surfaceAlbedo);
	if (cov <= 0) {
		out[0] = out[1] = out[2] = 0;
		pl.edge = 0; pl.edgeX = 0; pl.edgeY = 0;
		if (diffuseOut) diffuseOut[0] = diffuseOut[1] = diffuseOut[2] = 0;
		return 0;
	}
	pl.edge = rimEdge(pl, x, y, frame.rimWidth, pl.opacity > 0 ? cov / pl.opacity : cov);
	if (pl.thickness > 0) placeSolidReceiver(frame, pl, x, y);
	surfaceLightSum(frame, surfaceAlbedo, pl, k, out, diffuseOut);
	return cov;
}

function shadeSurfaceBackground(frame, out, diffuseOut) {
	const P = surfaceP;
	P.z = frame.bgZ;
	surfaceLightSum(frame, frame.bg, SURFACE_BACKGROUND_MATERIAL, -1, out, diffuseOut);
}

// CPU reference for one CSS-pixel sample: lit receivers composed front to back by coverage, so
// receivers under opaque texels are never shaded; sprites enter at their depth, the background last.
function shadeSurfaceSample(frame, x, y, out, bounce, step = 1) {
	const resolution = frame.minDim / step;
	const P = surfaceP, amb = frame.ambient;
	const useBounce = bounce && frame.indirect > 0;
	P.x = x / frame.minDim; P.y = y / frame.minDim;
	out[0] = out[1] = out[2] = 0;
	let t = 1, s = frame.sourceCount - 1;
	for (let k = frame.planeCount - 1; k >= 0 && t > SURFACE_OPAQUE; k--) {
		const pl = frame.planes[k];
		for (; s >= 0 && frame.sources[s].z <= pl.z; s--) addSprite(frame.sources[s], t, out, resolution);
		const cov = shadeSurfaceReceiver(frame, x, y, k, surfaceSum, useBounce ? surfaceDirectDiffuse : null);
		if (cov <= 0) continue;
		if (useBounce) surfaceBounceGather(frame, bounce, x, y, k, surfaceIndirect);
		const cg = k === frame.carrier ? carrierGlow(pl, x, y) : 0;
		const w = t * cov;
		for (let c = 0; c < 3; c++) {
			const indirect = useBounce ? Math.min(surfaceAlbedo[c] / Math.PI * surfaceIndirect[c] * frame.indirect, surfaceDirectDiffuse[c]) : 0;
			out[c] += (surfaceAlbedo[c] * amb + pl.emissive[c] + SURFACE_CARRIER_RGB[c] * cg + surfaceSum[c] + indirect) * w;
		}
		t *= 1 - cov;
	}
	if (t <= SURFACE_OPAQUE) return out;
	for (; s >= 0; s--) addSprite(frame.sources[s], t, out, resolution);
	shadeSurfaceBackground(frame, surfaceSum, useBounce ? surfaceDirectDiffuse : null);
	if (useBounce) surfaceBounceGather(frame, bounce, x, y, frame.planeCount, surfaceIndirect);
	const glow = frame.background ? SURFACE_EMITTER_PEAK * radialProfile(Math.hypot(P.x - frame.bgX, P.y - frame.bgY) / SURFACE_BACKGROUND_RADIUS) : 0;
	for (let c = 0; c < 3; c++) {
		const indirect = useBounce ? Math.min(frame.bg[c] / Math.PI * surfaceIndirect[c] * frame.indirect, surfaceDirectDiffuse[c]) : 0;
		out[c] += (frame.bg[c] * amb + surfaceSum[c] + SURFACE_BACKGROUND_RGB[c] * glow + indirect) * t;
	}
	return out;
}

// Reduced-resolution CPU image: one sample per step x step CSS cell, SDR shoulder then sRGB bytes.
function shadeSurfaceImage(frame, sw, sh, step, bytes, bounce) {
	const px = surfacePixel;
	for (let cy = 0; cy < sh; cy++) for (let cx = 0; cx < sw; cx++) {
		shadeSurfaceSample(frame, (cx + 0.5) * step, (cy + 0.5) * step, px, bounce, step);
		const peak = Math.max(px[0], px[1], px[2]);
		const k = 1 / Math.sqrt(1 + peak * peak);
		const o = (cy * sw + cx) * 4;
		bytes[o] = linearToSrgb(px[0] * k) * 255;
		bytes[o + 1] = linearToSrgb(px[1] * k) * 255;
		bytes[o + 2] = linearToSrgb(px[2] * k) * 255;
		bytes[o + 3] = 255;
	}
	return bytes;
}

// Shared Surface status label: shadow diffusion depends on quality and softness together.
function surfaceShadowLabel(L) {
	const n = SURFACE_DISK_SAMPLES[L.quality] ?? SURFACE_DISK_SAMPLES.medium;
	return n > 1 && (L.softness ?? DEFAULT_LIGHT_SOFTNESS) > 0 ? 'soft shadows (' + n + ' samples)' : 'hard shadows';
}

if (typeof module !== 'undefined') module.exports = {
	SURFACE_REFERENCE_DISTANCE, SURFACE_MIN_ROUGHNESS, SURFACE_F0_DIELECTRIC, SURFACE_MIN_RADIUS,
	SURFACE_RIM_PLATEAU, SURFACE_RIM_POWER, SURFACE_RIM_CORE, SURFACE_RIM_CORE_PX, SURFACE_RIM_BOOST, SURFACE_RIM_SPREAD,
	SURFACE_RIM_FACING_FLOOR, SURFACE_RIM_TINT, rimShape, rimTint, rimProfile, rimEdge, surfaceAlphaLinear,
	SURFACE_DISK_SAMPLES, SURFACE_DISK_OFFSETS, SURFACE_SHADOW_STEPS, surfaceShadowLabel,
	layerZ, backgroundZ, clampLightZ, surfaceMin, sourceWorld, receiverWorld, backgroundWorld,
	distanceFalloff, segmentT, segmentPoint, casterUV, segmentVisibility,
	srgbToLinear, linearToSrgb, hexToLinear, fresnelSchlick, ggxDistribution, smithG1, smithG,
	specularBRDF, surfaceRadiance, surfaceDiffuse, ambientTerm, coverageOf, premultiplyCoverage,
	SURFACE_LIGHT_SCALE, SURFACE_EMITTER_PEAK, SURFACE_BACKGROUND_RGB, SURFACE_BACKGROUND_RADIUS,
	SURFACE_CARRIER_RGB, SURFACE_CARRIER_RADIUS, SURFACE_SPRITE_RADIUS, SURFACE_CPU_STEP, SURFACE_DEPTH_SCALE, effectiveDepthScale, SURFACE_OPAQUE, radialProfile, emitterStrength,
	createSurfaceFrame, buildSurfaceFrame, shadeSurfaceReceiver, shadeSurfaceBackground, shadeSurfaceSample, shadeSurfaceImage,
	surfaceAlpha, shadowOcclusion
};
