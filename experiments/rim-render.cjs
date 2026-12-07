// owns: offline PNG renders of the CPU Surface reference for visual rim checks
// edit for: output presets, sizes, rim widths
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const root = path.join(__dirname, '..');
for (const file of ['noise.js', 'world.js', 'lighting.js', 'surface-lighting.js', 'surface-bounce.js', 'presets.js']) {
	Object.assign(globalThis, require(path.join(root, file)));
}

const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	CRC[n] = c >>> 0;
}

function chunk(type, data) {
	const out = Buffer.alloc(data.length + 12);
	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, 'latin1');
	data.copy(out, 8);
	let c = 0xffffffff;
	for (let i = 4; i < data.length + 8; i++) c = CRC[(c ^ out[i]) & 0xff] ^ (c >>> 8);
	out.writeUInt32BE((c ^ 0xffffffff) >>> 0, data.length + 8);
	return out;
}

// Straight sRGB bytes, one filter-0 scanline per row.
function encodePNG(rgba, w, h) {
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) {
		raw[y * (w * 4 + 1)] = 0;
		Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8; ihdr[9] = 6;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr),
		chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
		chunk('IEND', Buffer.alloc(0)),
	]);
}

// Mirrors renderer.js: the Surface image is shaded at the quality step and upsampled to the frame.
function render(id, w, h, width, step) {
	const recipe = BUILTIN_PRESETS.find((p) => p.id === id);
	if (!recipe) throw Error('unknown preset ' + id);
	const sceneWorld = buildPresetWorld(recipe);
	for (const layer of sceneWorld.layers) regen(layer);
	if (recipe.cursor && recipe.cursor.on) {
		cursorLight.on = true;
		cursorLight.x = 0.62; cursorLight.y = 0.58; cursorLight.z = 0;
		cursorLight.i = recipe.cursor.i ?? 1;
		cursorLight.radius = recipe.cursor.radius ?? cursorLight.radius;
	}
	sceneWorld.lighting = { ...sceneWorld.lighting, rimWidth: width };
	const frame = createSurfaceFrame();
	const scratch = new Array(MAX_LIGHTS + 1);
	buildSurfaceFrame(sceneWorld, w, h, scratch, gatherLights(sceneWorld, scratch), frame);
	const sw = Math.ceil(w / step), sh = Math.ceil(h / step);
	const small = shadeSurfaceImage(frame, sw, sh, step, new Uint8ClampedArray(sw * sh * 4), null);
	const out = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
		const sx = Math.min(sw - 1, (x / step) | 0), sy = Math.min(sh - 1, (y / step) | 0);
		const s = (sy * sw + sx) * 4, o = (y * w + x) * 4;
		out[o] = small[s]; out[o + 1] = small[s + 1]; out[o + 2] = small[s + 2]; out[o + 3] = 255;
	}
	return out;
}

const [id = 'rim-amber-glass', widthArg = '4', sizeArg = '360x252', stepArg = '1', dir = 'archive/logs'] = process.argv.slice(2);
const [w, h] = sizeArg.split('x').map(Number);
const pixels = render(id, w, h, Number(widthArg), Number(stepArg));
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `${id}-w${widthArg}.png`);
fs.writeFileSync(file, encodePNG(pixels, w, h));
process.stdout.write(`${file} ${w}x${h} width=${widthArg}\n`);
