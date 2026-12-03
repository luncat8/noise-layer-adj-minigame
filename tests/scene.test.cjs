// owns: scene lifecycle and motion regression tests
// edit for: simulation and material lifecycle coverage
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function makeScene(reduced = false) {
	const context = { module: { exports: {} }, TextureEngine: { generate(layer, size) { layer.tile.width = size; layer.revision++; } } };
	vm.runInNewContext(fs.readFileSync('js/scene.js', 'utf8'), context);
	return context.module.exports.create(() => ({}), reduced);
}
test('four default layers, 256px tile, selection and playback', () => {
	const scene = makeScene();
	assert.equal(scene.layers.length, 4); assert.equal(scene.size(), 256);
	scene.select(2); assert.equal(scene.current().index, 2);
	scene.step(1); assert.equal(scene.current().x, 5);
	scene.toggle(); scene.step(10); assert.equal(scene.current().x, 5);
	assert.equal(makeScene(true).isPlaying(), false);
});
test('motion wraps in both directions and resize replaces all textures', () => {
	const scene = makeScene();
	scene.step(100);
	for (const layer of scene.layers) {
		assert.ok(layer.x >= 0 && layer.x < 256); assert.ok(layer.y >= 0 && layer.y < 256);
	}
	scene.resize(64);
	for (const layer of scene.layers) {
		assert.equal(layer.tile.width, 64); assert.equal(layer.revision, 2);
		assert.ok(layer.x < 64 && layer.y < 64);
	}
});
test('regeneration changes only selected layer and optionally preserves seed', () => {
	const scene = makeScene();
	const seed = scene.current().seed;
	scene.regenerate(false); assert.equal(scene.current().seed, seed);
	scene.regenerate(); assert.notEqual(scene.current().seed, seed);
	assert.equal(scene.layers[1].revision, 1);
});
test('depth dimming is global, defaults to 25%, and survives layer and material changes', () => {
	const scene = makeScene();
	assert.equal(scene.depthFade, .25);
	assert.ok(scene.layers.every(layer => !Object.hasOwn(layer, 'fade')));
	scene.depthFade = .4;
	scene.select(3); scene.regenerate(); scene.resize(128);
	assert.equal(scene.depthFade, .4);
});
