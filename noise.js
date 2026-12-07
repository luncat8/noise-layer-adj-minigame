// owns: seamless tile synthesis — spectral noise, hole fields, raw pixel output
// edit for: noise math, tile generation

const TILE = 1024;
const FIELD = TILE / 2;
const SPAN = 512;
const NOISE_SDF_LIMIT = 64;
const SQUARE_CELLS = [2, 8, 16, 32, 64, 128, 256];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

const hex = (h) => {
	const n = parseInt(h.slice(1), 16) || 0;
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const rng = (seed) => {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

let fftTab = null;

function fftTables(n) {
	if (fftTab && fftTab.n === n) return fftTab;
	const bits = Math.log2(n);
	const rev = new Uint32Array(n);
	for (let i = 0; i < n; i++) {
		let r = 0;
		for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
		rev[i] = r;
	}
	const c = new Float32Array(n / 2);
	const s = new Float32Array(n / 2);
	for (let i = 0; i < n / 2; i++) {
		c[i] = Math.cos((2 * Math.PI * i) / n);
		s[i] = Math.sin((2 * Math.PI * i) / n);
	}
	return (fftTab = { n, rev, c, s });
}

function fft(re, im, n) {
	const { rev, c, s } = fftTables(n);
	for (let i = 0; i < n; i++) {
		const j = rev[i];
		if (j > i) {
			let t = re[i];
			re[i] = re[j];
			re[j] = t;
			t = im[i];
			im[i] = im[j];
			im[j] = t;
		}
	}
	for (let size = 2; size <= n; size <<= 1) {
		const half = size >> 1;
		const stride = n / size;
		for (let i = 0; i < n; i += size) {
			for (let j = 0, k = 0; j < half; j++, k += stride) {
				const p = i + j;
				const q = p + half;
				const tr = re[q] * c[k] - im[q] * s[k];
				const ti = re[q] * s[k] + im[q] * c[k];
				re[q] = re[p] - tr;
				im[q] = im[p] - ti;
				re[p] += tr;
				im[p] += ti;
			}
		}
	}
}

function fft2(re, im, n) {
	for (let y = 0; y < n; y++) fft(re.subarray(y * n, y * n + n), im.subarray(y * n, y * n + n), n);
	const cr = new Float32Array(n);
	const ci = new Float32Array(n);
	for (let x = 0; x < n; x++) {
		for (let y = 0; y < n; y++) {
			cr[y] = re[y * n + x];
			ci[y] = im[y * n + x];
		}
		fft(cr, ci, n);
		for (let y = 0; y < n; y++) {
			re[y * n + x] = cr[y];
			im[y * n + x] = ci[y];
		}
	}
}

function unit(f) {
	let m = 0;
	for (let i = 0; i < f.length; i++) m += f[i];
	m /= f.length;
	let v = 0;
	for (let i = 0; i < f.length; i++) {
		f[i] -= m;
		v += f[i] * f[i];
	}
	const k = 1 / (Math.sqrt(v / f.length) || 1);
	for (let i = 0; i < f.length; i++) f[i] *= k;
}

// 2x periodic Catmull-Rom upsample: hole contours get twice the edge resolution.
function up2(src, n) {
	const N = n * 2;
	const m = n - 1;
	const A = -0.0703125;
	const B = 0.8671875;
	const C = 0.2265625;
	const D = -0.0234375;
	const wide = new Float32Array(N * n);
	for (let y = 0; y < n; y++) {
		const r = y * n;
		const o = y * N;
		for (let i = 0; i < n; i++) {
			const a = src[r + ((i - 2) & m)];
			const b = src[r + ((i - 1) & m)];
			const c = src[r + i];
			const d = src[r + ((i + 1) & m)];
			wide[o + 2 * i] = a * D + b * C + c * B + d * A;
			wide[o + 2 * i + 1] = b * A + c * B + d * C + src[r + ((i + 2) & m)] * D;
		}
	}
	const out = new Float32Array(N * N);
	for (let j = 0; j < n; j++) {
		const a = ((j - 2) & m) * N;
		const b = ((j - 1) & m) * N;
		const c = j * N;
		const d = ((j + 1) & m) * N;
		const e = ((j + 2) & m) * N;
		const o0 = 2 * j * N;
		const o1 = o0 + N;
		for (let x = 0; x < N; x++) {
			out[o0 + x] = wide[a + x] * D + wide[b + x] * C + wide[c + x] * B + wide[d + x] * A;
			out[o1 + x] = wide[b + x] * A + wide[c + x] * B + wide[d + x] * C + wide[e + x] * D;
		}
	}
	return out;
}

// Power-law ("coloured") noise: amplitude ~ f^(-beta/2), optionally low-passed at `cut`.
function spectral(n, beta, cut, rand) {
	const re = new Float32Array(n * n);
	const im = new Float32Array(n * n);
	const h = n / 2;
	const k = 1 / (2 * cut * cut);
	for (let y = 0; y < n; y++) {
		const fy = y < h ? y : y - n;
		for (let x = 0; x < n; x++) {
			const fx = x < h ? x : x - n;
			const f2 = fx * fx + fy * fy;
			if (!f2) continue;
			const amp = Math.pow(f2, -beta / 4) * Math.exp(-f2 * k);
			if (amp < 1e-6) continue;
			const r = Math.sqrt(-2 * Math.log(1 - rand())) * amp;
			const a = 6.283185307 * rand();
			re[y * n + x] = r * Math.cos(a);
			im[y * n + x] = r * Math.sin(a);
		}
	}
	fft2(re, im, n);
	unit(re);
	unit(im);
	return [re, im];
}

function worley(n, g, rand) {
	const px = new Float32Array(g * g);
	const py = new Float32Array(g * g);
	const cell = n / g;
	for (let i = 0; i < g * g; i++) {
		px[i] = ((i % g) + 0.5 + (rand() - 0.5) * 0.9) * cell;
		py[i] = (((i / g) | 0) + 0.5 + (rand() - 0.5) * 0.9) * cell;
	}
	const f1 = new Float32Array(n * n);
	const f21 = new Float32Array(n * n);
	for (let y = 0; y < n; y++) {
		const cy = (y / cell) | 0;
		for (let x = 0; x < n; x++) {
			const cx = (x / cell) | 0;
			let a = 1e12;
			let b = 1e12;
			for (let j = -2; j <= 2; j++) {
				const gy = cy + j;
				const wy = ((gy % g) + g) % g;
				for (let i = -2; i <= 2; i++) {
					const gx = cx + i;
					const wx = ((gx % g) + g) % g;
					const q = wy * g + wx;
					const dx = px[q] + (gx - wx) * cell - x;
					const dy = py[q] + (gy - wy) * cell - y;
					const d = dx * dx + dy * dy;
					if (d < a) {
						b = a;
						a = d;
					} else if (d < b) b = d;
				}
			}
			f1[y * n + x] = Math.sqrt(a);
			f21[y * n + x] = Math.sqrt(b) - Math.sqrt(a);
		}
	}
	return [f1, f21];
}

const cdf = (v) => 1 / (1 + Math.exp(-1.702 * v));

function shape(v, dist, contrast) {
	let o;
	if (dist === "gauss") o = 0.5 + v * 0.2;
	else if (dist === "uniform") o = cdf(v);
	else if (dist === "bimodal") o = cdf(v * 6);
	else if (dist === "ridged") {
		o = 1 - Math.min(1, Math.abs(v) / 1.5);
		o *= o;
	} else {
		const q = cdf(v) * 5;
		const f = Math.floor(q);
		const s = clamp01((q - f - 0.5) / 0.12 + 0.5);
		o = (f + s * s * (3 - 2 * s)) / 5;
	}
	return clamp01(0.5 + (o - 0.5) * contrast);
}

function quantile(f, q) {
	let lo = Infinity;
	let hi = -Infinity;
	for (let i = 0; i < f.length; i++) {
		const v = f[i];
		if (v < lo) lo = v;
		if (v > hi) hi = v;
	}
	const bins = 4096;
	const hist = new Uint32Array(bins);
	const k = (bins - 1e-3) / (hi - lo || 1);
	for (let i = 0; i < f.length; i++) hist[((f[i] - lo) * k) | 0]++;
	const target = q * f.length;
	let acc = 0;
	for (let b = 0; b < bins; b++) {
		if (acc + hist[b] >= target) return lo + (b + (target - acc) / (hist[b] || 1)) / k;
		acc += hist[b];
	}
	return hi;
}

const fieldCache = new Map();

function memo(key, make) {
	let v = fieldCache.get(key);
	if (v) {
		fieldCache.delete(key);
		fieldCache.set(key, v);
		return v;
	}
	v = make();
	fieldCache.set(key, v);
	if (fieldCache.size > 10) fieldCache.delete(fieldCache.keys().next().value);
	return v;
}

function squareGrid(g) {
	const cell = SQUARE_CELLS[Math.min(6, Math.max(0, Math.round(g.hsize * 6)))];
	const gcount = TILE / cell;
	const vals = memo(`sq|${g.seed}|${cell}`, () => {
		const rand = rng(g.seed * 7919 + 13);
		const f = new Float32Array(gcount * gcount);
		for (let i = 0; i < f.length; i++) f[i] = rand();
		return f;
	});
	return { vals, cell, gcount, gm: gcount - 1 };
}

function boxSdf(pxc, pyc, x0, x1, y0, y1, rad) {
	const qx = Math.abs(pxc - (x0 + x1) * 0.5) - ((x1 - x0) * 0.5 - rad);
	const qy = Math.abs(pyc - (y0 + y1) * 0.5) - ((y1 - y0) * 0.5 - rad);
	return rad - (qx > 0 && qy > 0 ? Math.hypot(qx, qy) : (qx > qy ? qx : qy));
}

// Orthogonal bar union suppresses seams between adjacent windows without bleeding into diagonal solids.
function squareDist(sq, amount, x, y) {
	const { vals, cell, gcount, gm } = sq;
	const gx = (x / cell) | 0;
	const gy = (y / cell) | 0;
	const pxc = x + 0.5;
	const pyc = y + 0.5;
	const dx0 = pxc - gx * cell < cell * 0.5 ? -1 : 0;
	const dy0 = pyc - gy * cell < cell * 0.5 ? -1 : 0;
	const rad = Math.min(6, cell * 0.2);
	let best = -1e6;
	for (let dy = dy0; dy <= dy0 + 1; dy++) {
		const ny = (gy + dy) & gm;
		const yc0 = (gy + dy) * cell;
		const yc1 = yc0 + cell;
		for (let dx = dx0; dx <= dx0 + 1; dx++) {
			const nx = (gx + dx) & gm;
			if (vals[ny * gcount + nx] >= amount) continue;
			const xc0 = (gx + dx) * cell;
			const xc1 = xc0 + cell;
			const extL = vals[ny * gcount + ((nx - 1) & gm)] < amount ? cell : 0;
			const extR = vals[ny * gcount + ((nx + 1) & gm)] < amount ? cell : 0;
			const extT = vals[((ny - 1) & gm) * gcount + nx] < amount ? cell : 0;
			const extB = vals[((ny + 1) & gm) * gcount + nx] < amount ? cell : 0;
			const sdH = boxSdf(pxc, pyc, xc0 - extL, xc1 + extR, yc0, yc1, rad);
			const sdV = boxSdf(pxc, pyc, xc0, xc1, yc0 - extT, yc1 + extB, rad);
			const sd = sdH > sdV ? sdH : sdV;
			if (sd > best) best = sd;
		}
	}
	return best;
}

function holeField(g) {
	if (g.holes === "none" || g.holes === "squares" || g.holes === "tone" || g.amount <= 0.001) return null;
	const cellular = g.holes === "cells" || g.holes === "dots";
	const key = `h|${g.seed}|${g.holes}|${g.hsize}|${cellular ? "" : g.hslope}`;
	return memo(key, () => {
		const rand = rng(g.seed * 7919 + 13);
		if (cellular) {
			const [f1, f21] = worley(FIELD, Math.round(14 - 11 * g.hsize), rand);
			if (g.holes === "cells") return [up2(f21, FIELD)];
			for (let i = 0; i < f1.length; i++) f1[i] = -f1[i];
			return [up2(f1, FIELD)];
		}
		const [f] = spectral(FIELD, g.hslope, Math.pow(2, 6 - 5 * g.hsize), rand);
		if (g.holes === "veins") for (let i = 0; i < f.length; i++) f[i] = Math.abs(f[i]);
		if (g.holes === "bands") for (let i = 0; i < f.length; i++) f[i] = Math.cos(f[i] * 5);
		return [up2(f, FIELD)];
	})[0];
}

// Darkest shaped values open first, leaving the bright crests (ergo prototype look).
// Contrast is skipped: its clamp makes flat plateaus with no edge gradient.
function toneField(g, C) {
	return memo(`t|${g.seed}|${g.slope}|${g.smooth}|${g.mode}|${g.dist}`, () => {
		const f = new Float32Array(C[0].length);
		for (let i = 0; i < f.length; i++) {
			f[i] = g.mode === "rgb"
				? -(0.2126 * shape(C[0][i], g.dist, 1) + 0.7152 * shape(C[1][i], g.dist, 1) + 0.0722 * shape(C[2][i], g.dist, 1))
				: -shape(C[0][i], g.dist, 1);
		}
		return f;
	});
}

// Optional SDF output uses the same contour distance that shapes alpha.
function generateInternal(g, sdfOut) {
	const n = TILE;
	const px = TILE / SPAN;
	const need = g.mode === "rgb" ? 3 : 1;
	const cut = g.smooth > 0.001 ? (FIELD / 2) * Math.pow(2, -7 * g.smooth) : 1e9;
	const C = memo(`c|${g.seed}|${g.slope}|${g.smooth}|${need}`, () => {
		const rand = rng(g.seed);
		const raw = [];
		while (raw.length < need) raw.push(...spectral(FIELD, g.slope, cut, rand));
		return raw.slice(0, need).map((f) => {
			const u = up2(f, FIELD);
			unit(u);
			return u;
		});
	});
	const sq = g.holes === "squares" && g.amount > 0.001 ? squareGrid(g) : null;
	const H = sq ? null : g.holes === "tone" && g.amount > 0.001 ? toneField(g, C) : holeField(g);
	const d = new Uint8ClampedArray(n * n * 4);
	if (sdfOut) sdfOut.fill(NOISE_SDF_LIMIT);
	const A = hex(g.a);
	const B = hex(g.b);
	// Optional rgb tint: each channel scaled by one palette colour (ergo prototype look).
	const tint = g.tint ? hex(g.tint) : null;
	const m = n - 1;
	const t = H ? quantile(H, 1 - g.amount) : 0;
	const w = (sq ? 0.5 : 0.75) + g.edge * px;

	for (let y = 0, i = 0; y < n; y++) {
		for (let x = 0; x < n; x++, i++) {
			let alpha = 1;
			let shade = 1;
			if (sq) {
				// 1px screen holes write alpha=0 directly to stay crisp rather than half-grey.
				if (sq.cell === 2) {
					if (sdfOut) sdfOut[i] = Math.max(-NOISE_SDF_LIMIT, Math.min(NOISE_SDF_LIMIT, -squareDist(sq, g.amount, x, y)));
					if (sq.vals[((y >> 1) << 9) + (x >> 1)] < g.amount) continue;
				} else {
					const dist = squareDist(sq, g.amount, x, y);
					if (sdfOut) sdfOut[i] = Math.max(-NOISE_SDF_LIMIT, Math.min(NOISE_SDF_LIMIT, -dist));
					if (dist > -14 * px - 2 * w) {
						const c = clamp01(dist / (2 * w) + 0.5);
						alpha = 1 - c * c * (3 - 2 * c);
						if (alpha <= 0) continue;
						if (g.rim) {
							const e = clamp01(1 + dist / (14 * px));
							shade = 1 - g.rim * 0.6 * e * e;
						}
					}
				}
			} else if (H) {
				const gx = H[y * n + ((x + 1) & m)] - H[y * n + ((x - 1) & m)];
				const gy = H[((y + 1) & m) * n + x] - H[((y - 1) & m) * n + x];
				const dist = (H[i] - t) / Math.max(1e-6, 0.5 * Math.sqrt(gx * gx + gy * gy));
				if (sdfOut) sdfOut[i] = Math.max(-NOISE_SDF_LIMIT, Math.min(NOISE_SDF_LIMIT, -dist));
				const c = clamp01(dist / (2 * w) + 0.5);
				alpha = 1 - c * c * (3 - 2 * c);
				if (alpha <= 0) continue;
				if (g.rim) {
					const e = clamp01(1 + dist / (14 * px));
					shade = 1 - g.rim * 0.6 * e * e;
				}
			}
			const o = i * 4;
			const v = shape(C[0][i], g.dist, g.contrast);
			if (g.mode === "duo") {
				d[o] = (A[0] + (B[0] - A[0]) * v) * shade;
				d[o + 1] = (A[1] + (B[1] - A[1]) * v) * shade;
				d[o + 2] = (A[2] + (B[2] - A[2]) * v) * shade;
			} else if (g.mode === "rgb") {
				// Tint: each channel scaled by one palette colour (ergo prototype look).
				const gg = shape(C[1][i], g.dist, g.contrast);
				const bb = shape(C[2][i], g.dist, g.contrast);
				if (tint) {
					d[o] = (0.22 + v * 1.03) * tint[0] * shade;
					d[o + 1] = (0.22 + gg * 1.03) * tint[1] * shade;
					d[o + 2] = (0.22 + bb * 1.03) * tint[2] * shade;
				} else {
					d[o] = v * 255 * shade;
					d[o + 1] = gg * 255 * shade;
					d[o + 2] = bb * 255 * shade;
				}
			} else {
				d[o] = d[o + 1] = d[o + 2] = v * 255 * shade;
			}
			d[o + 3] = alpha * 255;
		}
	}
	return d;
}

// Returns the same RGBA bytes as generate plus a signed tile-pixel distance field.
function generateWithSDF(g) {
	const sdf = new Float32Array(TILE * TILE);
	return { pix: generateInternal(g, sdf), sdf };
}

function generate(g) { return generateInternal(g, null); }

if (typeof module !== "undefined")
	module.exports = { TILE, SPAN, SQUARE_CELLS, rng, clamp01, generate, generateWithSDF };
