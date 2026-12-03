// owns: public layer model, selection, simulation clock and material changes
// edit for: defaults, layer settings, motion and scene lifecycle
const Scene = {
	create(makeCanvas, reducedMotion = false) {
		const layers = [];
		const directions = [[9, -5], [-6, 8], [5, 3], [-3, -4]];
		let size = 256;
		let selected = 0;
		let playing = !reducedMotion;
		for (let i = 0; i < 4; i++) {
			const layer = { index: i, tile: makeCanvas(), revision: 0, seed: 391 + i * 773,
				kind: 'cloud', color: 'rgb', holes: i === 3 ? 0 : .46,
				opacity: 1, vx: directions[i][0], vy: directions[i][1], x: 0, y: 0 };
			TextureEngine.generate(layer, size);
			layers.push(layer);
		}
		return {
			layers,
			depthFade: .25,
			current: () => layers[selected],
			select(index) { selected = index; },
			size: () => size,
			isPlaying: () => playing,
			toggle() { playing = !playing; },
			resize(nextSize) {
				size = nextSize;
				for (const layer of layers) {
					layer.x %= size;
					layer.y %= size;
					TextureEngine.generate(layer, size);
				}
			},
			regenerate(newSeed = true) {
				const layer = layers[selected];
				if (newSeed) layer.seed = (layer.seed + 2654435761) >>> 0;
				TextureEngine.generate(layer, size);
			},
			step(seconds) {
				if (!playing) return;
				for (let i = 0; i < layers.length; i++) {
					const layer = layers[i];
					layer.x = ((layer.x + layer.vx * seconds) % size + size) % size;
					layer.y = ((layer.y + layer.vy * seconds) % size + size) % size;
				}
			}
		};
	}
};
if (typeof module !== 'undefined') module.exports = Scene;
