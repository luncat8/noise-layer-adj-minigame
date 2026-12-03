// owns: deterministic generation, noise statistics and periodic-field tests
// edit for: texture generation regression coverage
const test = require('node:test');
const assert = require('node:assert/strict');
const texture = require('../js/texture.js');
const settings = { seed: 123, kind: 'white', color: 'gray', holes: 0 };
test('seeded textures are reproducible and regenerate with a different seed', () => {
	assert.deepEqual(texture.pixels(64, settings, 0), texture.pixels(64, settings, 0));
	assert.notDeepEqual(texture.pixels(64, settings, 0), texture.pixels(64, { ...settings, seed: 124 }, 0));
});
test('white grayscale noise spans the range with equal RGB and opaque alpha', () => {
	const pixels = texture.pixels(128, settings, 0);
	let sum = 0;
	let min = 255;
	let max = 0;
	for (let i = 0; i < pixels.length; i += 4) {
		assert.equal(pixels[i], pixels[i + 1]);
		assert.equal(pixels[i], pixels[i + 2]);
		assert.equal(pixels[i + 3], 255);
		sum += pixels[i]; min = Math.min(min, pixels[i]); max = Math.max(max, pixels[i]);
	}
	assert.ok(Math.abs(sum / (pixels.length / 4) - 127.5) < 3);
	assert.equal(min, 0); assert.equal(max, 255);
});
test('holes include transparent, solid and feathered pixels; more open space reduces coverage', () => {
	const low = texture.pixels(128, { ...settings, holes: .3 }, 0);
	const high = texture.pixels(128, { ...settings, holes: .7 }, 0);
	let coverageLow = 0;
	let coverageHigh = 0;
	let soft = 0;
	for (let i = 3; i < low.length; i += 4) {
		coverageLow += low[i]; coverageHigh += high[i];
		if (low[i] > 0 && low[i] < 255) soft++;
	}
	assert.ok(coverageLow > coverageHigh);
	assert.ok(soft > 0);
	assert.ok(high.includes(0));
});
test('periodic smooth fields have no discontinuity at the tile boundary', () => {
	const size = 256;
	const field = texture.field(size, 5, texture.random(92));
	let edgeDelta = 0;
	for (let i = 0; i < size; i++) {
		edgeDelta = Math.max(edgeDelta, Math.abs(field[i * size] - field[i * size + size - 1]), Math.abs(field[i] - field[(size - 1) * size + i]));
	}
	assert.ok(edgeDelta < .002, 'periodic seam delta=' + edgeDelta);
});
test('brown noise has less high-frequency energy than white noise', () => {
	function energy(kind) {
		const pixels = texture.pixels(128, { ...settings, kind }, 0);
		let sum = 0;
		for (let y = 0; y < 128; y++) for (let x = 0; x < 127; x++) sum += Math.abs(pixels[(y * 128 + x) * 4] - pixels[(y * 128 + x + 1) * 4]);
		return sum;
	}
	assert.ok(energy('brown') < energy('white') / 10);
});
