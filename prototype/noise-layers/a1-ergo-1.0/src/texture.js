// owns: noise fields, seamless tiles, crossfade, match/signal math
// edit for: texture generation, signal model

const TILE_SIZE = 256;

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

const smoothstep = (a, b, v) => {
	const t = clamp((v - a) / Math.max(0.00001, b - a));
	return t * t * (3 - 2 * t);
};

function mulberry32(seed) {
	return function () {
		let t = (seed += 0x6d2b79f5);
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function hexToRgb(hex) {
	const n = parseInt(hex.slice(1), 16);
	return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function hash2(x, y, seed) {
	let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function periodicValue(u, v, cells, seed) {
	const x = u * cells;
	const y = v * cells;
	const x0 = Math.floor(x);
	const y0 = Math.floor(y);
	let tx = x - x0;
	let ty = y - y0;
	tx = tx * tx * (3 - 2 * tx);
	ty = ty * ty * (3 - 2 * ty);
	const wrap = (n) => ((n % cells) + cells) % cells;
	const a = hash2(wrap(x0), wrap(y0), seed);
	const b = hash2(wrap(x0 + 1), wrap(y0), seed);
	const c = hash2(wrap(x0), wrap(y0 + 1), seed);
	const d = hash2(wrap(x0 + 1), wrap(y0 + 1), seed);
	return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

function fbm(u, v, s, seed) {
	let sum = 0;
	let norm = 0;
	const octaves = Math.max(1, Math.round(s.detail));
	for (let i = 0; i < octaves; i++) {
		const frequency = Math.min(96, s.scale * Math.pow(2, i));
		let n = periodicValue(u, v, Math.max(1, Math.round(frequency)), seed + i * 1013);
		let amplitude;
		if (s.kind === "brown") amplitude = 1 / Math.pow(i + 1, 1.65);
		else if (s.kind === "pink") amplitude = 1 / Math.pow(i + 1, 0.72);
		else amplitude = 1 / Math.pow(i + 1, 0.5);
		if (s.kind === "ridged") {
			n = 1 - Math.abs(n * 2 - 1);
			n *= n;
		}
		sum += n * amplitude;
		norm += amplitude;
		if (frequency >= 96) break;
	}
	return sum / Math.max(0.0001, norm);
}

function whiteField(size, seed) {
	const random = mulberry32(seed);
	const field = new Float32Array(size * size);
	for (let i = 0; i < field.length; i++) field[i] = random();
	return field;
}

// A periodic crossfade removes the hard edge without blurring the whole tile.
function seamlessField(source, size) {
	const horizontal = new Float32Array(source.length);
	const output = new Float32Array(source.length);
	const half = size / 2;
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const wave = Math.sin((Math.PI * x) / size);
			const mix = 0.5 * wave * wave;
			const i = y * size + x;
			horizontal[i] = source[i] * (1 - mix) + source[y * size + ((x + half) % size)] * mix;
		}
	}
	for (let y = 0; y < size; y++) {
		const wave = Math.sin((Math.PI * y) / size);
		const mix = 0.5 * wave * wave;
		for (let x = 0; x < size; x++) {
			const i = y * size + x;
			output[i] = horizontal[i] * (1 - mix) + horizontal[((y + half) % size) * size + x] * mix;
		}
	}
	return output;
}

function makeField(s, seed) {
	const size = TILE_SIZE;
	let field = new Float32Array(size * size);
	if (s.kind === "white" || s.kind === "blue" || s.kind === "violet") {
		const white = whiteField(size, seed);
		if (s.kind === "white") field = seamlessField(white, size);
		else {
			const high = new Float32Array(field.length);
			for (let y = 0; y < size; y++) {
				for (let x = 0; x < size; x++) {
					const i = y * size + x;
					let low = 0;
					for (let oy = -1; oy <= 1; oy++) {
						for (let ox = -1; ox <= 1; ox++) {
							low += white[((y + oy + size) % size) * size + ((x + ox + size) % size)];
						}
					}
					low /= 9;
					high[i] = s.kind === "blue"
						? clamp(0.5 + (white[i] - low) * 2.7)
						: clamp(0.5 + (white[i] - (white[y * size + ((x + 1) % size)] + white[((y + 1) % size) * size + x]) * 0.5) * 2.2);
				}
			}
			field = seamlessField(high, size);
		}
	} else {
		let i = 0;
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++, i++) {
				field[i] = fbm(x / size, y / size, s, seed);
			}
		}
	}
	for (let i = 0; i < field.length; i++) {
		field[i] = clamp((field[i] - 0.5) * s.contrast + 0.5);
	}
	return field;
}

function generateTexture(settings, color, seed, target) {
	const canvas = target ?? document.createElement("canvas");
	canvas.width = TILE_SIZE;
	canvas.height = TILE_SIZE;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	const red = makeField(settings, seed);
	const green = settings.colorMode === "rgb" ? makeField(settings, seed + 7919) : red;
	const blue = settings.colorMode === "rgb" ? makeField(settings, seed + 15401) : red;
	const image = ctx.createImageData(TILE_SIZE, TILE_SIZE);
	const base = hexToRgb(color);
	const soft = Math.max(0.003, settings.softness);

	for (let i = 0; i < red.length; i++) {
		const luminance = red[i] * 0.2126 + green[i] * 0.7152 + blue[i] * 0.0722;
		const alpha = smoothstep(settings.holes - soft, settings.holes + soft, luminance);
		const p = i * 4;
		if (settings.colorMode === "rgb") {
			image.data[p] = clamp((base.r / 255) * (0.22 + red[i] * 1.03)) * 255;
			image.data[p + 1] = clamp((base.g / 255) * (0.22 + green[i] * 1.03)) * 255;
			image.data[p + 2] = clamp((base.b / 255) * (0.22 + blue[i] * 1.03)) * 255;
		} else {
			const light = 0.25 + red[i] * 0.95;
			image.data[p] = clamp((base.r / 255) * light) * 255;
			image.data[p + 1] = clamp((base.g / 255) * light) * 255;
			image.data[p + 2] = clamp((base.b / 255) * light) * 255;
		}
		image.data[p + 3] = alpha * 255;
	}
	ctx.putImageData(image, 0, 0);
	return canvas;
}

function copyCanvas(source) {
	const canvas = document.createElement("canvas");
	canvas.width = source.width;
	canvas.height = source.height;
	canvas.getContext("2d").drawImage(source, 0, 0);
	return canvas;
}

function crossfadeTiles(a, b, fade) {
	if (fade <= 0.001) return a;
	if (fade >= 0.999) return b;
	const canvas = document.createElement("canvas");
	canvas.width = TILE_SIZE;
	canvas.height = TILE_SIZE;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	const ac = a.getContext("2d", { willReadFrequently: true });
	const bc = b.getContext("2d", { willReadFrequently: true });
	const ai = ac.getImageData(0, 0, TILE_SIZE, TILE_SIZE);
	const bi = bc.getImageData(0, 0, TILE_SIZE, TILE_SIZE);
	const out = ctx.createImageData(TILE_SIZE, TILE_SIZE);
	const inv = 1 - fade;
	for (let i = 0; i < out.data.length; i++) out.data[i] = ai.data[i] * inv + bi.data[i] * fade;
	ctx.putImageData(out, 0, 0);
	return canvas;
}

function layerMatch(angle, speed, targetAngle, targetSpeed) {
	const difference = Math.abs(((angle - targetAngle + 540) % 360) - 180);
	const direction = Math.exp(-Math.pow(difference / 17, 2));
	const velocity = Math.exp(-Math.pow((speed - targetSpeed) / 0.115, 2));
	return direction * velocity;
}

// Writes { value, matches[] } into `out` so the frame loop allocates nothing.
function sceneSignal(scene, time, out) {
	const carrierPhase = scene.targetPhase + time * scene.targetSpeed * 1.7;
	let sum = 0;
	for (let i = 0; i < scene.layers.length; i++) {
		const layer = scene.layers[i];
		const vectorMatch = layerMatch(layer.angle, layer.speed, scene.targetAngle, scene.targetSpeed);
		const layerPhase = layer.phase + time * layer.speed * 1.7;
		// A slow temporal beat remains until both velocity and phase are coherent.
		const temporalPhase = 0.86 + 0.14 * Math.cos(layerPhase - carrierPhase);
		const m = vectorMatch * temporalPhase;
		out.matches[i] = m;
		sum += m;
	}
	out.value = clamp(sum / 3);
	return out;
}

if (typeof module !== "undefined")
	module.exports = { TILE_SIZE, clamp, smoothstep, mulberry32, hexToRgb, hash2, generateTexture, copyCanvas, crossfadeTiles, layerMatch, sceneSignal };
