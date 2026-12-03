// owns: fade-to-black RGB and alpha invariants
// edit for: depth shading regression coverage
const test = require('node:test');
const assert = require('node:assert/strict');
const renderer = require('../js/renderer.js');
test('depth dimming scales RGB toward black, never alpha', () => {
	for (const dimming of [0, .25, .5, .75, 1]) {
		const pixels = new Uint8ClampedArray([240, 160, 80, 255, 240, 160, 80, 128, 240, 160, 80, 0]);
		renderer.shadePixels(pixels, dimming);
		for (let offset = 0; offset < pixels.length; offset += 4) {
			assert.equal(pixels[offset], Math.round(240 * (1 - dimming)));
			assert.equal(pixels[offset + 1], Math.round(160 * (1 - dimming)));
			assert.equal(pixels[offset + 2], Math.round(80 * (1 - dimming)));
		}
		assert.equal(pixels[3], 255);
		assert.equal(pixels[7], 128);
		assert.equal(pixels[11], 0);
	}
});
test('full dimming produces opaque black from an opaque colored pixel', () => {
	const pixels = new Uint8ClampedArray([255, 85, 170, 255]);
	renderer.shadePixels(pixels, 1);
	assert.deepEqual(Array.from(pixels), [0, 0, 0, 255]);
});
