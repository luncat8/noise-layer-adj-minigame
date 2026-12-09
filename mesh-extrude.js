// owns: periodic sub-pixel contour fields, stitched indexed extrusion meshes and per-layer mesh cache
// edit for: extraction quality, symmetric bevel profiles, wall creases and triangle budgets

const MESH_QUALITY_RES = Object.freeze({ low: 128, medium: 256, high: 512 });
const MAX_LAYER_TRIS = 250000;
const MESH_VERTEX_FLOATS = 8;
const MESH_CREASE_COS = Math.cos(48 * Math.PI / 180);
const meshBudgetExceeded = Symbol('mesh triangle budget');

function meshDownsampleAlpha(pix, size, n) {
	if (!Number.isInteger(size) || size < 1 || pix.length !== size * size * 4) throw new Error('Invalid mesh texture.');
	const alpha = new Float32Array(n * n), step = size / n;
	if (Number.isInteger(step)) {
		for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
			let sum = 0;
			for (let sy = 0; sy < step; sy++) {
				let i = ((y * step + sy) * size + x * step) * 4 + 3;
				for (let sx = 0; sx < step; sx++, i += 4) sum += pix[i];
			}
			alpha[y * n + x] = sum / (255 * step * step);
		}
		return alpha;
	}
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const x0 = x * step, x1 = (x + 1) * step, y0 = y * step, y1 = (y + 1) * step;
		let sum = 0;
		for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
			const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
			for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
				const wx = Math.min(x1, sx + 1) - Math.max(x0, sx);
				sum += pix[(Math.min(size - 1, sy) * size + Math.min(size - 1, sx)) * 4 + 3] * wx * wy;
			}
		}
		alpha[y * n + x] = sum / (255 * step * step);
	}
	return alpha;
}

function meshPeriodicSdf(alpha, n) {
	const edt = typeof surfaceEdtLine === 'function' ? surfaceEdtLine : require('./surface-geometry.js').surfaceEdtLine;
	const sdf = new Float32Array(n * n), seeds = new Float64Array(n * n), horizontal = new Float64Array(n * n);
	const f = new Float64Array(n * 3), d = new Float64Array(n * 3), v = new Int32Array(n * 3), z = new Float64Array(n * 3 + 1);
	seeds.fill(1e20);
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const i = y * n + x, a = alpha[i] - 0.5;
		const l = alpha[y * n + (x + n - 1) % n] - 0.5, r = alpha[y * n + (x + 1) % n] - 0.5;
		const t = alpha[((y + n - 1) % n) * n + x] - 0.5, b = alpha[((y + 1) % n) * n + x] - 0.5;
		if ((a >= 0) === (l >= 0) && (a >= 0) === (r >= 0) && (a >= 0) === (t >= 0) && (a >= 0) === (b >= 0)) continue;
		const gradient = Math.hypot((r - l) * 0.5, (b - t) * 0.5);
		const offset = Math.min(0.5, Math.abs(a) / Math.max(gradient, 1e-8));
		seeds[i] = offset * offset;
	}
	for (let y = 0; y < n; y++) {
		for (let x = 0; x < n * 3; x++) f[x] = seeds[y * n + x % n];
		edt(f, d, v, z, n * 3);
		for (let x = 0; x < n; x++) horizontal[y * n + x] = d[n + x];
	}
	for (let x = 0; x < n; x++) {
		for (let y = 0; y < n * 3; y++) f[y] = horizontal[(y % n) * n + x];
		edt(f, d, v, z, n * 3);
		for (let y = 0; y < n; y++) {
			const i = y * n + x;
			// A 0.01-grid-texel tie bias keeps contour triangles distinct after float32 upload.
			sdf[i] = (alpha[i] >= 0.5 ? 1 : -1) * Math.max(0.01, Math.min(n, Math.sqrt(d[n + y]))) / n;
		}
	}
	return sdf;
}

function meshFieldSample(field, n, x, y) {
	const ix = Math.floor(x), iy = Math.floor(y), tx = x - ix, ty = y - iy;
	const x0 = ((ix % n) + n) % n, x1 = (x0 + 1) % n, y0 = ((iy % n) + n) % n, y1 = (y0 + 1) % n;
	const a = field[y0 * n + x0], b = field[y0 * n + x1], c = field[y1 * n + x0], d = field[y1 * n + x1];
	return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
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

function meshProfileVertex(point, edge, band, back, sourceSize, originOffset) {
	let h = 0, slope = 0, sign = back ? 1 : -1;
	if (edge !== 'flat' && point.s < band) {
		const u = Math.max(0, point.s / band), t = 1 - u;
		// slope = dh/ds: negative so the stored normal points out of the material on both faces.
		if (edge === 'chamfer') { h = 0.5 * t; slope = -0.5 / band; }
		else {
			const root = Math.sqrt(Math.max(0, 1 - t * t));
			h = 0.5 * (1 - root);
			if (root < 1e-8) { sign = 0; slope = -1; }
			else slope = -0.5 * t / (band * root);
		}
	}
	const inward = point.s === 0 ? 0.5 / sourceSize : 0;
	return [point.x, point.y, back ? 1 - h : h, slope * point.gx, slope * point.gy, sign, point.x + originOffset + point.gx * inward, point.y + originOffset + point.gy * inward];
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

function meshEmitShell(state, polygon) {
	const front = [], back = [];
	for (const p of polygon) {
		front.push(meshAppendVertex(state, meshProfileVertex(p, state.edge, state.band, false, state.sourceSize, 0.5 / state.n), p.x + ',' + p.y + ',f'));
		back.push(meshAppendVertex(state, meshProfileVertex(p, state.edge, state.band, true, state.sourceSize, 0.5 / state.n), p.x + ',' + p.y + ',b'));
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
		const f = meshAppendVertex(state, meshProfileVertex(p, state.edge, state.band, false, state.sourceSize, 0.5 / state.n));
		const b = meshAppendVertex(state, meshProfileVertex(p, state.edge, state.band, true, state.sourceSize, 0.5 / state.n));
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
	const endpoints = new Map();
	for (const wall of state.walls) for (const p of [wall.a, wall.b]) {
		const key = meshWallKey(p);
		if (!endpoints.has(key)) endpoints.set(key, []);
		endpoints.get(key).push(wall);
	}
	for (const wall of state.walls) {
		const indices = [];
		for (const p of [wall.a, wall.b]) {
			let nx = 0, ny = 0;
			for (const neighbor of endpoints.get(meshWallKey(p))) {
				if (wall.nx * neighbor.nx + wall.ny * neighbor.ny < MESH_CREASE_COS) continue;
				nx += neighbor.nx; ny += neighbor.ny;
			}
			const length = Math.hypot(nx, ny); nx /= length; ny /= length;
			const u = p.x + 0.5 / state.n + p.gx * 0.5 / state.sourceSize, v = p.y + 0.5 / state.n + p.gy * 0.5 / state.sourceSize;
			indices.push(meshAppendVertex(state, [p.x, p.y, 0, nx, ny, 0, u, v]), meshAppendVertex(state, [p.x, p.y, 1, nx, ny, 0, u, v]));
		}
		meshTriangle(state, indices[0], indices[2], indices[3]); meshTriangle(state, indices[0], indices[3], indices[1]);
	}
}

function meshBuildAtResolution(layer, n, options) {
	const sourceSize = options.sourceSize ?? Math.sqrt(layer.pix.length / 4);
	const alpha = meshDownsampleAlpha(layer.pix, sourceSize, n), field = meshPeriodicSdf(alpha, n);
	const band = Math.max(0, layer.material.edgeWidth || 0) / ((options.span ?? 512) * layer.scale);
	const edge = band > 0 ? layer.material.edge || 'flat' : 'flat';
	const state = { field, n, edge, band, sourceSize, maxTris: options.maxTris ?? MAX_LAYER_TRIS, vertices: [], indices: [], vertexMap: new Map(), walls: [] };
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
	if (cached && cached.key.pix === layer.pix && cached.key.edge === mat.edge && cached.key.edgeWidth === mat.edgeWidth && cached.key.scale === layer.scale && cached.key.meshRes === MESH_QUALITY_RES[quality]) return cached;
	const mesh = buildExtrudedMesh(layer, quality);
	mesh.key = { pix: layer.pix, edge: mat.edge, edgeWidth: mat.edgeWidth, scale: layer.scale, meshRes: MESH_QUALITY_RES[quality] };
	layer.mesh3d = mesh;
	return mesh;
}

if (typeof module !== 'undefined') module.exports = {
	MESH_QUALITY_RES, MAX_LAYER_TRIS, MESH_VERTEX_FLOATS, meshDownsampleAlpha, meshPeriodicSdf,
	meshFieldSample, meshCellPolygons, buildExtrudedMesh, layerMesh3d
};
