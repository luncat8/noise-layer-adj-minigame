// owns: receiver-based surface lighting reference math (geometry, segment visibility, BRDF, backlit rim) and the CPU Surface frame
// edit for: falloff, Fresnel/GGX/Smith, emitter/source semantics, per-sample Surface shading
const SURFACE_REFERENCE_DISTANCE = 1;
const SURFACE_MIN_ROUGHNESS = 0.08;
const SURFACE_F0_DIELECTRIC = 0.04;
const SURFACE_MIN_RADIUS = 0.02;
// Rims up to this width keep a flat, constant-bright edge; wider rims fade from the border.
const SURFACE_RIM_CONSTANT_WIDTH = 2;
// Wide-rim falloff shape: near-linear and far reaching, so a wide rim reads as a bloom of edge
// light from the border rather than a thin ring that a small width step can miss.
const SURFACE_RIM_BODY_POWER = 3;
const SURFACE_RIM_FLAT_POWER = 2;
// Shortest probe band: keeps the border-distance estimate smooth at thin widths.
const SURFACE_RIM_BAND = 6;
// Hot first pixels of a wide rim, so the border itself stays the brightest part of the band.
const SURFACE_RIM_CORE = 0.55;
const SURFACE_RIM_CORE_PX = 1.2;
// Edge radiance before attenuation and incidence: a full-strength rim reaches this in HDR.
const SURFACE_RIM_BOOST = 4.5;
const SURFACE_RIM_SPREAD = 0.5;
// Surfaces turned away from a backlight keep a dim silhouette instead of going black.
const SURFACE_RIM_FACING_FLOOR = 0.06;
// Lifted toward white by this fraction: a dark sheet still reads as a bright glass edge.
const SURFACE_RIM_TINT = 0.12;
// Softest texel alpha that still gets the full rim; below it the rim fades with the pixel.
const SURFACE_RIM_MIN_ALPHA = 0.5;
const SURFACE_RIM_DIAGONAL = Math.SQRT1_2;
// Eight unit rays on the axes and diagonals. Rays are walked in lockstep shells, so a direction
// between two rays still reports a crossing within one step of the nearest border.
const SURFACE_RIM_OFFSETS = [
	[1, 0], [SURFACE_RIM_DIAGONAL, SURFACE_RIM_DIAGONAL], [0, 1], [-SURFACE_RIM_DIAGONAL, SURFACE_RIM_DIAGONAL],
	[-1, 0], [-SURFACE_RIM_DIAGONAL, -SURFACE_RIM_DIAGONAL], [0, -1], [SURFACE_RIM_DIAGONAL, -SURFACE_RIM_DIAGONAL],
];
// Shells per band: enough that a diagonal wall does not over-read its walk length.
const SURFACE_RIM_STEPS = 6;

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

// Visibility through planes strictly between receiver and source; endpoints never occlude.
function segmentVisibility(receiver, source, casters, minDim, sampleAlpha) {
	let t = 1;
	for (let i = 0; i < casters.length; i++) {
		const c = casters[i];
		if (!c.visible || !c.opacity) continue;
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

// Rim shape for a two-sided sheet: the in-plane contour normal is the wall normal of the hole the
// light enters, so its cosine against the lateral light direction is the edge's own incidence.
function rimShape(rim, edge, edgeX, edgeY, lx, ly) {
	const r = rim < 0 ? 0 : rim > 1 ? 1 : rim;
	const e = edge < 0 ? 0 : edge > 1 ? 1 : edge;
	if (r === 0 || e === 0) return 0;
	const normal = Math.hypot(edgeX, edgeY);
	let facing = 1;
	if (normal > 1e-6) {
		const lobe = (edgeX * lx + edgeY * ly) / (normal * Math.max(Math.hypot(lx, ly), 1e-6) * SURFACE_RIM_SPREAD);
		const c = lobe < 0 ? 0 : lobe > 1 ? 1 : lobe;
		facing = SURFACE_RIM_FACING_FLOOR + (1 - SURFACE_RIM_FACING_FLOOR) * c;
	}
	return SURFACE_RIM_BOOST * r * e * facing;
}

// Straight radiance before coverage premultiply; N = V = (0,0,-1), L is normalized source direction.
// Specular carries the rendering-equation cosine: DFG / (4 NdotL NdotV) * NdotL with NdotV = 1.
function surfaceRadiance(albedo, roughness, metallic, emissive, transmission, lx, ly, lz, incident, out, edge = 0, rim = 0, edgeX = 0, edgeY = 0) {
	const NdotL = -lz;
	const inv = 1 / Math.max(1e-6, Math.hypot(lx, ly, lz - 1));
	const NdotH = -(lz - 1) * inv;
	const VdotH = NdotH;
	const r = roughness < SURFACE_MIN_ROUGHNESS ? SURFACE_MIN_ROUGHNESS : roughness > 1 ? 1 : roughness;
	const m = metallic < 0 ? 0 : metallic > 1 ? 1 : metallic;
	const tr = transmission < 0 ? 0 : transmission > 1 ? 1 : transmission;
	if (NdotL <= 0) {
		const shape = rimShape(rim, edge, edgeX, edgeY, lx, ly);
		for (let i = 0; i < 3; i++) {
			const back = (albedo[i] * tr * -NdotL + surfaceRimTint(albedo[i]) * shape) * incident[i] / Math.PI;
			out[i] = (back > 0 ? back : 0) + emissive[i];
		}
		return out;
	}
	const d = ggxDistribution(NdotH, r);
	const g = smithG(1, NdotL, r);
	for (let i = 0; i < 3; i++) {
		const F0 = SURFACE_F0_DIELECTRIC + (albedo[i] - SURFACE_F0_DIELECTRIC) * m;
		const f = fresnelSchlick(F0, VdotH);
		const diffuse = (albedo[i] / Math.PI) * NdotL * incident[i] * (1 - f) * (1 - m);
		const spec = (d * f * g) / 4 * incident[i];
		out[i] = diffuse + spec + emissive[i];
	}
	return out;
}

// Direct diffuse only: bounce sources never include specular, emissive or ambient light.
function surfaceDiffuse(albedo, metallic, transmission, lx, ly, lz, incident, out, edge = 0, rim = 0, edgeX = 0, edgeY = 0) {
	const NdotL = -lz;
	const inv = 1 / Math.max(1e-6, Math.hypot(lx, ly, lz - 1));
	const NdotH = -(lz - 1) * inv;
	const m = metallic < 0 ? 0 : metallic > 1 ? 1 : metallic;
	const tr = transmission < 0 ? 0 : transmission > 1 ? 1 : transmission;
	if (NdotL <= 0) {
		const shape = rimShape(rim, edge, edgeX, edgeY, lx, ly);
		for (let i = 0; i < 3; i++) out[i] = (albedo[i] * tr * -NdotL + surfaceRimTint(albedo[i]) * shape) * incident[i] / Math.PI;
		return out;
	}
	for (let i = 0; i < 3; i++) {
		const F0 = SURFACE_F0_DIELECTRIC + (albedo[i] - SURFACE_F0_DIELECTRIC) * m;
		const F = fresnelSchlick(F0, NdotH);
		out[i] = albedo[i] / Math.PI * NdotL * incident[i] * (1 - F) * (1 - m);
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
const SURFACE_SPRITE_RADIUS = 0.25;
const SURFACE_CPU_STEP = { low: 8, medium: 4, high: 2 };
// Finite-source diffusion: quality picks how many deterministic points sample the source disk.
// Same offsets in the WGSL shader so CPU and GPU average the identical sample set.
const SURFACE_DISK_SAMPLES = { low: 1, medium: 4, high: 8 };
const SURFACE_DISK_OFFSETS = [
	[0, 0], [0.5, 0.5], [-0.5, 0.5], [0.5, -0.5], [-0.5, -0.5],
	[0.35, 0], [-0.35, 0], [0, 0.35],
];
// Remaining transmittance below which deeper receivers cannot change an SDR/HDR pixel.
const SURFACE_OPAQUE = 1 / 4096;
const SURFACE_SRGB_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) SURFACE_SRGB_LUT[i] = srgbToLinear(i / 255);
const SURFACE_NO_EMISSION = [0, 0, 0];
const SURFACE_BACKGROUND_MATERIAL = { roughness: 0.5, metallic: 0, transmission: 0 };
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
	return t * t;
}

// A t² radial emitter of peak Le and radius R has mean radiance Le / 6, so it acts as a source of strength Le R² / 6.
function emitterStrength(radius) { return SURFACE_EMITTER_PEAK / 6 * radius * radius; }

// Planes are listed deep to front; unused slots stay invisible so they never cast.
function createSurfaceFrame() {
	const planes = [], sources = [];
	for (let i = 0; i < MAX_LAYERS; i++) {
		planes.push({ layer: null, visible: false, index: 0, z: 0, ox: 0, oy: 0, scale: 1, period: 1, opacity: 0, roughness: 0.5, metallic: 0, transmission: 0, rim: 0, edge: 0, edgeX: 0, edgeY: 0, emissive: [0, 0, 0], emissiveHex: '', emissiveStrength: 0, ax: 0.5, ay: 0.5 });
	}
	for (let i = 0; i <= MAX_LIGHTS; i++) sources.push({ x: 0, y: 0, z: 0, radius: SURFACE_MIN_RADIUS, rgb: [0, 0, 0] });
	return { w: 1, h: 1, minDim: 1, depthScale: 1, ambient: 0, rimWidth: DEFAULT_RIM_WIDTH, bg: [0, 0, 0], bgHex: '', bgX: 0, bgY: 0, bgZ: 0, background: false, carrier: -1, carrierCov: 0, sampleCount: SURFACE_DISK_SAMPLES.medium, softness: 0, indirect: 0, planeCount: 0, planes, sourceCount: 0, sources };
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
	p.transmission = m ? m.transmission : 0;
	p.rim = m ? m.rim ?? 0 : 0;
	p.edge = 0; p.edgeX = 0; p.edgeY = 0;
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
	const ds = L.depthScale ?? 1;
	frame.w = w; frame.h = h; frame.minDim = m; frame.depthScale = ds; frame.ambient = L.ambient ?? 0;
	const rimWidth = L.rimWidth ?? DEFAULT_RIM_WIDTH;
	frame.rimWidth = rimWidth < 0 ? 0 : rimWidth > MAX_RIM_WIDTH ? MAX_RIM_WIDTH : rimWidth;
	frame.sampleCount = SURFACE_DISK_SAMPLES[L.quality] ?? SURFACE_DISK_SAMPLES.medium;
	const so = L.softness ?? 0;
	frame.softness = so < 0 ? 0 : so > 1 ? 1 : so;
	const indirect = L.indirect ?? 0;
	frame.indirect = indirect < 0 ? 0 : indirect > 1 ? 1 : indirect;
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
	for (; k < frame.planes.length; k++) { frame.planes[k].visible = false; frame.planes[k].layer = null; }
	frame.sourceCount = lightCount;
	for (let s = 0; s < lightCount; s++) {
		const light = lights[s], src = frame.sources[s];
		const c = light.color || DEFAULT_LIGHT_COLOR;
		sourceWorld(light, w, h, ds, n, src);
		src.radius = light.radius ?? DEFAULT_LIGHT_RADIUS;
		src.rgb[0] = c[0] * light.i; src.rgb[1] = c[1] * light.i; src.rgb[2] = c[2] * light.i;
	}
	return frame;
}

// One source at the current receiver surfaceP; a back source only reaches two-sided sheets,
// where its flat transmission is shaped by the receiver's coverage edge (rim).
// Incident radiance is averaged over deterministic source-disk samples before one BRDF
// evaluation at the centre: finite-source diffusion of visibility and falloff, not a blur
// of layer albedo. Softness 0 collapses every sample to the centre, the hard point model.
function shadeSource(frame, sx, sy, sz, radius, r, g, b, albedo, mat, out, diffuseOut) {
	const P = surfaceP;
	const dx = sx - P.x, dy = sy - P.y, dz = sz - P.z;
	const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
	const inv = 1 / Math.max(dist, 1e-6);
	if (dz >= 0 && !(mat.transmission > 0) && !(mat.rim > 0 && mat.edge > 0)) return;
	const reach = radius * frame.softness;
	let kr = 0, kg = 0, kb = 0;
	for (let i = 0; i < frame.sampleCount; i++) {
		const o = SURFACE_DISK_OFFSETS[i];
		surfaceS.x = sx + o[0] * reach; surfaceS.y = sy + o[1] * reach; surfaceS.z = sz;
		const edx = surfaceS.x - P.x, edy = surfaceS.y - P.y;
		const edist = Math.sqrt(edx * edx + edy * edy + dz * dz);
		const k = SURFACE_LIGHT_SCALE * distanceFalloff(edist, radius) * segmentVisibility(P, surfaceS, frame.planes, frame.minDim, surfaceAlpha);
		kr += r * k; kg += g * k; kb += b * k;
	}
	if (kr <= 0 && kg <= 0 && kb <= 0) return;
	const n = frame.sampleCount;
	surfaceIncident[0] = kr / n; surfaceIncident[1] = kg / n; surfaceIncident[2] = kb / n;
	surfaceRadiance(albedo, mat.roughness, mat.metallic, SURFACE_NO_EMISSION, mat.transmission, dx * inv, dy * inv, dz * inv, surfaceIncident, surfaceTmp, mat.edge, mat.rim, mat.edgeX, mat.edgeY);
	out[0] += surfaceTmp[0]; out[1] += surfaceTmp[1]; out[2] += surfaceTmp[2];
	if (diffuseOut) {
		surfaceDiffuse(albedo, mat.metallic, mat.transmission, dx * inv, dy * inv, dz * inv, surfaceIncident, surfaceDiffuseTmp, mat.edge, mat.rim, mat.edgeX, mat.edgeY);
		diffuseOut[0] += surfaceDiffuseTmp[0]; diffuseOut[1] += surfaceDiffuseTmp[1]; diffuseOut[2] += surfaceDiffuseTmp[2];
	}
}

// The carrier is a coverage-masked area source sampled at the 2x2 nearest tile anchors; it never lights itself.
function shadeCarrier(frame, albedo, mat, out, diffuseOut) {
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
		shadeSource(frame, ax, ay, pl.z, re, rgb[0] * k, rgb[1] * k, rgb[2] * k, albedo, mat, out, diffuseOut);
	}
}

function surfaceLightSum(frame, albedo, mat, self, out, diffuseOut) {
	out[0] = out[1] = out[2] = 0;
	if (diffuseOut) diffuseOut[0] = diffuseOut[1] = diffuseOut[2] = 0;
	for (let s = 0; s < frame.sourceCount; s++) {
		const src = frame.sources[s];
		shadeSource(frame, src.x, src.y, src.z, src.radius, src.rgb[0], src.rgb[1], src.rgb[2], albedo, mat, out, diffuseOut);
	}
	if (frame.background) {
		const k = emitterStrength(SURFACE_BACKGROUND_RADIUS), rgb = SURFACE_BACKGROUND_RGB;
		shadeSource(frame, frame.bgX, frame.bgY, frame.bgZ, SURFACE_BACKGROUND_RADIUS, rgb[0] * k, rgb[1] * k, rgb[2] * k, albedo, mat, out, diffuseOut);
	}
	if (frame.carrier >= 0 && frame.carrier !== self) shadeCarrier(frame, albedo, mat, out, diffuseOut);
	return out;
}

function addSprite(src, t, out) {
	const r = (src.radius < SURFACE_MIN_RADIUS ? SURFACE_MIN_RADIUS : src.radius) * SURFACE_SPRITE_RADIUS;
	const k = t * SURFACE_EMITTER_PEAK * radialProfile(Math.hypot(surfaceP.x - src.x, surfaceP.y - src.y) / r);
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

// Rim light is the sheet material seen edge-on, so it brightens with the albedo instead of
// inheriting the transmission darkness of a thin sheet.
function surfaceRimTint(albedo) {
	const tint = albedo + (1 - albedo) * SURFACE_RIM_TINT;
	return tint < 0 ? 0 : tint > 1 ? 1 : tint;
}

// Linear straight albedo from the nearest texel; returns geometric coverage alpha * opacity.
function sampleAlbedo(pl, x, y, out) {
	const uv = tileUV(pl, x, y, surfaceUV);
	const pix = pl.layer.pix, o = texelOffset(uv.u, uv.v);
	out[0] = SURFACE_SRGB_LUT[pix[o]]; out[1] = SURFACE_SRGB_LUT[pix[o + 1]]; out[2] = SURFACE_SRGB_LUT[pix[o + 2]];
	return pix[o + 3] / 255 * pl.opacity;
}

// Filtered tile alpha so a probe sees the same soft edge the GPU sampler shows, and sub-pixel
// crossings can be interpolated instead of snapping to a texel.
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

// Rim probe. A one-CSS-pixel bilinear alpha gradient gives the outward contour normal, which is far
// steadier along a wall than any sum of ray crossings, plus the flat band fill at thin widths.
// Wider rims walk rays to the nearest half-coverage crossing for the border distance in CSS pixels.
// Relighting a soft border is per texel rather than per sample, so the covered alpha is divided
// back out by the receiver.
function rimEdge(pl, x, y, width) {
	if (!(pl.rim > 0) || !(width > 0)) return 0;
	const uv = tileUV(pl, x, y, surfaceRimUV);
	const center = surfaceAlphaLinear(pl, uv.u, uv.v);
	if (!(center > 0)) return 0;
	const inv = 1 / pl.period;
	pl.edgeX = surfaceAlphaLinear(pl, wrap01(uv.u - inv), uv.v) - surfaceAlphaLinear(pl, wrap01(uv.u + inv), uv.v);
	pl.edgeY = surfaceAlphaLinear(pl, uv.u, wrap01(uv.v - inv)) - surfaceAlphaLinear(pl, uv.u, wrap01(uv.v + inv));
	if (width <= SURFACE_RIM_CONSTANT_WIDTH) return rimFlat(pl);
	return rimFade(pl, uv, center, width, inv);
}

// A rim no wider than the constant width fills the one-pixel border band: the alpha the texel loses
// across that pixel is its share of the band, so the edge stays continuous and bright across both
// hard and soft alpha borders.
function rimFlat(pl) {
	const g = Math.hypot(pl.edgeX, pl.edgeY);
	return g < 0.04 ? 0 : g > 1 ? 1 : g;
}

// Wider rims fade from the border. Rays walk outward in lockstep shells, so the first crossing any
// ray finds is already the nearest border and the walk stops there. The band always probes at least
// 6px so a short rim keeps a quarter of its falloff instead of jumping from a flat ring to a
// distance ramp; a hot first-pixel core stays on top of a body whose falloff sharpens with width.
function rimFade(pl, uv, center, width, inv) {
	const band = width > SURFACE_RIM_BAND ? width : SURFACE_RIM_BAND;
	const threshold = center * 0.5;
	let prevR = 0, nearest = band, dirX = 0, dirY = 0, hit = false;
	for (let s = 1; s <= SURFACE_RIM_STEPS; s++) {
		const r = band * s / SURFACE_RIM_STEPS;
		if (hit || prevR >= width) break;
		for (let i = 0; i < SURFACE_RIM_OFFSETS.length; i++) {
			const dir = SURFACE_RIM_OFFSETS[i];
			const a = surfaceAlpha(pl, wrap01(uv.u + dir[0] * r * inv), wrap01(uv.v + dir[1] * r * inv));
			if (a >= threshold) continue;
			// Only this ray reaches back to prevR, so its straddling alpha is re-read once.
			const pa = surfaceAlpha(pl, wrap01(uv.u + dir[0] * prevR * inv), wrap01(uv.v + dir[1] * prevR * inv));
			// A shell that starts below the threshold cannot straddle it; the hit is then at prevR.
			const t = pa > threshold ? (pa - threshold) / Math.max(pa - a, 0.004) : 0;
			nearest = prevR + (r - prevR) * t;
			dirX = dir[0]; dirY = dir[1];
			hit = true;
			break;
		}
		if (hit) break;
		prevR = r;
	}
	if (!hit || nearest > width) return 0;
	// Deep inside a wide band the one-pixel gradient is flat, so the ray that found the border
	// itself supplies the wall direction the facing lobe needs.
	if (Math.abs(pl.edgeX) + Math.abs(pl.edgeY) < 1e-6) { pl.edgeX = dirX; pl.edgeY = dirY; }
	const u = 1 - nearest / (band * 1.5);
	const power = SURFACE_RIM_BODY_POWER + (SURFACE_RIM_FLAT_POWER - SURFACE_RIM_BODY_POWER) * Math.min(1, (width - 2) / 6);
	const body = u ** power;
	const core = SURFACE_RIM_CORE * Math.exp(-nearest / SURFACE_RIM_CORE_PX);
	return body > core ? body : core;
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
	// Edge light is per texel, so its alpha-shaped coverage is divided back out to keep a soft
	// border as bright as a hard one; layer opacity still fades the rim with the layer.
	const alpha = cov / pl.opacity;
	pl.edge = rimEdge(pl, x, y, frame.rimWidth) / (alpha < SURFACE_RIM_MIN_ALPHA ? SURFACE_RIM_MIN_ALPHA : alpha);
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
function shadeSurfaceSample(frame, x, y, out, bounce) {
	const P = surfaceP, amb = frame.ambient;
	const useBounce = bounce && frame.indirect > 0;
	P.x = x / frame.minDim; P.y = y / frame.minDim;
	out[0] = out[1] = out[2] = 0;
	let t = 1, s = frame.sourceCount - 1;
	for (let k = frame.planeCount - 1; k >= 0 && t > SURFACE_OPAQUE; k--) {
		const pl = frame.planes[k];
		for (; s >= 0 && frame.sources[s].z <= pl.z; s--) addSprite(frame.sources[s], t, out);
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
	for (; s >= 0; s--) addSprite(frame.sources[s], t, out);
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
		shadeSurfaceSample(frame, (cx + 0.5) * step, (cy + 0.5) * step, px, bounce);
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
	return (L.softness ?? 0) > 0 ? 'soft shadows (' + n + ' samples)' : 'hard shadows';
}

if (typeof module !== 'undefined') module.exports = {
	SURFACE_REFERENCE_DISTANCE, SURFACE_MIN_ROUGHNESS, SURFACE_F0_DIELECTRIC, SURFACE_MIN_RADIUS,
	SURFACE_RIM_CONSTANT_WIDTH, SURFACE_RIM_BODY_POWER, SURFACE_RIM_FLAT_POWER, SURFACE_RIM_BAND, SURFACE_RIM_STEPS, SURFACE_RIM_CORE, SURFACE_RIM_CORE_PX, SURFACE_RIM_BOOST, SURFACE_RIM_SPREAD,
	SURFACE_RIM_FACING_FLOOR, SURFACE_RIM_TINT, SURFACE_RIM_MIN_ALPHA, SURFACE_RIM_OFFSETS, rimShape, rimEdge, surfaceAlphaLinear, surfaceRimTint,
	SURFACE_DISK_SAMPLES, SURFACE_DISK_OFFSETS, surfaceShadowLabel,
	layerZ, backgroundZ, clampLightZ, surfaceMin, sourceWorld, receiverWorld, backgroundWorld,
	distanceFalloff, segmentT, segmentPoint, casterUV, segmentVisibility,
	srgbToLinear, linearToSrgb, hexToLinear, fresnelSchlick, ggxDistribution, smithG1, smithG,
	specularBRDF, surfaceRadiance, surfaceDiffuse, ambientTerm, coverageOf, premultiplyCoverage,
	SURFACE_LIGHT_SCALE, SURFACE_EMITTER_PEAK, SURFACE_BACKGROUND_RGB, SURFACE_BACKGROUND_RADIUS,
	SURFACE_CARRIER_RGB, SURFACE_CARRIER_RADIUS, SURFACE_SPRITE_RADIUS, SURFACE_CPU_STEP, SURFACE_OPAQUE, radialProfile, emitterStrength,
	createSurfaceFrame, buildSurfaceFrame, shadeSurfaceReceiver, shadeSurfaceBackground, shadeSurfaceSample, shadeSurfaceImage,
	surfaceAlpha, surfaceShadowLabel
};
