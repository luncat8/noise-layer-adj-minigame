// owns: periodic noise synthesis and seamless alpha brush stamps
// edit for: distributions, palettes, hole edges, brush blending
const TextureEngine = {
	palettes: [[180, 183, 125], [89, 137, 123], [188, 128, 100], [45, 82, 94]],
	random(seed) {
		let state = seed >>> 0;
		return () => {
			state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
			return state / 4294967296;
		};
	},
	field(size, cells, random) {
		const grid = new Float32Array(cells * cells);
		const field = new Float32Array(size * size);
		for (let i = 0; i < grid.length; i++) grid[i] = random();
		for (let y = 0; y < size; y++) {
			const gy = y * cells / size;
			const iy = Math.floor(gy);
			const ty = gy - iy;
			const sy = ty * ty * (3 - 2 * ty);
			for (let x = 0; x < size; x++) {
				const gx = x * cells / size;
				const ix = Math.floor(gx);
				const tx = gx - ix;
				const sx = tx * tx * (3 - 2 * tx);
				const a = grid[iy * cells + ix];
				const b = grid[iy * cells + (ix + 1) % cells];
				const c = grid[((iy + 1) % cells) * cells + ix];
				const d = grid[((iy + 1) % cells) * cells + (ix + 1) % cells];
				field[y * size + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
			}
		}
		return field;
	},
	pixels(size, settings, paletteIndex) {
		const random = this.random(settings.seed);
		const low = this.field(size, 4, random);
		const medium = this.field(size, 8, random);
		const fine = this.field(size, 16, random);
		const holes = this.field(size, 5, random);
		const data = new Uint8ClampedArray(size * size * 4);
		const palette = this.palettes[paletteIndex % this.palettes.length];
		for (let i = 0; i < size * size; i++) {
			let value = low[i] * .7 + medium[i] * .22 + fine[i] * .08;
			if (settings.kind === 'white') value = random();
			if (settings.kind === 'brown') value = low[i] * .76 + medium[i] * .18 + fine[i] * .06 + (random() - .5) * .035;
			const shade = .58 + value * .65;
			for (let c = 0; c < 3; c++) {
				const base = settings.color === 'gray' ? 180 : palette[c];
				const variation = settings.kind === 'white' && settings.color === 'rgb' ? (random() - .5) * 100 : 0;
				data[i * 4 + c] = settings.kind === 'white' && settings.color === 'gray' ? value * 255 : base * shade + variation;
			}
			const edge = Math.max(0, Math.min(1, (holes[i] - settings.holes * .94) / .065 + .5));
			data[i * 4 + 3] = settings.holes === 0 ? 255 : edge * edge * (3 - 2 * edge) * 255;
		}
		return data;
	},
	generate(layer, size) {
		layer.tile.width = layer.tile.height = size;
		const context = layer.tile.getContext('2d');
		const image = context.createImageData(size, size);
		image.data.set(this.pixels(size, layer, layer.index));
		context.putImageData(image, 0, 0);
		layer.revision++;
	},
	stamp(layer, x, y, radius, color, alpha, erase) {
		const context = layer.tile.getContext('2d');
		const size = layer.tile.width;
		context.save();
		context.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
		context.globalAlpha = alpha;
		context.fillStyle = color;
		for (let dy = -size; dy <= size; dy += size) {
			for (let dx = -size; dx <= size; dx += size) {
				context.beginPath();
				context.arc(x + dx, y + dy, radius, 0, Math.PI * 2);
				context.fill();
			}
		}
		context.restore();
		layer.revision++;
	}
};
if (typeof module !== 'undefined') module.exports = TextureEngine;
