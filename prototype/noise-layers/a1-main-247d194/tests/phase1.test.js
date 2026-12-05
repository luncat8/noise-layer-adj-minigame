// owns: focused automated checks for phase 1 behavior
// edit for: generation, compositing, and offline boot regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { noisePixels } = require('../noise.js');

function randomSequence() {
	let value = 12345;
	return () => { value = (value * 1664525 + 1013904223) >>> 0; return value / 4294967296; };
}

test('noise supports opaque greyscale, RGB and deterministic generation', () => {
	const gray = noisePixels(16, 'white', 'gray', randomSequence());
	assert.equal(gray.length, 16 * 16 * 4);
	assert.deepEqual(gray, noisePixels(16, 'white', 'gray', randomSequence()));
	for (let i = 0; i < gray.length; i += 4) {
		assert.equal(gray[i], gray[i + 1]);
		assert.equal(gray[i], gray[i + 2]);
		assert.equal(gray[i + 3], 255);
	}
	const rgb = noisePixels(16, 'white', 'rgb', randomSequence());
	assert.ok(rgb.some((value, i) => i % 4 === 0 && value !== rgb[i + 1]));
});

test('brown noise is smoother than white noise', () => {
	const white = noisePixels(64, 'white', 'gray', randomSequence());
	const brown = noisePixels(64, 'brown', 'gray', randomSequence());
	function difference(pixels) {
		let total = 0;
		for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
			const i = (y * 64 + x) * 4;
			total += Math.abs(pixels[i] - pixels[(y * 64 + (x + 1) % 64) * 4]);
		}
		return total;
	}
	assert.ok(difference(brown) < difference(white) / 2);
});

test('depth dimming preserves alpha and frame advances only while playing', () => {
	const operations = [];
	const tileContext = { clearRect() {}, drawImage() {}, fillRect() { operations.push([this.globalCompositeOperation, this.fillStyle]); } };
	const context = { createPattern() { return {}; }, setTransform() {}, fillRect() {}, save() {}, restore() {}, translate() {} };
	const layer = { index: 2, canvas: { width: 256, height: 256 }, renderCanvas: { getContext: () => tileContext }, x: 0, y: 0, vx: 10, vy: -5, visible: true };
	const app = { depth: 0.1, context, canvas: { width: 256, height: 256 }, ratio: 1, layers: [layer], lastTime: 1000, paused: false };
	const sandbox = { app, requestAnimationFrame() {} };
	vm.createContext(sandbox);
	vm.runInContext(fs.readFileSync('renderer.js', 'utf8'), sandbox);
	sandbox.refreshLayer(layer);
	assert.deepEqual(operations[0], ['source-atop', 'rgba(0,0,0,0.2)']);
	sandbox.renderFrame(1050);
	assert.equal(layer.x, 0.5);
	assert.equal(layer.y, -0.25);
	app.paused = true;
	sandbox.renderFrame(1100);
	assert.equal(layer.x, 0.5);
});

test('page loads local classic scripts in dependency order', () => {
	const html = fs.readFileSync('index.html', 'utf8');
	const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]);
	assert.deepEqual(scripts, ['noise.js', 'renderer.js', 'editor.js', 'ui.js', 'match.js', 'match-controls.js', 'png.js', 'scene.js', 'scene-file.js', 'presets.js', 'main.js']);
	for (const path of scripts) assert.ok(fs.existsSync(path));
	assert.doesNotMatch(html, /https?:\/\//);
});
