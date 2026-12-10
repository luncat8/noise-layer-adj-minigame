// owns: periodic sub-pixel contour fields, stitched indexed extrusion meshes and per-layer mesh cache
// edit for: extraction quality, symmetric bevel profiles, wall normals and triangle budgets

const MESH_QUALITY_RES = Object.freeze({ low: 128, medium: 256, high: 512 });
const MAX_LAYER_TRIS = 250000;
const MESH_VERTEX_FLOATS = 8;
const MESH_SHELL_HALF = 0.5;
const meshBudgetExceeded = Symbol('mesh triangle budget');

function meshGeometryApi() {
	return typeof surfaceSignedDistance === 'function'
		? { surfaceSignedDistance, surfaceSdfSample, SURFACE_SDF_LIMIT }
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
	const { surfaceSdfSample } = meshGeometryApi();
	const field = new Float32Array(n * n), step = sourceSize / n;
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
	const a = (y0 * size + x0) * 3, b = (y0 * size + x1) * 3, c = (y1 * size + x0) * 3, d = (y1 * size + x1) * 3;
	out.x = (normals[a] + (normals[b] - normals[a]) * tx) * (1 - ty) + (normals[c] + (normals[d] - normals[c]) * tx) * ty;
	out.y = (normals[a + 1] + (normals[b + 1] - normals[a + 1]) * tx) * (1 - ty) + (normals[c + 1] + (normals[d + 1] - normals[c + 1]) * tx) * ty;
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
			for (let x = 0; x < n; x++) {
				let sum = 0;
				for (let d = -radius; d <= radius; d++) sum += source[row + (x + d + n) % n];
				horizontal[row + x] = sum / width;
			}
		}
		for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
			let sum = 0;
			for (let d = -radius; d <= radius; d++) sum += horizontal[((y + d + n) % n) * n + x];
			vertical[y * n + x] = sum / width;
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
	const interior = new Uint8Array(n * n), used = new Uint8Array(n * n), blocks = [];
	const corners = new Uint8Array((n + 1) * (n + 1));
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const a = field[y * n + x], b = field[y * n + (x + 1) % n], c = field[((y + 1) % n) * n + x], d = field[((y + 1) % n) * n + (x + 1) % n];
		interior[y * n + x] = Math.min(a, b, c, d) > band ? 1 : 0;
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
		if (interior[index]) for (let next = 2; next <= 32 && x % next === 0 && y % next === 0 && x + next <= n && y + next <= n; next *= 2) {
			let valid = true;
			for (let dy = 0; dy < next && valid; dy++) for (let dx = 0; dx < next; dx++) if (!interior[(y + dy) * n + x + dx] || used[(y + dy) * n + x + dx]) { valid = false; break; }
			if (!valid) break;
			size = next;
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
	if (!meshFieldGradient(state.smooth, state.n, point.x * state.n, point.y * state.n, state.gradientRadius, state.gradient)) return false;
	out.x = -state.gradient.x; out.y = -state.gradient.y;
	return true;
}

// Continuous inward direction for contour UVs; the normal field and fallback share one source.
function meshContourDirection(state, point) {
	if (meshOutwardNormal(state, point, state.normal)) {
		state.gradient.x = -state.normal.x; state.gradient.y = -state.normal.y;
		return state.gradient;
	}
	if (point.gx || point.gy) return { x: point.gx, y: point.gy };
	return { x: 0, y: 0 };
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
	const direction = meshContourDirection(state, point);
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

// One shell vertex: unit-slab height from the shared Surface bevel profile, normal from the smoothed field
// gradient, so 3D sides shade like the Surface renderer instead of following EDT stair steps.
function meshProfileVertex(state, point, back) {
	let depth = 0, nx = 0, ny = 0, nz = -1;
	const band = state.band;
	if (state.edge !== 'flat' && band > 0) {
		const s = point.s < 0 ? 0 : point.s;
		if (s < band && meshOutwardNormal(state, point, state.normal)) {
			state.geometry.surfaceGeometryProfile(state.edge, s / band, MESH_SHELL_HALF, band, state.normal.x, state.normal.y, state.profile);
			depth = state.profile.depth; nx = state.profile.nx; ny = state.profile.ny; nz = state.profile.nz;
		}
	}
	const uv = point.s <= 1.5 / state.n ? meshContourUv(state, point) : [point.x + 0.5 / state.n, point.y + 0.5 / state.n];
	return [point.x, point.y, back ? 1 - depth : depth, nx, ny, back ? -nz : nz, uv[0], uv[1]];
}

function meshAppendVertex(state, values, key = values.join(',')) {
	// Deduplicate full attributes, not positions: creases and the two cap normals remain split.
	let index = state.vertexMap.get(key);
	if (index !== undefined) return index;
	index = state.vertices.length / MESH_VERTEX_FLOATS;
	state.vertices.push(...values); state.vertexMap.set(key, index);
	return index;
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
		front.push(meshAppendVertex(state, meshProfileVertex(state, p, false), p.x + ',' + p.y + ',f'));
		back.push(meshAppendVertex(state, meshProfileVertex(state, p, true), p.x + ',' + p.y + ',b'));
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
		const f = meshAppendVertex(state, meshProfileVertex(state, p, false));
		const b = meshAppendVertex(state, meshProfileVertex(state, p, true));
		for (let i = 0; i < polygon.length; i++) {
			const j = (i + 1) % polygon.length;
			meshTriangle(state, f, front[j], front[i]); meshTriangle(state, b, back[i], back[j]);
		}
	}
	if (state.edge !== 'flat') return;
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
	const gradient = state.gradient;
	for (const wall of state.walls) {
		const indices = [];
		for (const p of [wall.a, wall.b]) {
			const hasNormal = meshOutwardNormal(state, p, gradient);
			const nx = hasNormal ? gradient.x : wall.nx, ny = hasNormal ? gradient.y : wall.ny;
			const uv = meshContourUv(state, p);
			indices.push(meshAppendVertex(state, [p.x, p.y, 0, nx, ny, 0, uv[0], uv[1]]), meshAppendVertex(state, [p.x, p.y, 1, nx, ny, 0, uv[0], uv[1]]));
		}
		meshTriangle(state, indices[0], indices[2], indices[3]); meshTriangle(state, indices[0], indices[3], indices[1]);
	}
}

function meshBuildAtResolution(layer, n, options) {
	const sourceSize = options.sourceSize ?? Math.sqrt(layer.pix.length / 4);
	const field = meshField(sourceSize, n, meshLayerSdf(layer, sourceSize));
	const band = Math.max(0, layer.material.edgeWidth || 0) / ((options.span ?? 512) * layer.scale);
	const edge = band > 0 ? layer.material.edge || 'flat' : 'flat';
	// Normal stencils scale with the bevel band (never below a couple of texels) so narrow bevels keep their
	// shape while wide ones lose the EDT stair steps that were visible as comb stripes on the sides.
	const bandTexels = Math.max(4, band * n);
	const smoothRadius = Math.min(2, Math.max(1, Math.round(bandTexels * 0.2)));
	const gradientRadius = Math.min(4, Math.max(2, Math.round(bandTexels * 0.35)));
	const geometry = typeof surfaceGeometryProfile === 'function' ? { surfaceGeometryProfile } : require('./surface-geometry.js');
	const state = {
		field, smooth: meshSmoothField(field, n, smoothRadius, 2), n, edge, band, bandTexels, sourceSize, texels: layer.pix,
		normals: layer.normalField || null, normal: { x: 0, y: 0 },
		geometry, gradientRadius, gradient: { x: 0, y: 0 }, profile: { depth: 0, nx: 0, ny: 0, nz: -1 },
		maxTris: options.maxTris ?? MAX_LAYER_TRIS, vertices: [], indices: [], vertexMap: new Map(), walls: [],
	};
	const partition = meshInteriorBlocks(field, n, edge === 'flat' ? 0 : band);
	for (const [x, y, size] of partition.blocks) {
		const polygons = size > 1 ? [meshBlockPolygon(field, n, x, y, size, partition.corners)] : meshCellPolygons(field, n, x, y);
		for (const polygon of polygons) meshEmitShell(state, polygon);
	}
	meshEmitWalls(state);
	return { vertices: new Float32Array(state.vertices), indices: new Uint32Array(state.indices), triCount: state.indices.length / 3, vtxCount: state.vertices.length / MESH_VERTEX_FLOATS, meshRes: n, originOffset: 0.5 / n, downgraded: false, sheet: false };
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
	const cached = layer.mesh3d, mat = layer.material;
	if (cached && cached.key.pix === layer.pix && cached.key.normals === (layer.normalField || null) && cached.key.edge === mat.edge && cached.key.edgeWidth === mat.edgeWidth && cached.key.scale === layer.scale && cached.key.meshRes === MESH_QUALITY_RES[quality]) return cached;
	const mesh = buildExtrudedMesh(layer, quality);
	mesh.key = { pix: layer.pix, normals: layer.normalField || null, edge: mat.edge, edgeWidth: mat.edgeWidth, scale: layer.scale, meshRes: MESH_QUALITY_RES[quality] };
	layer.mesh3d = mesh;
	return mesh;
}

if (typeof module !== 'undefined') module.exports = {
	MESH_QUALITY_RES, MAX_LAYER_TRIS, MESH_VERTEX_FLOATS, meshLayerSdf, meshField,
	meshFieldSample, meshCellPolygons, buildExtrudedMesh, layerMesh3d
};
