// owns: periodic sub-pixel contour fields, stitched indexed extrusion meshes and per-layer mesh cache
// edit for: extraction quality, symmetric bevel profiles, wall normals and triangle budgets

const MESH_QUALITY_RES = Object.freeze({ low: 128, medium: 256, high: 512 });
const MAX_LAYER_TRIS = 250000;
const MESH_VERTEX_FLOATS = 8;
const MESH_SHELL_HALF = 0.5;
const MESH_TOPOLOGY_WIDTH = 24;
const meshBudgetExceeded = Symbol('mesh triangle budget');

function meshGeometryApi() {
	return typeof surfaceSignedDistance === 'function'
		? { surfaceSignedDistance, surfaceSdfSample, surfaceNormalField, surfaceNormalSample, surfaceGeometryProfile, surfaceProfileDistance, surfaceProfileBand, SURFACE_SDF_LIMIT, SURFACE_FEATURE_NONE, SURFACE_BEVEL_FACE }
		: require('./surface-geometry.js');
}

// The layer's alpha-0.5 signed distance at full texture resolution, shared with the Surface bevel/shadow path so
// contour, texture and shadows all sit on one zero level set. Reusing the cached field is what keeps 3D sides and
// their shadows from disagreeing about where the material ends.
function meshLayerSdf(layer, sourceSize) {
	const length = sourceSize * sourceSize;
	if (layer.sdf && layer.sdf.length === length) return layer.sdf;
	const { surfaceSignedDistance, SURFACE_SDF_LIMIT } = meshGeometryApi();
	const alpha = new Uint8Array(length);
	for (let i = 0; i < length; i++) alpha[i] = layer.pix[i * 4 + 3];
	const sdf = surfaceSignedDistance(alpha, sourceSize, sourceSize, new Float32Array(length), SURFACE_SDF_LIMIT);
	// The renderer uploads layer.sdf into a TILE-sized texture array, so only cache a field of that shape there.
	if (typeof TILE !== 'number' || sourceSize === TILE) layer.sdf = sdf;
	return sdf;
}

// Sample that distance on the mesh lattice in tile units. Vertices live at cell centres (world position and uv both
// gain originOffset), so the lattice must be sampled there too or the contour drifts half a cell off the texture.
function meshField(sourceSize, n, sdf) {
	const field = new Float32Array(n * n), step = sourceSize / n;
	if (Number.isInteger(step)) {
		const offset = Math.floor((step - 1) / 2), even = step % 2 === 0;
		for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
			const sx = x * step + offset, sy = y * step + offset, nx = (sx + 1) % sourceSize, ny = (sy + 1) % sourceSize;
			const a = sdf[sy * sourceSize + sx];
			field[y * n + x] = (even ? (a + sdf[sy * sourceSize + nx] + sdf[ny * sourceSize + sx] + sdf[ny * sourceSize + nx]) * 0.25 : a) / sourceSize;
		}
		return field;
	}
	const { surfaceSdfSample } = meshGeometryApi();
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		field[y * n + x] = surfaceSdfSample(sdf, sourceSize, (x + 0.5) * step, (y + 0.5) * step) / sourceSize;
	}
	return field;
}

function meshFieldSample(field, n, x, y) {
	const ix = Math.floor(x), iy = Math.floor(y), tx = x - ix, ty = y - iy;
	const x0 = ((ix % n) + n) % n, x1 = (x0 + 1) % n, y0 = ((iy % n) + n) % n, y1 = (y0 + 1) % n;
	const a = field[y0 * n + x0], b = field[y0 * n + x1], c = field[y1 * n + x0], d = field[y1 * n + x1];
	return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

function meshNormalSample(normals, size, u, v, out) {
	const fx = u * size - 0.5, fy = v * size - 0.5;
	const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
	const x0 = ((ix % size) + size) % size, x1 = (x0 + 1) % size, y0 = ((iy % size) + size) % size, y1 = (y0 + 1) % size;
	const stride = normals.length === size * size * 4 ? 4 : 3;
	const a = (y0 * size + x0) * stride, b = (y0 * size + x1) * stride, c = (y1 * size + x0) * stride, d = (y1 * size + x1) * stride;
	out.x = (normals[a] + (normals[b] - normals[a]) * tx) * (1 - ty) + (normals[c] + (normals[d] - normals[c]) * tx) * ty;
	out.y = (normals[a + 1] + (normals[b + 1] - normals[a + 1]) * tx) * (1 - ty) + (normals[c + 1] + (normals[d + 1] - normals[c + 1]) * tx) * ty;
	out.distance = (normals[a + 2] + (normals[b + 2] - normals[a + 2]) * tx) * (1 - ty) + (normals[c + 2] + (normals[d + 2] - normals[c + 2]) * tx) * ty;
	out.feature = stride === 4 ? (normals[a + 3] + (normals[b + 3] - normals[a + 3]) * tx) * (1 - ty) + (normals[c + 3] + (normals[d + 3] - normals[c + 3]) * tx) * ty : 64;
	const length = Math.hypot(out.x, out.y);
	if (!(length > 1e-8)) { out.x = 0; out.y = 0; return false; }
	out.x /= length; out.y /= length;
	return true;
}

// Separate smoothed copy of the signed field: it feeds normals only, so thin struts and the zero contour
// keep the exact raw EDT metric used for topology, bevel heights and the interior partition.
function meshSmoothField(field, n, radius, passes) {
	const horizontal = new Float32Array(n * n);
	const vertical = new Float32Array(n * n);
	const width = radius * 2 + 1;
	let source = field;
	for (let pass = 0; pass < passes; pass++) {
		for (let y = 0; y < n; y++) {
			const row = y * n;
			let sum = 0;
			for (let d = -radius; d <= radius; d++) sum += source[row + (d + n) % n];
			for (let x = 0; x < n; x++) {
				horizontal[row + x] = sum / width;
				sum += source[row + (x + radius + 1) % n] - source[row + (x - radius + n) % n];
			}
		}
		for (let x = 0; x < n; x++) {
			let sum = 0;
			for (let d = -radius; d <= radius; d++) sum += horizontal[((d + n) % n) * n + x];
			for (let y = 0; y < n; y++) {
				vertical[y * n + x] = sum / width;
				sum += horizontal[((y + radius + 1) % n) * n + x] - horizontal[((y - radius + n) % n) * n + x];
			}
		}
		source = vertical;
	}
	return source;
}

// Normalized field gradient from bilinear samples a few texels apart. The wide stencil is what removes the
// binary-EDT stair-step normals that read as comb stripes on near-edge-on bevels.
function meshFieldGradient(field, n, x, y, radius, out) {
	const gx = meshFieldSample(field, n, x + radius, y) - meshFieldSample(field, n, x - radius, y);
	const gy = meshFieldSample(field, n, x, y + radius) - meshFieldSample(field, n, x, y - radius);
	const length = Math.hypot(gx, gy);
	if (!(length > 1e-9)) { out.x = 0; out.y = 0; return false; }
	out.x = gx / length; out.y = gy / length;
	return true;
}

function meshPoint(field, n, x, y, s) {
	let gx, gy;
	if (Number.isInteger(x) && Number.isInteger(y)) {
		const ix = x === n ? 0 : x, iy = y === n ? 0 : y;
		gx = field[iy * n + (ix + 1) % n] - field[iy * n + (ix + n - 1) % n];
		gy = field[((iy + 1) % n) * n + ix] - field[((iy + n - 1) % n) * n + ix];
	} else {
		gx = meshFieldSample(field, n, x + 1, y) - meshFieldSample(field, n, x - 1, y);
		gy = meshFieldSample(field, n, x, y + 1) - meshFieldSample(field, n, x, y - 1);
	}
	const length = Math.hypot(gx, gy);
	return { x: x / n, y: y / n, s, gx: length > 1e-12 ? gx / length : 0, gy: length > 1e-12 ? gy / length : 0 };
}

// Canonical increasing-axis interpolation makes shared cell/tile intersections identical.
function meshCrossing(field, n, a, b) {
	if (a.x > b.x || (a.x === b.x && a.y > b.y)) { const swap = a; a = b; b = swap; }
	const t = a.s / (a.s - b.s);
	return meshPoint(field, n, (a.x + (b.x - a.x) * t) * n, (a.y + (b.y - a.y) * t) * n, 0);
}

function meshCellPolygons(field, n, x, y) {
	const a = field[(y % n) * n + x % n], b = field[(y % n) * n + (x + 1) % n];
	const c = field[((y + 1) % n) * n + (x + 1) % n], d = field[((y + 1) % n) * n + x % n];
	const mask = (a > 0 ? 1 : 0) | (b > 0 ? 2 : 0) | (c > 0 ? 4 : 0) | (d > 0 ? 8 : 0);
	if (mask === 0) return [];
	const p = [meshPoint(field, n, x, y, a), meshPoint(field, n, x + 1, y, b), meshPoint(field, n, x + 1, y + 1, c), meshPoint(field, n, x, y + 1, d)];
	if (mask === 15) return [p];
	const e = new Array(4);
	for (let i = 0; i < 4; i++) if ((p[i].s > 0) !== (p[(i + 1) % 4].s > 0)) e[i] = meshCrossing(field, n, p[i], p[(i + 1) % 4]);
	if (mask === 5 || mask === 10) {
		const q = p[0].s * p[2].s - p[1].s * p[3].s;
		const connected = mask === 5 ? q > 0 : q < 0;
		if (!connected) {
			const result = [];
			for (let i = 0; i < 4; i++) if (p[i].s > 0) result.push([p[i], e[i], e[(i + 3) % 4]]);
			return result;
		}
	}
	const polygon = [];
	for (let i = 0; i < 4; i++) { if (p[i].s > 0) polygon.push(p[i]); if (e[i]) polygon.push(e[i]); }
	return [polygon];
}

function meshInteriorBlocks(field, n, band) {
	const interior = new Uint8Array(n * n), safe = new Uint8Array(n * n), used = new Uint8Array(n * n), blocks = [];
	const corners = new Uint8Array((n + 1) * (n + 1));
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const a = field[y * n + x], b = field[y * n + (x + 1) % n], c = field[((y + 1) % n) * n + x], d = field[((y + 1) % n) * n + (x + 1) % n];
		const min = Math.min(a, b, c, d);
		interior[y * n + x] = min > band ? 1 : 0;
		safe[y * n + x] = min > 1 / n ? 1 : 0;
	}
	if (interior.every(Boolean)) return { blocks: [[0, 0, n]], corners, used: interior };
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const index = y * n + x;
		if (used[index]) continue;
		if (!interior[index]) {
			const right = (x + 1) % n, bottom = (y + 1) % n;
			if (field[index] <= 0 && field[y * n + right] <= 0 && field[bottom * n + x] <= 0 && field[bottom * n + right] <= 0) continue;
		}
		let size = 1;
		if (safe[index]) for (let next = 2; next <= 32 && x % next === 0 && y % next === 0 && x + next <= n && y + next <= n; next *= 2) {
			let valid = true;
			for (let dy = 0; dy < next && valid; dy++) for (let dx = 0; dx < next; dx++) {
				const k = (y + dy) * n + x + dx;
				if (used[k] || (next === 2 ? !safe[k] : !interior[k])) { valid = false; break; }
			}
			if (!valid) break;
			size = next;
			if (next === 2 && !interior[index]) break;
		}
		for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) used[(y + dy) * n + x + dx] = 1;
		blocks.push([x, y, size]);
		for (const dy of [0, size]) for (const dx of [0, size]) corners[(y + dy) * (n + 1) + x + dx] = 1;
	}
	// Neighboring instances must subdivide their shared seams at the same vertices.
	for (let i = 0; i <= n; i++) {
		corners[i] |= corners[n * (n + 1) + i]; corners[n * (n + 1) + i] = corners[i];
		corners[i * (n + 1)] |= corners[i * (n + 1) + n]; corners[i * (n + 1) + n] = corners[i * (n + 1)];
	}
	return { blocks, corners, used };
}

function meshBlockPolygon(field, n, x, y, size, corners) {
	const polygon = [];
	for (let side = 0; side < 4; side++) for (let i = 0; i < size; i++) {
		const px = side === 0 ? x + i : side === 1 ? x + size : side === 2 ? x + size - i : x;
		const py = side === 0 ? y : side === 1 ? y + i : side === 2 ? y + size : y + size - i;
		if (i && !corners[py * (n + 1) + px]) continue;
		polygon.push(meshPoint(field, n, px, py, field[(py % n) * n + px % n]));
	}
	return polygon;
}

function meshOutwardNormal(state, point, out) {
	if (state.normals && meshNormalSample(state.normals, state.sourceSize, point.x + 0.5 / state.n, point.y + 0.5 / state.n, out)) return true;
	if (point.s > state.band) return false;
	if (!state.smooth) state.smooth = meshSmoothField(state.field, state.n, state.smoothRadius, 2);
	if (!meshFieldGradient(state.smooth, state.n, point.x * state.n, point.y * state.n, state.gradientRadius, state.gradient)) return false;
	out.x = -state.gradient.x; out.y = -state.gradient.y;
	return true;
}

// Continuous inward direction for contour UVs; the normal field and fallback share one source.
function meshContourDirection(state, point, out) {
	if (meshOutwardNormal(state, point, state.normal)) { out.x = -state.normal.x; out.y = -state.normal.y; return out; }
	out.x = point.gx; out.y = point.gy;
	return out;
}

function meshAlphaAt(state, x, y) {
	const size = state.sourceSize, pix = state.texels;
	const fx = x * size - 0.5, fy = y * size - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy);
	const tx = fx - x0, ty = fy - y0;
	const tap = (i, j) => pix[((((j % size) + size) % size) * size + (((i % size) + size) % size)) * 4 + 3] / 255;
	return (tap(x0, y0) * (1 - tx) + tap(x0 + 1, y0) * tx) * (1 - ty) + (tap(x0, y0 + 1) * (1 - tx) + tap(x0 + 1, y0 + 1) * tx) * ty;
}

// Texture coordinate for a vertex on the contour. A bilinear sample right on the alpha-0.5 edge is half covered,
// so dividing out the alpha throws the colour around and the sides read as translucent stripes. Walk the sample
// inward along the smoothed normal with a few Newton steps on the alpha gradient, capped at one mesh cell: the
// offset stays a continuous function of position, so neighbouring vertices keep a continuous texture. (Snapping
// to the nearest opaque texel instead jumped a whole texel per vertex and banded the walls and cap rim.)
function meshContourUv(state, point) {
	const size = state.sourceSize, cap = Math.min(1.5, size / state.n) / size;
	const direction = meshContourDirection(state, point, state.gradient);
	const length = Math.hypot(direction.x, direction.y);
	let x = point.x + 0.5 / state.n, y = point.y + 0.5 / state.n;
	if (length <= 1e-9) return [x, y];
	const inward = { x: direction.x / length, y: direction.y / length };
	const target = 0.98;
	let t = 0;
	for (let step = 0; step < 3 && t < cap; step++) {
		if (meshAlphaAt(state, x + inward.x * t, y + inward.y * t) >= target) break;
		const h = 0.75 / size, px = x + inward.x * t, py = y + inward.y * t;
		const gx = meshAlphaAt(state, px + h, py) - meshAlphaAt(state, px - h, py);
		const gy = meshAlphaAt(state, px, py + h) - meshAlphaAt(state, px, py - h);
		const slope = (gx * inward.x + gy * inward.y) / (2 * h);
		// A mask that does not fill in behind the contour (a 1-2 texel feature) still gets a nudge, so the sample
		// is never exactly on the half-covered edge.
		t = Math.min(cap, t + (slope > 1e-4 ? (target - meshAlphaAt(state, px, py)) / slope : cap));
		if (!(t > 0)) t = cap;
	}
	return [x + inward.x * t, y + inward.y * t];
}

function meshVertexData(state, point, kind, fallbackNx, fallbackNy) {
	const data = { x: point.x, y: point.y, s: point.s, nx: 0, ny: 0, distance: point.s * state.sourceSize, feature: 64, kind, u: 0, v: 0 };
	if (meshOutwardNormal(state, point, state.normal)) {
		data.nx = state.normal.x; data.ny = state.normal.y;
		if (state.normals) { data.distance = state.normal.distance; data.feature = state.normal.feature; }
	} else { data.nx = fallbackNx || 0; data.ny = fallbackNy || 0; }
	const key = point.x + ',' + point.y;
	const uv = state.uvMap.get(key);
	if (uv) { data.u = uv[0]; data.v = uv[1]; }
	else {
		const value = point.s <= 1.5 / state.n ? meshContourUv(state, point) : [point.x + 0.5 / state.n, point.y + 0.5 / state.n];
		state.uvMap.set(key, value); data.u = value[0]; data.v = value[1];
	}
	return data;
}

function meshAppendVertex(state, point, kind, fallbackNx = 0, fallbackNy = 0) {
	const key = point.x + ',' + point.y + ',' + kind;
	let index = state.vertexMap.get(key);
	if (index !== undefined) return index;
	index = state.records.length;
	state.records.push(meshVertexData(state, point, kind, fallbackNx, fallbackNy)); state.vertexMap.set(key, index);
	return index;
}

function meshRefit(mesh, material, scale) {
	const edge = material.edge || 'flat', width = Math.max(0, material.edgeWidth || 0);
	const active = edge !== 'flat' && width > 0;
	const bandTexels = width * mesh.sourceSize / (mesh.span * scale);
	const profile = mesh.profile, vertices = mesh.vertices, records = mesh.records;
	const geometry = mesh.geometry;
	for (let i = 0; i < records.length; i++) {
		const p = records[i], o = i * MESH_VERTEX_FLOATS;
		let depth = 0, nx = 0, ny = 0, nz = p.kind === 'b' ? 1 : -1;
		if (p.kind === 'wf' || p.kind === 'wb') {
			depth = active ? geometry.SURFACE_BEVEL_FACE : 0;
			nx = p.nx; ny = p.ny; nz = 0;
		} else if (active && bandTexels > 0) {
			const raw = p.s === 0 ? 0 : Math.max(0, p.s * mesh.sourceSize);
			const band = geometry.surfaceProfileBand(bandTexels, p.feature);
			const distance = p.s === 0 ? 0 : geometry.surfaceProfileDistance(raw, p.distance, p.feature);
			if (distance < band && (p.nx || p.ny) && geometry.surfaceGeometryProfile(edge, distance / band, 1, band / mesh.sourceSize, p.nx, p.ny, profile)) {
				depth = profile.depth; nx = profile.nx; ny = profile.ny; nz = profile.nz;
			}
		}
		const back = p.kind === 'b' || p.kind === 'wb';
		vertices[o] = p.x; vertices[o + 1] = p.y; vertices[o + 2] = back ? 1 - depth : depth;
		vertices[o + 3] = nx; vertices[o + 4] = ny; vertices[o + 5] = back ? -nz : nz;
		vertices[o + 6] = p.u; vertices[o + 7] = p.v;
	}
	mesh.edge = edge; mesh.edgeWidth = width;
	return mesh;
}

function meshTriangle(state, a, b, c) {
	if (state.indices.length / 3 >= state.maxTris) throw meshBudgetExceeded;
	state.indices.push(a, b, c);
}

// The exact full-resolution field can put a crossing on a lattice node, which repeats a polygon vertex; a
// repeated vertex makes the fan emit zero-area triangles.
function meshDedupePolygon(polygon) {
	const unique = [];
	for (const point of polygon) {
		const last = unique[unique.length - 1];
		if (last && Math.abs(last.x - point.x) < 1e-12 && Math.abs(last.y - point.y) < 1e-12) continue;
		unique.push(point);
	}
	while (unique.length > 1) {
		const first = unique[0], last = unique[unique.length - 1];
		if (Math.abs(first.x - last.x) > 1e-12 || Math.abs(first.y - last.y) > 1e-12) break;
		unique.pop();
	}
	return unique;
}

function meshEmitShell(state, polygon) {
	polygon = meshDedupePolygon(polygon);
	if (polygon.length < 3) return;
	const front = [], back = [];
	for (const p of polygon) {
		front.push(meshAppendVertex(state, p, 'f'));
		back.push(meshAppendVertex(state, p, 'b'));
	}
	if (polygon.length <= 4 || polygon.some(p => p.s === 0)) {
		for (let i = 1; i < polygon.length - 1; i++) {
			meshTriangle(state, front[0], front[i + 1], front[i]); meshTriangle(state, back[0], back[i], back[i + 1]);
		}
	} else {
		let x = 0, y = 0;
		for (const p of polygon) { x += p.x; y += p.y; }
		x /= polygon.length; y /= polygon.length;
		const p = meshPoint(state.field, state.n, x * state.n, y * state.n, meshFieldSample(state.field, state.n, x * state.n, y * state.n));
		const f = meshAppendVertex(state, p, 'f');
		const b = meshAppendVertex(state, p, 'b');
		for (let i = 0; i < polygon.length; i++) {
			const j = (i + 1) % polygon.length;
			meshTriangle(state, f, front[j], front[i]); meshTriangle(state, b, back[i], back[j]);
		}
	}
	for (let i = 0; i < polygon.length; i++) {
		const a = polygon[i], b = polygon[(i + 1) % polygon.length];
		if (a.s !== 0 || b.s !== 0) continue;
		const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
		state.walls.push({ a, b, nx: dy / length, ny: -dx / length });
	}
}

function meshWallKey(p) {
	return Math.round((p.x % 1) * 1e10) + ',' + Math.round((p.y % 1) * 1e10);
}

function meshEmitWalls(state) {
	for (const wall of state.walls) {
		const indices = [];
		for (const p of [wall.a, wall.b]) {
			indices.push(meshAppendVertex(state, p, 'wf', wall.nx, wall.ny), meshAppendVertex(state, p, 'wb', wall.nx, wall.ny));
		}
		meshTriangle(state, indices[0], indices[2], indices[3]); meshTriangle(state, indices[0], indices[3], indices[1]);
	}
}

function meshLayerNormals(layer, sourceSize, sdf) {
	if (layer.normalField && layer.normalField.length === sourceSize * sourceSize * 4) return layer.normalField;
	const geometry = meshGeometryApi();
	const field = geometry.surfaceNormalField(layer.contourSdf, sdf, sourceSize);
	if (typeof TILE !== 'number' || sourceSize === TILE) layer.normalField = field;
	return field;
}

function meshTopologyWidth(material) {
	return Math.max(MESH_TOPOLOGY_WIDTH, material.edgeWidth || 0);
}

function meshBuildAtResolution(layer, n, options) {
	const sourceSize = options.sourceSize ?? Math.sqrt(layer.pix.length / 4), span = options.span ?? 512;
	const sdf = meshLayerSdf(layer, sourceSize), field = meshField(sourceSize, n, sdf);
	const normals = meshLayerNormals(layer, sourceSize, sdf);
	const band = meshTopologyWidth(layer.material) / (span * layer.scale);
	const bandTexels = Math.max(4, band * n);
	const smoothRadius = Math.min(2, Math.max(1, Math.round(bandTexels * 0.2)));
	const gradientRadius = Math.min(4, Math.max(2, Math.round(bandTexels * 0.35)));
	const geometry = meshGeometryApi();
	const state = {
		field, smooth: null, smoothRadius, band, n, sourceSize, texels: layer.pix,
		normals, normal: { x: 0, y: 0, distance: 0, feature: 64 }, gradientRadius, gradient: { x: 0, y: 0 },
		maxTris: options.maxTris ?? MAX_LAYER_TRIS, records: [], indices: [], vertexMap: new Map(), walls: [], uvMap: new Map(),
	};
	const partition = meshInteriorBlocks(field, n, band);
	for (const [x, y, size] of partition.blocks) {
		const polygons = size > 1 ? [meshBlockPolygon(field, n, x, y, size, partition.corners)] : meshCellPolygons(field, n, x, y);
		for (const polygon of polygons) meshEmitShell(state, polygon);
	}
	meshEmitWalls(state);
	const mesh = { vertices: new Float32Array(state.records.length * MESH_VERTEX_FLOATS), indices: new Uint32Array(state.indices), triCount: state.indices.length / 3, vtxCount: state.records.length, meshRes: n, originOffset: 0.5 / n, downgraded: false, sheet: false, records: state.records, geometry, profile: { depth: 0, nx: 0, ny: 0, nz: -1 }, sourceSize, span, version: 0 };
	return meshRefit(mesh, layer.material, layer.scale);
}

function buildExtrudedMesh(layer, quality = 'medium', options = {}) {
	let n = options.resolution ?? MESH_QUALITY_RES[quality];
	if (!Number.isInteger(n) || n < 2 || (n & (n - 1))) throw new Error('Invalid mesh resolution.');
	const requested = n;
	while (true) {
		try {
			const mesh = meshBuildAtResolution(layer, n, options);
			mesh.downgraded = n !== requested;
			return mesh;
		} catch (error) {
			if (error !== meshBudgetExceeded) throw error;
			if (n <= 128) break;
			n /= 2;
		}
	}
	return { vertices: new Float32Array([0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, -1, 1, 0, 1, 1, 0, 0, 0, -1, 1, 1, 0, 1, 0, 0, 0, -1, 0, 1]), indices: new Uint32Array([0, 2, 1, 0, 3, 2]), triCount: 2, vtxCount: 4, meshRes: n, originOffset: 0, downgraded: true, sheet: true };
}

function layerMesh3d(layer, quality = 'medium') {
	const cached = layer.mesh3d, mat = layer.material, res = MESH_QUALITY_RES[quality];
	if (cached?.key && cached.key.pix === layer.pix && cached.key.normals === (layer.normalField || null) && cached.key.scale === layer.scale && cached.key.meshRes === res && cached.key.topologyWidth === meshTopologyWidth(mat)) {
		if (cached.key.edge !== mat.edge || cached.key.edgeWidth !== mat.edgeWidth) {
			if (!cached.sheet) { meshRefit(cached, mat, layer.scale); cached.version++; }
			cached.key.edge = mat.edge; cached.key.edgeWidth = mat.edgeWidth;
		}
		return cached;
	}
	const mesh = buildExtrudedMesh(layer, quality);
	mesh.key = { pix: layer.pix, normals: layer.normalField || null, edge: mat.edge, edgeWidth: mat.edgeWidth, scale: layer.scale, meshRes: res, topologyWidth: meshTopologyWidth(mat) };
	layer.mesh3d = mesh;
	return mesh;
}

if (typeof module !== 'undefined') module.exports = {
	MESH_QUALITY_RES, MAX_LAYER_TRIS, MESH_VERTEX_FLOATS, MESH_SHELL_HALF, MESH_TOPOLOGY_WIDTH, meshLayerSdf, meshLayerNormals, meshRefit, meshField,
	meshFieldSample, meshCellPolygons, buildExtrudedMesh, layerMesh3d
};
