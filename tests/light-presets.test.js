// owns: light preset overrides, scene recipes and persistence regressions
// edit for: light preset selection and scene-light round trips
const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(globalThis, require('../noise.js'), require('../world.js'), require('../lighting.js'), require('../match.js'), require('../scene.js'));
const scenePresets = require('../presets.js');
const lightPresets = require('../light-presets.js');
const { LIGHT_PRESETS, lightPresetState, selectLightPreset, applySceneLightPreset, resetLightPreset } = lightPresets;

test('light presets override only lighting and restore original scene values', () => {
	resetLightPreset();
	const w = { layers: [{ id: 1 }], lighting: prepareLighting({ mode: 'surface', ambient: 0.22, background: true }), lights: prepareLights([{ x: 0.4, y: 0.5, z: 0, i: 0.4 }]) };
	const initial = lightPresets.snapshotSceneLight(w);
	const layers = w.layers;
	cursorLight.on = true;
	selectLightPreset('warm', w);
	assert.equal(w.lighting.depthScale, 0.1);
	assert.equal(w.lights.length, 1);
	assert.equal(cursorLight.on, false);
	assert.equal(w.layers, layers);
	selectLightPreset('off', w);
	assert.equal(w.lighting.mode, 'surface');
	assert.ok(w.lighting.ambient > 0);
	assert.equal(w.lighting.background, false);
	assert.equal(w.lighting.deep, false);
	assert.deepEqual(w.lights, []);
	selectLightPreset('scene', w);
	assert.deepEqual(lightPresets.snapshotSceneLight(w), initial);
	assert.equal(cursorLight.on, true);
	assert.throws(() => selectLightPreset('missing', w), /Unknown/);
	cursorLight.on = false;
});

test('scene values are retained when an override is applied to another scene', () => {
	resetLightPreset();
	const a = { lighting: prepareLighting(), lights: [] };
	selectLightPreset('duo', a);
	const b = { lighting: prepareLighting({ mode: 'surface', ambient: 0.3, depthScale: 0.25 }), lights: [] };
	const original = lightPresets.snapshotSceneLight(b);
	applySceneLightPreset(b);
	assert.equal(b.lights.length, 2);
	selectLightPreset('scene', b);
	assert.deepEqual(lightPresets.snapshotSceneLight(b), original);
	for (const p of LIGHT_PRESETS.slice(1)) {
		assert.equal(prepareLighting(p.lighting).mode, 'surface');
		assert.equal(prepareLighting(p.lighting).depthScale, 0.1);
		prepareLights(p.lights);
	}
	assert.equal(lightPresetState.selected, 'scene');
});

test('new lit scene recipes build, validate, and round-trip their surface lights', () => {
	for (const id of ['classic-lit', 'soft-lit', 'iris-lit', 'copper-dusk', 'polar-crossing', 'moss-lantern']) {
		const recipe = scenePresets.BUILTIN_PRESETS.find(p => p.id === id);
		const built = scenePresets.buildPresetWorld(recipe);
		assert.equal(built.lighting.mode, 'surface');
		assert.equal(built.lighting.depthScale, 0.1);
		assert.ok(built.lights.length > 0);
		const prepared = prepareWorldScene(built);
		assert.deepEqual(captureLights(prepared), built.lights);
		assert.deepEqual(prepared.lighting, built.lighting);
	}
});

test('rim scenes isolate background and cursor light and persist their layered materials', () => {
	const background = scenePresets.BUILTIN_PRESETS.find(p => p.id === 'rim-amber-glass');
	const cursor = scenePresets.BUILTIN_PRESETS.find(p => p.id === 'rim-cursor-veil');
	for (const recipe of [background, cursor]) {
		const built = scenePresets.buildPresetWorld(recipe);
		const prepared = prepareWorldScene(built);
		assert.equal(built.lighting.mode, 'surface');
		assert.equal(built.pal, recipe.pal);
		assert.equal(built.lighting.ambient, 0);
		assert.equal(built.lighting.deep, false);
		assert.deepEqual(built.lights, []);
		assert.equal(built.layers.length, 3);
		assert.ok(built.layers.every(l => l.material.transmission > 0 && l.material.rim > 0));
		assert.deepEqual(prepared.layers.map(l => l.material), built.layers.map(l => l.material));
	}
	assert.equal(scenePresets.buildPresetWorld(background).lighting.background, true);
	assert.equal(scenePresets.buildPresetWorld(cursor).lighting.background, false);
	assert.equal(cursor.cursor.on, true);
	assert.equal(cursor.cursor.z, cursor.layers.length);
	const prior = { on: cursorLight.on, z: cursorLight.z, i: cursorLight.i, radius: cursorLight.radius, color: cursorLight.color };
	scenePresets.applyPresetCursor(cursor);
	assert.equal(cursorLight.on, true);
	assert.equal(cursorLight.z, 3);
	assert.equal(cursorLight.i, 1.1);
	assert.deepEqual(cursorLight.color, [0.55, 0.82, 1]);
	scenePresets.applyPresetCursor(background);
	assert.equal(cursorLight.on, false);
	Object.assign(cursorLight, prior);
});

test('solid presets cover rounded, chamfer, cursor and flat profiles and round-trip through v6', () => {
	const ids = ['solid-rounded-ceramic', 'solid-chamfer-slate', 'solid-cursor-relief', 'solid-flat-slabs'];
	const prior = { on: cursorLight.on, z: cursorLight.z, i: cursorLight.i, radius: cursorLight.radius, color: cursorLight.color };
	for (const id of ids) {
		const recipe = scenePresets.BUILTIN_PRESETS.find(p => p.id === id);
		assert.ok(recipe, id);
		const built = scenePresets.buildPresetWorld(recipe);
		const prepared = prepareWorldScene(built);
		assert.equal(built.lighting.mode, 'surface');
		assert.equal(built.layers.length, 3);
		assert.ok(built.layers.every(l => l.material.thickness > 0 && l.material.thickness <= MAX_THICKNESS));
		assert.ok(built.layers.every(l => l.gen.edge === 0));
		assert.deepEqual(prepared.layers.map(l => l.material), built.layers.map(l => l.material));
		assert.deepEqual(captureWorldScene(prepared).layers.map(l => l.material), built.layers.map(l => l.material));
	}
	assert.ok(scenePresets.buildPresetWorld(scenePresets.BUILTIN_PRESETS.find(p => p.id === 'solid-rounded-ceramic')).layers.every(l => l.material.edge === 'rounded'));
	assert.ok(scenePresets.buildPresetWorld(scenePresets.BUILTIN_PRESETS.find(p => p.id === 'solid-chamfer-slate')).layers.every(l => l.material.edge === 'chamfer'));
	assert.ok(scenePresets.buildPresetWorld(scenePresets.BUILTIN_PRESETS.find(p => p.id === 'solid-flat-slabs')).layers.every(l => l.material.edge === 'flat'));
	const cursorRecipe = scenePresets.BUILTIN_PRESETS.find(p => p.id === 'solid-cursor-relief');
	assert.deepEqual(scenePresets.buildPresetWorld(cursorRecipe).layers.map(l => l.material.edge), ['rounded', 'chamfer', 'rounded']);
	scenePresets.applyPresetCursor(cursorRecipe);
	assert.equal(cursorLight.on, true);
	assert.equal(cursorLight.z, 0.15);
	scenePresets.applyPresetCursor(scenePresets.BUILTIN_PRESETS.find(p => p.id === 'solid-chamfer-slate'));
	assert.equal(cursorLight.on, false);
	Object.assign(cursorLight, prior);
});
