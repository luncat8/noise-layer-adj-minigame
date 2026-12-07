// owns: reduced-resolution direct-diffuse buffers and bounded one-bounce gather for Surface lighting
// edit for: bounce resolution, sample pattern, visibility/cosine weights and coverage-aware filtering
const SURFACE_BOUNCE_STEP = 4;
const SURFACE_BOUNCE_SAMPLES = 8;
const SURFACE_BOUNCE_MIN_REACH = 0.08;
const SURFACE_BOUNCE_MAX_REACH = 0.8;
const bounceP = { x: 0, y: 0, z: 0 };
const bounceS = { x: 0, y: 0, z: 0 };
const bounceSum = [0, 0, 0];
const bounceDirect = [0, 0, 0];

function createSurfaceBounce() {
	return { width: 0, height: 0, step: SURFACE_BOUNCE_STEP, buffers: [] };
}

function resizeSurfaceBounce(bounce, w, h) {
	const width = w > 0 && h > 0 ? Math.max(1, Math.ceil(w / bounce.step)) : 0;
	const height = w > 0 && h > 0 ? Math.max(1, Math.ceil(h / bounce.step)) : 0;
	if (bounce.width === width && bounce.height === height) return false;
	bounce.width = width; bounce.height = height;
	bounce.buffers = [];
	if (!width || !height) return true;
	for (let i = 0; i <= MAX_LAYERS; i++) bounce.buffers.push(new Float32Array(width * height * 4));
	return true;
}

function bounceNearest(bounce, index, x, y, out) {
	const bx = Math.floor(x), by = Math.floor(y);
	if (bx < 0 || by < 0 || bx >= bounce.width || by >= bounce.height) { out[0] = out[1] = out[2] = 0; return 0; }
	const o = (by * bounce.width + bx) * 4, buffer = bounce.buffers[index];
	out[0] = buffer[o]; out[1] = buffer[o + 1]; out[2] = buffer[o + 2];
	return buffer[o + 3];
}

// Bilinear premultiplied radiance lets transparent neighbours dilute energy instead of
// bleeding a bright silhouette across the edge.
function surfaceBounceSample(bounce, index, x, y, out) {
	if (!bounce.width || !bounce.height || !bounce.buffers[index]) { out[0] = out[1] = out[2] = 0; return; }
	const gx = Math.max(0, Math.min(bounce.width - 1, x / bounce.step - 0.5));
	const gy = Math.max(0, Math.min(bounce.height - 1, y / bounce.step - 0.5));
	const x0 = Math.floor(gx), y0 = Math.floor(gy);
	const x1 = Math.min(bounce.width - 1, x0 + 1), y1 = Math.min(bounce.height - 1, y0 + 1);
	const fx = gx - x0, fy = gy - y0;
	const buffer = bounce.buffers[index];
	let r = 0, g = 0, b = 0, a = 0;
	for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
		const weight = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
		const o = ((j ? y1 : y0) * bounce.width + (i ? x1 : x0)) * 4;
		r += buffer[o] * weight; g += buffer[o + 1] * weight; b += buffer[o + 2] * weight; a += buffer[o + 3] * weight;
	}
	const visible = a > 1e-6 ? 1 : 0;
	out[0] = r * visible; out[1] = g * visible; out[2] = b * visible;
}

function buildSurfaceBounce(frame, bounce) {
	if (!bounce.width || !bounce.height) return;
	const count = frame.planeCount + 1;
	for (let k = 0; k < count; k++) {
		const buffer = bounce.buffers[k];
		for (let cy = 0; cy < bounce.height; cy++) for (let cx = 0; cx < bounce.width; cx++) {
			const x = (cx + 0.5) * bounce.step, y = (cy + 0.5) * bounce.step;
			const cov = k < frame.planeCount ? shadeSurfaceReceiver(frame, x, y, k, bounceSum, bounceDirect) : (shadeSurfaceBackground(frame, bounceSum, bounceDirect), 1);
			const o = (cy * bounce.width + cx) * 4;
			buffer[o] = bounceDirect[0] * cov; buffer[o + 1] = bounceDirect[1] * cov; buffer[o + 2] = bounceDirect[2] * cov; buffer[o + 3] = cov;
		}
	}
}

// Eight deterministic disk points on every other plane. Both parallel-sheet cosines,
// inverse-square falloff and segment visibility weight the direct-only outgoing radiance.
function surfaceBounceGather(frame, bounce, x, y, self, out) {
	out[0] = out[1] = out[2] = 0;
	if (!bounce.width || !bounce.height) return out;
	bounceP.x = x / frame.minDim; bounceP.y = y / frame.minDim;
	bounceP.z = self < frame.planeCount ? frame.planes[self].z : frame.bgZ;
	for (let k = 0; k <= frame.planeCount; k++) {
		if (k === self) continue;
		const dz = (k < frame.planeCount ? frame.planes[k].z : frame.bgZ) - bounceP.z;
		const reach = Math.max(SURFACE_BOUNCE_MIN_REACH, Math.min(SURFACE_BOUNCE_MAX_REACH, Math.abs(dz) * 0.75));
		for (let j = 0; j < SURFACE_BOUNCE_SAMPLES; j++) {
			const offset = SURFACE_DISK_OFFSETS[j];
			bounceS.x = bounceP.x + offset[0] * reach; bounceS.y = bounceP.y + offset[1] * reach; bounceS.z = bounceP.z + dz;
			const alpha = bounceNearest(bounce, k, bounceS.x * frame.minDim / bounce.step, bounceS.y * frame.minDim / bounce.step, bounceSum);
			if (alpha <= 0) continue;
			const dx = bounceS.x - bounceP.x, dy = bounceS.y - bounceP.y;
			const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
			const cosine = Math.abs(dz) / Math.max(dist, 1e-6);
			const weight = distanceFalloff(dist, SURFACE_MIN_RADIUS) * cosine * cosine * segmentVisibility(bounceP, bounceS, frame.planes, frame.minDim, surfaceAlpha);
			out[0] += bounceSum[0] * weight; out[1] += bounceSum[1] * weight; out[2] += bounceSum[2] * weight;
		}
	}
	const inv = 1 / SURFACE_BOUNCE_SAMPLES;
	out[0] *= inv; out[1] *= inv; out[2] *= inv;
	return out;
}

function surfaceBounceLabel(L, available = true) {
	const strength = L.indirect ?? 0;
	if (strength <= 0) return 'bounce off';
	if (!available) return 'bounce unavailable';
	return 'bounce 1/' + SURFACE_BOUNCE_STEP + ' (' + SURFACE_BOUNCE_SAMPLES + ' samples)';
}

if (typeof module !== 'undefined') module.exports = {
	SURFACE_BOUNCE_STEP, SURFACE_BOUNCE_SAMPLES, SURFACE_BOUNCE_MIN_REACH, SURFACE_BOUNCE_MAX_REACH,
	createSurfaceBounce, resizeSurfaceBounce, buildSurfaceBounce, surfaceBounceGather, surfaceBounceSample, surfaceBounceLabel,
};
