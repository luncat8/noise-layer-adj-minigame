// owns: receiver-based surface lighting reference math (geometry, segment visibility, BRDF)
// edit for: falloff, Fresnel/GGX/Smith, diffuse/specular response and world conversion
const SURFACE_REFERENCE_DISTANCE = 1;
const SURFACE_MIN_ROUGHNESS = 0.08;
const SURFACE_F0_DIELECTRIC = 0.04;
const SURFACE_MIN_RADIUS = 0.02;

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

// Visibility through planes strictly between receiver and source; endpoints never occlude.
function segmentVisibility(receiver, source, casters, minDim, sampleAlpha) {
	let t = 1;
	for (let i = 0; i < casters.length; i++) {
		const c = casters[i];
		if (!c.visible || !c.opacity) continue;
		const k = segmentT(receiver.z, source.z, c.z);
		if (k < 0) continue;
		const qx = receiver.x + k * (source.x - receiver.x);
		const qy = receiver.y + k * (source.y - receiver.y);
		const period = SPAN * c.scale;
		let u = ((qx * minDim - c.ox) / period) % 1;
		if (u < 0) u += 1;
		let v = ((qy * minDim - c.oy) / period) % 1;
		if (v < 0) v += 1;
		const cov = sampleAlpha(c, u, v) * c.opacity;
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

// Straight radiance before coverage premultiply; N = V = (0,0,-1), L is normalized source direction.
function surfaceRadiance(albedo, roughness, metallic, emissive, transmission, lx, ly, lz, incident, out) {
	const NdotL = -lz;
	const inv = 1 / Math.max(1e-6, Math.hypot(lx, ly, lz - 1));
	const NdotH = -(lz - 1) * inv;
	const VdotH = NdotH;
	const r = roughness < SURFACE_MIN_ROUGHNESS ? SURFACE_MIN_ROUGHNESS : roughness > 1 ? 1 : roughness;
	const m = metallic < 0 ? 0 : metallic > 1 ? 1 : metallic;
	const tr = transmission < 0 ? 0 : transmission > 1 ? 1 : transmission;
	if (NdotL <= 0) {
		for (let i = 0; i < 3; i++) {
			const back = (albedo[i] / Math.PI) * -NdotL * incident[i] * tr;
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
		const spec = (d * f * g) / (4 * NdotL) * incident[i];
		out[i] = diffuse + spec + emissive[i];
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

if (typeof module !== 'undefined') module.exports = {
	SURFACE_REFERENCE_DISTANCE, SURFACE_MIN_ROUGHNESS, SURFACE_F0_DIELECTRIC, SURFACE_MIN_RADIUS,
	layerZ, backgroundZ, clampLightZ, surfaceMin, sourceWorld, receiverWorld, backgroundWorld,
	distanceFalloff, segmentT, segmentPoint, casterUV, segmentVisibility,
	srgbToLinear, linearToSrgb, hexToLinear, fresnelSchlick, ggxDistribution, smithG1, smithG,
	specularBRDF, surfaceRadiance, ambientTerm, coverageOf, premultiplyCoverage
};
