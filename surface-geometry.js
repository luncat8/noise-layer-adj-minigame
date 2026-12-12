// owns: DOM-free metric SDFs, smooth shading fields, solid edge-profile math and derived-field caches
// edit for: contour distances, bevel normals, shading-field construction and cache invalidation

const SURFACE_EDGE_PROFILES = Object.freeze({ flat: 0, chamfer: 1, rounded: 2 });
const SURFACE_BEVEL_FACE = 0.4;
const SURFACE_FEATURE_NONE = 64;
const SURFACE_FEATURE_SCAN = 8;
const SURFACE_FEATURE_AXES = [[1, 0], [0, 1], [1, 1], [1, -1]];
const surfaceGradient = { x: 0, y: 0 };
const surfaceFieldOut = { x: 0, y: 0, distance: 0, feature: SURFACE_FEATURE_NONE };
// Cached field magnitude cap in source texels; stored directly in r16float on the GPU.
const SURFACE_SDF_LIMIT = 64;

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

// The torus needs only `pad` wrapped taps on each side of a line: any wrap source farther
// away lands beyond the distance cap. `pad` = 2x3 W was wasted work (bench 2x, log 12-11).
function surfaceDistanceToClass(alpha, width, height, targetInside, maxDistance, result) {
	const pad = Math.ceil(Math.sqrt(maxDistance * maxDistance + 0.25)) + 1;
	const maxLineLength = Math.max(width, height) + pad * 2;
	const f = new Float64Array(maxLineLength);
	const d = new Float64Array(maxLineLength);
	const v = new Int32Array(maxLineLength);
	const z = new Float64Array(maxLineLength + 1);
	const horizontal = new Float32Array(width * height);
	const widthLine = width + pad * 2;
	const heightLine = height + pad * 2;
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < widthLine; x++) {
			const inside = alpha[row + (((x - pad) % width) + width) % width] !== 0;
			f[x] = inside === (targetInside !== 0) ? 0 : SURFACE_DISTANCE_INFINITY;
		}
		surfaceEdtLine(f, d, v, z, widthLine);
		for (let x = 0; x < width; x++) horizontal[row + x] = d[pad + x];
	}
	for (let x = 0; x < width; x++) {
		for (let y = 0; y < heightLine; y++) f[y] = horizontal[((((y - pad) % height) + height) % height) * width + x];
		surfaceEdtLine(f, d, v, z, heightLine);
		for (let y = 0; y < height; y++) result[y * width + x] = d[pad + y];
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
	if (u >= 1) {
		out.depth = 0; out.nx = 0; out.ny = 0; out.nz = -1;
		return true;
	}
	const face = thickness * SURFACE_BEVEL_FACE;
	let depth;
	let slope;
	if (edge === 'chamfer') {
		depth = face * (1 - u);
		slope = -face / bevelWidth;
	} else if (edge === 'rounded') {
		const t = 1 - u;
		const root = Math.sqrt(Math.max(0, 1 - t * t));
		depth = face * (1 - root);
		slope = root <= 1e-12 ? -Infinity : -(face / bevelWidth) * t / root;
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

function surfaceWrapTexel(i, size) {
	const m = i % size;
	return m < 0 ? m + size : m;
}

// Bilinear wrapped sample at continuous texel coordinates; texel centres sit at half-integers.
function surfaceSdfSample(sdf, size, fx, fy) {
	const gx = fx - 0.5, gy = fy - 0.5;
	const x0 = Math.floor(gx), y0 = Math.floor(gy);
	const tx = gx - x0, ty = gy - y0;
	let xa, xb, ya, yb;
	if ((size & (size - 1)) === 0) {
		const mask = size - 1;
		xa = x0 & mask; xb = (x0 + 1) & mask;
		ya = (y0 & mask) * size; yb = ((y0 + 1) & mask) * size;
	} else {
		xa = surfaceWrapTexel(x0, size); xb = surfaceWrapTexel(x0 + 1, size);
		ya = surfaceWrapTexel(y0, size) * size; yb = surfaceWrapTexel(y0 + 1, size) * size;
	}
	const top = sdf[ya + xa] + (sdf[ya + xb] - sdf[ya + xa]) * tx;
	const bottom = sdf[yb + xa] + (sdf[yb + xb] - sdf[yb + xa]) * tx;
	return top + (bottom - top) * ty;
}

// A six-texel stencil suppresses binary EDT stair-step normals without blurring the contour/depth.
function surfaceSdfGradient(sdf, size, fx, fy, out) {
	const gx = surfaceSdfSample(sdf, size, fx + 3, fy) - surfaceSdfSample(sdf, size, fx - 3, fy);
	const gy = surfaceSdfSample(sdf, size, fx, fy + 3) - surfaceSdfSample(sdf, size, fx, fy - 3);
	const length = Math.hypot(gx, gy);
	if (!(length > 1e-8)) return false;
	out.x = gx / length;
	out.y = gy / length;
	return true;
}

function surfaceNarrowAxis(sdf, size, x, y, radius) {
	const reach = Math.ceil(radius + 3);
	for (const [dx, dy] of SURFACE_FEATURE_AXES) {
		let a = false, b = false;
		for (let k = 1; k <= reach && !(a && b); k++) {
			if (!a && sdf[surfaceWrapTexel(y - dy * k, size) * size + surfaceWrapTexel(x - dx * k, size)] <= 0) a = true;
			if (!b && sdf[surfaceWrapTexel(y + dy * k, size) * size + surfaceWrapTexel(x + dx * k, size)] <= 0) b = true;
		}
		if (a && b) return true;
	}
	return false;
}

function surfaceFeaturePaint(field, size, x, y, radius) {
	const reach = Math.ceil(radius + 4), reach2 = (radius + 4) * (radius + 4);
	for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
		const d2 = dx * dx + dy * dy;
		if (d2 > reach2) continue;
		const xx = surfaceWrapTexel(x + dx, size), yy = surfaceWrapTexel(y + dy, size), i = (yy * size + xx) * 4 + 3;
		const delta = Math.max(0, Math.sqrt(d2) - radius);
		const value = radius + delta * delta * (SURFACE_FEATURE_NONE - radius) / 16;
		if (value < field[i]) field[i] = value;
	}
}

// RG is a smooth outward direction; B is a contour-anchored profile distance; A limits bevels on narrow features.
function surfaceNormalField(contour, sdf, size, out) {
	const target = out && out.length === size * size * 4 ? out : new Float32Array(size * size * 4);
	const horizontal = new Float32Array(size * size), columns = new Float32Array(size), radius = Math.min(4, (size - 1) >> 1);
	const width = radius * 2 + 1;
	for (let y = 0; y < size; y++) {
		const row = y * size;
		let sum = 0;
		for (let k = -radius; k <= radius; k++) sum += sdf[row + (k + size) % size];
		for (let x = 0; x < size; x++) {
			horizontal[row + x] = sum / width;
			sum += sdf[row + (x + radius + 1) % size] - sdf[row + (x - radius + size) % size];
		}
	}
	for (let x = 0; x < size; x++) {
		let sum = 0;
		for (let k = -radius; k <= radius; k++) sum += horizontal[((k + size) % size) * size + x];
		columns[x] = sum;
	}
	for (let y = 0; y < size; y++) {
		const row = y * size, down = ((y + radius + 1) % size) * size, up = ((y - radius + size) % size) * size;
		for (let x = 0; x < size; x++) {
			const o = (row + x) * 4;
			target[o + 2] = columns[x] / width;
			target[o + 3] = SURFACE_FEATURE_NONE;
			columns[x] += horizontal[down + x] - horizontal[up + x];
		}
	}
	const smooth = contour && contour.length === size * size;
	for (let y = 0; y < size; y++) {
		const row = y * size, up = ((y + size - 1) % size) * size, down = ((y + 1) % size) * size;
		for (let x = 0; x < size; x++) {
			const left = (x + size - 1) % size, right = (x + 1) % size, i = row + x, o = i * 4;
			let gx = 0, gy = 0;
			if (smooth) {
				gx = contour[row + right] - contour[row + left];
				gy = contour[down + x] - contour[up + x];
			} else {
				gx = target[(row + right) * 4 + 2] - target[(row + left) * 4 + 2];
				gy = target[(down + x) * 4 + 2] - target[(up + x) * 4 + 2];
			}
			const length = Math.hypot(gx, gy);
			target[o] = length > 1e-8 ? -gx / length : 0;
			target[o + 1] = length > 1e-8 ? -gy / length : 0;
			const d = sdf[i];
			if (!(d > 0 && d <= SURFACE_FEATURE_SCAN)) continue;
			const l = sdf[row + left], r = sdf[row + right], u = sdf[up + x], b = sdf[down + x];
			if (((d >= l && d >= r && (d > l || d > r)) || (d >= u && d >= b && (d > u || d > b))) && surfaceNarrowAxis(sdf, size, x, y, d)) surfaceFeaturePaint(target, size, x, y, d);
		}
	}
	return target;
}

function surfaceNormalSample(field, size, fx, fy, out) {
	const gx = fx - 0.5, gy = fy - 0.5, x = Math.floor(gx), y = Math.floor(gy), tx = gx - x, ty = gy - y;
	const x0 = surfaceWrapTexel(x, size), x1 = surfaceWrapTexel(x + 1, size), y0 = surfaceWrapTexel(y, size) * size, y1 = surfaceWrapTexel(y + 1, size) * size;
	const a = (y0 + x0) * 4, b = (y0 + x1) * 4, c = (y1 + x0) * 4, d = (y1 + x1) * 4;
	for (let k = 0; k < 4; k++) {
		const top = field[a + k] + (field[b + k] - field[a + k]) * tx;
		const bottom = field[c + k] + (field[d + k] - field[c + k]) * tx;
		const v = top + (bottom - top) * ty;
		if (k === 0) out.x = v; else if (k === 1) out.y = v; else if (k === 2) out.distance = v; else out.feature = v;
	}
	return out;
}

function surfaceProfileDistance(raw, smooth, feature) {
	const d = raw > 0 ? raw : 0;
	if (feature < SURFACE_FEATURE_NONE - 0.01 && d >= feature - 0.25) return feature;
	const a = Math.max(0, Math.min(1, d / 3));
	const b = Math.max(0, Math.min(1, (feature - 4) / 4));
	const weight = a * a * (3 - 2 * a) * b * b * (3 - 2 * b);
	const correction = Math.max(-2, Math.min(2, smooth - d));
	return Math.max(0, d + correction * weight);
}

function surfaceProfileBand(width, feature) {
	return feature >= SURFACE_FEATURE_NONE - 0.01 ? width : Math.min(width, Math.max(0.25, feature));
}

function surfaceLayerNormals(l) {
	if (l.normalField && l.normalField.length === TILE * TILE * 4) return l.normalField;
	const sdf = surfaceLayerSdf(l);
	l.normalField = surfaceNormalField(l.contourSdf, sdf, TILE);
	return l.normalField;
}

// Top-surface depth below the front face at band position u (0 = contour, 1 = front face).
// A flat edge keeps the front face everywhere; its side wall is vertical and only shadows.
function surfaceEdgeHeight(profile, u, thickness) {
	const face = thickness * SURFACE_BEVEL_FACE;
	if (!(u > 0) || u >= 1) return u >= 1 ? 0 : profile === 'flat' ? 0 : face;
	if (profile === 'flat') return 0;
	if (profile === 'chamfer') return face * (1 - u);
	const t = 1 - u;
	return face * (1 - Math.sqrt(Math.max(0, 1 - t * t)));
}

// Solid surface at one covered texel: depth below the front face (world z) and the normal facing the viewer.
// The SDF is positive in material, so the outward normal is -grad(sdf) for outer contours and hole walls alike.
// Flat edges, zero bevel width and the interior all keep the front face (depth 0, N = (0,0,-1)).
function surfaceSolidSurface(sdf, size, fx, fy, texelCss, minDim, mat, out, normals) {
	out.depth = 0; out.nx = 0; out.ny = 0; out.nz = -1;
	if (mat.profile === 'flat' || !(mat.edgeWidth > 0) || !(mat.thickness > 0)) return out;
	const raw = surfaceSdfSample(sdf, size, fx, fy);
	const width = mat.edgeWidth / texelCss;
	if (raw >= width + 2) return out;
	let distance = raw, feature = SURFACE_FEATURE_NONE, nx = 0, ny = 0;
	if (normals && normals.length === size * size * 4) {
		const field = surfaceNormalSample(normals, size, fx, fy, surfaceFieldOut);
		distance = surfaceProfileDistance(raw, field.distance, field.feature); feature = field.feature;
		const length = Math.hypot(field.x, field.y);
		if (length > 1e-8) { nx = field.x / length; ny = field.y / length; }
	}
	if (!(nx || ny)) {
		const g = surfaceGradient;
		if (!surfaceSdfGradient(sdf, size, fx, fy, g)) return out;
		nx = -g.x; ny = -g.y;
	}
	const band = surfaceProfileBand(width, feature);
	if (!(distance < band)) return out;
	const u = distance < 0 ? 0 : distance / band;
	surfaceGeometryProfile(mat.profile, u, mat.thickness, band * texelCss / minDim, nx, ny, out);
	return out;
}

// Alpha-0.5 Euclidean signed distance of a layer's tile, computed once and cached on the layer.
// Every writer of layer.pix clears layer.sdf. The generator's own level-set field shares the zero contour
// but not the metric (its magnitude is off by tens of texels near holes), so bevel widths never use it.
function surfaceLayerSdf(l) {
	if (l.sdf) return l.sdf;
	const n = TILE * TILE;
	const alpha = new Uint8Array(n);
	for (let i = 0; i < n; i++) alpha[i] = l.pix[i * 4 + 3];
	l.sdf = surfaceSignedDistance(alpha, TILE, TILE, new Float32Array(n), SURFACE_SDF_LIMIT);
	return l.sdf;
}

if (typeof module !== 'undefined') module.exports = {
	SURFACE_EDGE_PROFILES, SURFACE_BEVEL_FACE, SURFACE_FEATURE_NONE, SURFACE_FEATURE_SCAN, SURFACE_SDF_LIMIT,
	surfaceSignedDistance, surfaceEdtLine,
	surfaceGeometryProfile, surfaceProfileDistance, surfaceProfileBand,
	surfaceSdfSample, surfaceSdfGradient, surfaceNormalField, surfaceNormalSample, surfaceEdgeHeight,
	surfaceSolidSurface,
	surfaceLayerSdf, surfaceLayerNormals
};
