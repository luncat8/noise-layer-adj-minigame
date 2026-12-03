// owns: tile generation and noise distributions
// edit for: texture algorithms and alpha-hole generation
function noisePixels(size, distribution, color, random = Math.random) {
	const pixels = new Uint8ClampedArray(size * size * 4);
	const channels = color === 'rgb' ? 3 : 1;
	const fields = [];
	for (let c = 0; c < channels; c++) {
		const field = new Float32Array(size * size);
		for (let i = 0; i < field.length; i++) field[i] = random();
		if (distribution === 'brown') {
			// Wrapped smoothing keeps the low-frequency field continuous at tile edges.
			let source = field;
			let target = new Float32Array(field.length);
			for (let pass = 0; pass < 8; pass++) {
				for (let y = 0; y < size; y++) {
					for (let x = 0; x < size; x++) {
						const i = y * size + x;
						target[i] = (source[i] * 4 + source[y * size + (x + size - 1) % size] + source[y * size + (x + 1) % size] + source[((y + size - 1) % size) * size + x] + source[((y + 1) % size) * size + x]) / 8;
					}
				}
				const swap = source; source = target; target = swap;
			}
			fields.push(source);
		} else fields.push(field);
	}
	for (let i = 0; i < size * size; i++) {
		for (let c = 0; c < 3; c++) {
			const value = fields[channels === 1 ? 0 : c][i];
			pixels[i * 4 + c] = distribution === 'brown' ? Math.max(0, Math.min(255, (value - 0.5) * 800 + 128)) : value * 255;
		}
		pixels[i * 4 + 3] = 255;
	}
	return pixels;
}

function generateTile(layer, random = Math.random) {
	const size = layer.canvas.width;
	const ctx = layer.canvas.getContext('2d');
	const image = ctx.createImageData(size, size);
	image.data.set(noisePixels(size, layer.distribution, layer.color, random));
	if (layer.holeSize === 1) {
		// 1px holes need crisp zero alpha and avoid 65k path fills per tile.
		for (let i = 3; i < image.data.length; i += 4) {
			if (random() < 0.5) image.data[i] = 0;
		}
		ctx.putImageData(image, 0, 0);
		return;
	}
	ctx.putImageData(image, 0, 0);
	ctx.save();
	ctx.globalCompositeOperation = 'destination-out';
	for (let y = 0; y < size; y += layer.holeSize) {
		for (let x = 0; x < size; x += layer.holeSize) {
			if (random() >= 0.5) continue;
			ctx.beginPath();
			ctx.roundRect(x, y, layer.holeSize, layer.holeSize, Math.min(2, layer.holeSize / 4));
			ctx.fill();
		}
	}
	ctx.restore();
}

if (typeof module !== 'undefined') module.exports = { noisePixels };
