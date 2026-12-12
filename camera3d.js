// owns: DOM-free orbit camera, WebGPU matrices, ray projection and bounded periodic tile visibility
// edit for: camera bounds, presets, damping and frustum/slab math

const CAMERA3D_NEAR = 0.005;
const CAMERA3D_FAR = 64;
const MAX_TILE_INSTANCES = 169;
const CAMERA3D_PRESETS = Object.freeze({
	hero: Object.freeze([0.42, 0.48, 1.85]),
	top: Object.freeze([0, 0, 1.55]),
	side: Object.freeze([1.05, 0.92, 1.65]),
	back: Object.freeze([Math.PI - 0.35, 0.38, 1.85])
});

function camera3dClamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

function defaultCamera(world) {
	const ds = typeof effectiveDepthScale === 'function' ? effectiveDepthScale(world) : (world?.lighting?.depthScale ?? 1);
	return { yaw: 0.42, pitch: 0.48, distance: 1.85, target: [0, 0, (world?.layers?.length || 0) * 0.5 * ds], fov: 45, meshQuality: 'medium', fog: 0.35 };
}

function validateCamera3d(value) {
	if (!value || typeof value !== 'object') throw new Error('Invalid camera.');
	const fields = ['yaw', 'pitch', 'distance', 'fov', 'fog'];
	const lows = [-Math.PI, -1.45, 0.25, 25, 0], highs = [Math.PI, 1.45, 18, 90, 1];
	for (let i = 0; i < fields.length; i++) {
		const n = value[fields[i]];
		if (!Number.isFinite(n) || n < lows[i] || n > highs[i]) throw new Error('Invalid camera ' + fields[i]);
	}
	if (!Array.isArray(value.target) || value.target.length !== 3) throw new Error('Invalid camera target.');
	for (let i = 0; i < 3; i++) {
		const n = value.target[i];
		if (!Number.isFinite(n) || n < (i === 2 ? -2 : -8) || n > (i === 2 ? 30 : 8)) throw new Error('Invalid camera target.');
	}
	if (!['low', 'medium', 'high'].includes(value.meshQuality)) throw new Error('Invalid camera detail.');
	return value;
}

function createCamera3d(world) {
	const camera = defaultCamera(world);
	camera.stackDs = typeof effectiveDepthScale === 'function' ? effectiveDepthScale(world) : (world?.lighting?.depthScale ?? 1);
	camera.position = new Float64Array(3);
	camera.view = new Float64Array(16);
	camera.projection = new Float64Array(16);
	camera.viewProjection = new Float64Array(16);
	camera.inverseViewProjection = new Float64Array(16);
	camera.inverseView = new Float64Array(16);
	camera.inverseProjection = new Float64Array(16);
	camera.corners = new Float64Array(24);
	camera.cornersEpoch = -1;
	camera.epoch = 0;
	camera.hit = new Float64Array(3);
	camera.ray = { origin: new Float64Array(3), direction: new Float64Array(3) };
	camera.goal = new Float64Array([camera.yaw, camera.pitch, camera.distance]);
	camera.damping = false;
	updateCamera3d(camera, 1);
	return camera;
}

function camera3dMultiply(a, b, out) {
	for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
		out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
	}
	return out;
}

function camera3dPreset(camera, name, smooth = false) {
	const preset = CAMERA3D_PRESETS[name];
	if (!preset) throw new Error('Unknown camera preset.');
	let yaw = preset[0];
	yaw = camera.yaw + Math.atan2(Math.sin(yaw - camera.yaw), Math.cos(yaw - camera.yaw));
	camera.goal[0] = yaw; camera.goal[1] = preset[1]; camera.goal[2] = preset[2];
	camera.damping = smooth;
	if (!smooth) { camera.yaw = yaw; camera.pitch = preset[1]; camera.distance = preset[2]; }
}

function updateCamera3d(camera, aspect, dt = 0) {
	if (camera.damping) {
		const k = -Math.expm1(-12 * Math.max(0, dt));
		camera.yaw += (camera.goal[0] - camera.yaw) * k;
		camera.pitch += (camera.goal[1] - camera.pitch) * k;
		camera.distance += (camera.goal[2] - camera.distance) * k;
	}
	camera.pitch = camera3dClamp(camera.pitch, -1.45, 1.45);
	camera.distance = camera3dClamp(camera.distance, 0.25, 18);
	camera.fov = camera3dClamp(camera.fov, 25, 90);
	camera.fog = camera3dClamp(camera.fog, 0, 1);
	for (let i = 0; i < 3; i++) camera.target[i] = camera3dClamp(camera.target[i], i === 2 ? -2 : -8, i === 2 ? 30 : 8);
	const sy = Math.sin(camera.yaw), cy = Math.cos(camera.yaw), sp = Math.sin(camera.pitch), cp = Math.cos(camera.pitch);
	const rx = cy, rz = sy, dx = -sp * sy, dy = cp, dz = sp * cy, fx = -sy * cp, fy = -sp, fz = cy * cp;
	const pos = camera.position, target = camera.target;
	pos[0] = target[0] - fx * camera.distance; pos[1] = target[1] - fy * camera.distance; pos[2] = target[2] - fz * camera.distance;
	const v = camera.view, iv = camera.inverseView;
	v.fill(0); iv.fill(0);
	v[0] = rx; v[4] = 0; v[8] = rz;
	v[1] = dx; v[5] = dy; v[9] = dz;
	v[2] = fx; v[6] = fy; v[10] = fz; v[15] = 1;
	v[12] = -rx * pos[0] - rz * pos[2];
	v[13] = -dx * pos[0] - dy * pos[1] - dz * pos[2];
	v[14] = -fx * pos[0] - fy * pos[1] - fz * pos[2];
	iv[0] = rx; iv[2] = rz; iv[4] = dx; iv[5] = dy; iv[6] = dz;
	iv[8] = fx; iv[9] = fy; iv[10] = fz; iv[15] = 1;
	iv[12] = pos[0]; iv[13] = pos[1]; iv[14] = pos[2];
	const p = camera.projection, ip = camera.inverseProjection;
	const f = 1 / Math.tan(camera.fov * Math.PI / 360), a = CAMERA3D_FAR / (CAMERA3D_FAR - CAMERA3D_NEAR), b = -CAMERA3D_NEAR * a;
	p.fill(0); ip.fill(0);
	p[0] = f / Math.max(1e-6, aspect); p[5] = -f; p[10] = a; p[11] = 1; p[14] = b;
	ip[0] = 1 / p[0]; ip[5] = 1 / p[5]; ip[11] = 1 / b; ip[14] = 1; ip[15] = -a / b;
	camera3dMultiply(p, v, camera.viewProjection);
	camera3dMultiply(iv, ip, camera.inverseViewProjection);
	camera.epoch = (camera.epoch ?? -1) + 1;
	return camera;
}

function camera3dUnproject(camera, x, y, z, out, offset = 0) {
	const m = camera.inverseViewProjection;
	const w = m[3] * x + m[7] * y + m[11] * z + m[15];
	for (let r = 0; r < 3; r++) out[offset + r] = (m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]) / w;
	return out;
}

// Screen coordinates are normalized CSS fractions, independent of DPR.
function camera3dProject(camera, x, y, z, out) {
	const m = camera.viewProjection;
	const w = m[3] * x + m[7] * y + m[11] * z + m[15];
	if (w <= 0) return false;
	out[0] = 0.5 + 0.5 * (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
	out[1] = 0.5 - 0.5 * (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
	return true;
}

function camera3dRay(camera, u, v, out = camera.ray) {
	camera3dUnproject(camera, u * 2 - 1, 1 - v * 2, 1, out.direction);
	let length = 0;
	for (let i = 0; i < 3; i++) {
		out.origin[i] = camera.position[i];
		out.direction[i] -= out.origin[i];
		length += out.direction[i] ** 2;
	}
	length = Math.sqrt(length);
	for (let i = 0; i < 3; i++) out.direction[i] /= length;
	return out;
}

function camera3dPlaneHit(ray, z, out) {
	if (Math.abs(ray.direction[2]) < 1e-10) return false;
	const t = (z - ray.origin[2]) / ray.direction[2];
	if (t < 0) return false;
	out[0] = ray.origin[0] + t * ray.direction[0]; out[1] = ray.origin[1] + t * ray.direction[1]; out[2] = z;
	return true;
}

// Every layer of a frame culls against the same frustum: unproject the eight corners once
// per camera change instead of once per slab.
function camera3dFrustumCorners(camera) {
	const corners = camera.corners || (camera.corners = new Float64Array(24));
	if (camera.epoch !== undefined && camera.cornersEpoch === camera.epoch) return corners;
	for (let i = 0; i < 8; i++) camera3dUnproject(camera, (i & 1) ? 1 : -1, (i & 2) ? 1 : -1, (i & 4) ? 1 : 0, corners, i * 3);
	camera.cornersEpoch = camera.epoch;
	return corners;
}

function camera3dTileRange(camera, z0, z1, period, ox, oy, fogRadius, out) {
	const points = camera3dFrustumCorners(camera);
	let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
	for (let i = 0; i < 8; i++) {
		const j = i * 3, z = points[j + 2];
		if (z >= z0 && z <= z1) {
			xmin = Math.min(xmin, points[j]); xmax = Math.max(xmax, points[j]);
			ymin = Math.min(ymin, points[j + 1]); ymax = Math.max(ymax, points[j + 1]);
		}
		for (let bit = 1; bit <= 4; bit *= 2) {
			if (i & bit) continue;
			const k = (i | bit) * 3, dz = points[k + 2] - z;
			if (Math.abs(dz) < 1e-12) continue;
			for (let side = 0; side < 2; side++) {
				const t = ((side ? z1 : z0) - z) / dz;
				if (t < 0 || t > 1) continue;
				const x = points[j] + (points[k] - points[j]) * t, y = points[j + 1] + (points[k + 1] - points[j + 1]) * t;
				xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
			}
		}
	}
	if (xmin === Infinity) {
		out.ixMin = 0; out.ixMax = -1; out.iyMin = 0; out.iyMax = -1; out.count = 0;
		return out;
	}
	const tx = camera.target[0], ty = camera.target[1];
	const cx = Math.floor((tx - ox) / period), cy = Math.floor((ty - oy) / period);
	out.ixMin = Math.max(cx - 6, Math.floor((Math.max(tx - fogRadius, xmin) - ox) / period));
	out.ixMax = Math.min(cx + 6, Math.floor((Math.min(tx + fogRadius, xmax) - ox) / period));
	out.iyMin = Math.max(cy - 6, Math.floor((Math.max(ty - fogRadius, ymin) - oy) / period));
	out.iyMax = Math.min(cy + 6, Math.floor((Math.min(ty + fogRadius, ymax) - oy) / period));
	out.count = Math.max(0, out.ixMax - out.ixMin + 1) * Math.max(0, out.iyMax - out.iyMin + 1);
	return out;
}

function captureCamera3d(camera) {
	return { yaw: Math.atan2(Math.sin(camera.yaw), Math.cos(camera.yaw)), pitch: camera.pitch, distance: camera.distance, target: Array.from(camera.target), fov: camera.fov, meshQuality: camera.meshQuality, fog: camera.fog };
}

if (typeof module !== 'undefined') module.exports = {
	CAMERA3D_NEAR, CAMERA3D_FAR, MAX_TILE_INSTANCES, CAMERA3D_PRESETS, defaultCamera, validateCamera3d,
	createCamera3d, updateCamera3d, camera3dPreset, camera3dProject, camera3dRay, camera3dPlaneHit, camera3dUnproject, camera3dFrustumCorners, camera3dTileRange, captureCamera3d
};
