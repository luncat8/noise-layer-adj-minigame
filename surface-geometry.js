// owns: DOM-free signed-distance transforms and solid edge-profile math
// edit for: contour distances, bevel depth profiles, and geometry normals

const SURFACE_EDGE_PROFILES = Object.freeze({ flat: 0, chamfer: 1, rounded: 2 });

const SURFACE_DISTANCE_INFINITY = 1e20;

function surfaceEdtLine(f, d, v, z, length) {
	let k = -1;
	for (let q = 0; q < length; q++) {
		if (f[q] >= SURFACE_DISTANCE_INFINITY) continue;
		let s = -Infinity;
		while (k >= 0) {
			const p = v[k];
			s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * (q - p));
			if (s > z[k]) break;
			k--;
		}
		k++;
		v[k] = q;
		z[k] = k === 0 ? -Infinity : s;
		z[k + 1] = Infinity;
	}
	if (k < 0) {
		d.fill(SURFACE_DISTANCE_INFINITY, 0, length);
		return;
	}
	let envelope = 0;
	for (let q = 0; q < length; q++) {
		while (envelope < k && z[envelope + 1] < q) envelope++;
		const p = v[envelope];
		const dx = q - p;
		d[q] = dx * dx + f[p];
	}
}

function surfaceDistanceToClass(alpha, width, height, targetInside, maxDistance, result) {
	const maxDim = Math.max(width, height);
	const maxLineLength = maxDim * 3;
	const f = new Float64Array(maxLineLength);
	const d = new Float64Array(maxLineLength);
	const v = new Int32Array(maxLineLength);
	const z = new Float64Array(maxLineLength + 1);
	const horizontal = new Float32Array(width * height);
	const widthLine = width * 3;
	const heightLine = height * 3;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < widthLine; x++) {
			const sx = x % width;
			const inside = alpha[y * width + sx] !== 0;
			f[x] = inside === (targetInside !== 0) ? 0 : SURFACE_DISTANCE_INFINITY;
		}
		surfaceEdtLine(f, d, v, z, widthLine);
		const offset = y * width;
		for (let x = 0; x < width; x++) horizontal[offset + x] = d[width + x];
	}
	for (let x = 0; x < width; x++) {
		for (let y = 0; y < heightLine; y++) f[y] = horizontal[(y % height) * width + x];
		surfaceEdtLine(f, d, v, z, heightLine);
		for (let y = 0; y < height; y++) result[y * width + x] = d[height + y];
	}
	const cap2 = maxDistance * maxDistance;
	for (let i = 0; i < result.length; i++) {
		const distance2 = Math.min(result[i], cap2 + 0.25);
		result[i] = Math.max(0, Math.sqrt(distance2) - 0.5);
	}
}

// Toroidal signed distance in pixel units; alpha is a one-channel array in 0..1 or 0..255.
function surfaceSignedDistance(alpha, width, height, out, maxDistance = 64) {
	if (!alpha || width < 1 || height < 1 || (width | 0) !== width || (height | 0) !== height || alpha.length !== width * height) {
		throw new Error('Invalid alpha field dimensions.');
	}
	const distance = out && out.length === alpha.length ? out : new Float32Array(alpha.length);
	const cap = Number.isFinite(maxDistance) && maxDistance > 0 ? maxDistance : 64;
	const inside = new Uint8Array(alpha.length);
	let maxAlpha = 0;
	for (let i = 0; i < alpha.length; i++) if (alpha[i] > maxAlpha) maxAlpha = alpha[i];
	const byteAlpha = alpha instanceof Uint8Array || alpha instanceof Uint8ClampedArray || maxAlpha > 1;
	const threshold = byteAlpha ? 127.5 : 0.5;
	let insideCount = 0;
	for (let i = 0; i < alpha.length; i++) {
		inside[i] = alpha[i] >= threshold ? 1 : 0;
		insideCount += inside[i];
	}
	if (insideCount === 0 || insideCount === alpha.length) {
		distance.fill(insideCount ? cap : -cap);
		return distance;
	}
	const work = new Float32Array(alpha.length);
	surfaceDistanceToClass(inside, width, height, 0, cap, work);
	for (let i = 0; i < distance.length; i++) distance[i] = inside[i] ? work[i] : 0;
	surfaceDistanceToClass(inside, width, height, 1, cap, work);
	for (let i = 0; i < distance.length; i++) {
		if (inside[i]) distance[i] = Math.max(0.01, distance[i]);
		else distance[i] = -Math.max(0.01, work[i]);
	}
	return distance;
}

// u runs from the contour (0) toward the front face (1); output normals face the viewer.
function surfaceGeometryProfile(edge, u, thickness, bevelWidth, nx, ny, out) {
	if (!(thickness > 0) || !(bevelWidth > 0) || u < 0 || u > 1) return false;
	const normalLength = Math.hypot(nx, ny);
	if (!(normalLength > 1e-8)) return false;
	const ox = nx / normalLength;
	const oy = ny / normalLength;
	if (edge === 'flat') {
		out.depth = thickness * 0.5;
		out.nx = ox;
		out.ny = oy;
		out.nz = 0;
		return true;
	}
	let depth;
	let slope;
	if (edge === 'chamfer') {
		depth = thickness * (1 - u);
		slope = -thickness / bevelWidth;
	} else if (edge === 'rounded') {
		const t = 1 - u;
		const root = Math.sqrt(Math.max(0, 1 - t * t));
		depth = thickness * (1 - root);
		slope = u === 0 ? -Infinity : -(thickness / bevelWidth) * t / root;
	} else {
		return false;
	}
	if (slope === -Infinity) {
		out.depth = depth;
		out.nx = ox;
		out.ny = oy;
		out.nz = 0;
		return true;
	}
	const gx = -slope * ox;
	const gy = -slope * oy;
	const inv = 1 / Math.hypot(gx, gy, 1);
	out.depth = depth;
	out.nx = gx * inv;
	out.ny = gy * inv;
	out.nz = -inv;
	return true;
}

if (typeof module !== 'undefined') module.exports = {
	SURFACE_EDGE_PROFILES,
	surfaceSignedDistance,
	surfaceGeometryProfile
};
