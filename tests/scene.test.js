// owns: v6 scene schema (v3-v5 compat), lossless painted tile persistence, PNG round-trip and preset regressions
// edit for: schema rules, paint codec bounds, preset determinism and untouched-mode preservation
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const noise = require('../noise.js');
Object.assign(globalThis, noise);
const world = require('../world.js');
Object.assign(globalThis, world);
const lighting = require('../lighting.js');
Object.assign(globalThis, lighting);
const match = require('../match.js');
Object.assign(globalThis, match);
const png = require('../png.js');
Object.assign(globalThis, png);
const scene = require('../scene.js');
Object.assign(globalThis, scene);
Object.assign(globalThis, require('../camera3d.js'));
const presets = require('../presets.js');

function pngChunk(type, data = Buffer.alloc(0)) {
	const out = Buffer.alloc(data.length + 12);
	out.writeUInt32BE(data.length);
	out.write(type, 4);
	out.set(data, 8);
	out.writeUInt32BE(png.pngChecksum(out, 4, out.length - 4), out.length - 4);
	return out;
}

function tinyPng() {
	const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		pngChunk('IHDR', ihdr),
		pngChunk('IDAT', zlib.deflateSync(Buffer.from([0, 10, 20, 30, 255]))),
		pngChunk('IEND'),
	]);
}

function makeMatchState(size = 256, hidden = 'speed') {
	const s = {
		generated: true, size, hidden, word: 'DRIFT', seed: 12345,
		angle: 0, speed: 40, target: [0, 0], upperVel: [0, 0],
		lx: 12.5, ly: 34.25, ux: 20, uy: 8, lower: null, mask: null, upper: null
	};
	match.pickPuzzle(s, match.seededRandom(77));
	s.lx = 12.5; s.ly = 34.25; s.ux = 20; s.uy = 8;
	match.buildSceneTiles(s, (i) => ((i % size) > 30 && (i % size) < size - 30 ? 1 : 0));
	return s;
}

test('v3 scene round-trips unedited and painted 1024px layers losslessly inside a PNG under 16 MiB', () => {
	const w = world.newScene();
	w.lighting = { dim: true, background: true, deep: true };
	world.addLayer(w);
	w.layers[0].visible = false;
	// Paint brush strokes on layer 1 (delta path) and flood-clear layer 2 (direct path).
	w.layers[1].painted = true;
	for (let y = 80; y < 260; y++) {
		for (let x = 90; x < 340; x++) {
			const o = (y * noise.TILE + x) * 4;
			w.layers[1].pix[o] = 230;
			w.layers[1].pix[o + 1] = 95;
			w.layers[1].pix[o + 2] = 45;
			w.layers[1].pix[o + 3] = 172;
		}
	}
	w.layers[2].painted = true;
	w.layers[2].pix.fill(0);

	const m = makeMatchState(256, 'speed');
	const controls = { dial: 'polar', assist: 'distance', fine: true, autoPrecision: true, adaptiveTime: false };
	const captured = scene.captureScene({ mode: 'playground', paused: true, world: w, match: m, controls });
	assert.equal(captured.version, 7);
	assert.equal(captured.world.layers[0].paint, null);
	assert.equal(typeof captured.world.layers[1].paint, 'number');
	assert.equal(typeof captured.world.layers[2].paint, 'number');

	const embedded = png.embedPNGScene(tinyPng(), captured);
	assert.ok(embedded.length < png.PNG_LIMIT);
	const restoredData = png.extractPNGScene(embedded);
	const prepared = scene.prepareScene(restoredData);

	assert.equal(prepared.mode, 'playground');
	assert.equal(prepared.paused, true);
	assert.deepEqual(prepared.world.lighting, { ...lighting.prepareLighting(), ...w.lighting });
	assert.deepEqual(prepared.world.layers.map(l => l.lightAnchor), captured.world.layers.map(l => l.lightAnchor));
	assert.equal(prepared.world.layers.length, 5);
	assert.equal(prepared.world.layers[0].visible, false);
	assert.equal(prepared.world.layers[0].painted, false);
	assert.equal(prepared.world.layers[1].painted, true);
	assert.equal(prepared.world.layers[2].painted, true);
	assert.deepEqual(prepared.world.layers[0].pix, w.layers[0].pix);
	assert.deepEqual(prepared.world.layers[1].pix, w.layers[1].pix);
	assert.deepEqual(prepared.world.layers[2].pix, w.layers[2].pix);
	assert.deepEqual(prepared.match.lower, m.lower);
	assert.deepEqual(prepared.match.upper, m.upper);
	assert.deepEqual(prepared.match.mask, m.mask);
	assert.deepEqual(prepared.controls, controls);
});

test('prepareScene rejects v1 scenes, bad bounds, duplicate ids, inconsistent match vectors and corrupt paint', () => {
	const w = world.newScene();
	const m = makeMatchState(128, 'direction');
	const controls = { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true };
	const base = scene.captureScene({ mode: 'match', paused: false, world: w, match: m, controls });

	assert.throws(() => scene.prepareScene({ ...base, version: 1 }), /version/);
	assert.throws(() => scene.prepareScene({ ...base, format: 'other' }), /version/);
	assert.throws(() => scene.prepareScene({ ...base, mode: 'unknown' }), /Unsupported/);
	assert.throws(() => scene.prepareScene({ ...base, world: { ...base.world, layers: [] } }), /1 to 6/);
	assert.throws(() => scene.prepareScene({
		...base,
		world: { ...base.world, layers: [base.world.layers[0], { ...base.world.layers[1], id: base.world.layers[0].id }] },
	}), /Duplicate/);
	assert.throws(() => scene.prepareScene({
		...base,
		world: { ...base.world, textures: ['AAAA'], layers: [{ ...base.world.layers[0], paint: 0 }] },
	}), /pixel data/);
	assert.throws(() => scene.prepareScene({
		...base,
		match: { ...base.match, speed: 55 },
	}), /Inconsistent/);
	assert.throws(() => scene.prepareScene({
		...base,
		mode: 'match',
		match: { ...base.match, generated: false, lower: null, upper: null, mask: null },
	}), /Missing match/);
});

test('all built-in presets build deterministically, preserve pause and untouched mode, and reject unknown ids', () => {
	assert.ok(presets.BUILTIN_PRESETS.length >= 24);
	const w = world.newScene();
	w.layers[0].painted = true;
	w.layers[0].pix[0] = 77;
	w.layers[0].pix[3] = 200;
	const m = makeMatchState(128, 'direction');
	const current = {
		mode: 'playground', paused: true, world: w, match: m,
		controls: { dial: 'polar', assist: 'radar', fine: true, autoPrecision: false, adaptiveTime: true },
	};

	assert.throws(() => presets.buildPresetScene('missing', current), /Unknown/);

	const matchPreset = presets.buildPresetScene('velocity', current);
	assert.equal(matchPreset.mode, 'match');
	assert.equal(matchPreset.paused, true);
	assert.equal(matchPreset.controls.assist, 'distance');
	const prepMatch = scene.prepareScene(matchPreset);
	assert.equal(prepMatch.world.layers[0].pix[0], 77);
	assert.equal(prepMatch.match.word, 'WAVE');
	assert.equal(prepMatch.match.hidden, 'speed');

	for (const recipe of presets.BUILTIN_PRESETS) {
		const a = presets.buildPresetScene(recipe.id, current);
		const b = presets.buildPresetScene(recipe.id, current);
		assert.deepEqual(a, b, 'deterministic preset ' + recipe.id);
		assert.equal(a.mode, recipe.mode);
		assert.equal(a.paused, true);
		if (recipe.mode === 'playground') assert.equal(a.world.fade, recipe.depth);
	}

	const crosswind = scene.prepareScene(presets.buildPresetScene('crosswind', current));
	assert.equal(crosswind.world.layers.length, 4);
	assert.deepEqual(crosswind.match.lower, m.lower);
	assert.ok(crosswind.world.layers[0].oy > 159 && crosswind.world.layers[0].oy < 161);
});

test('glow presets screen four tone-cut duo layers in a named palette and survive a scene round-trip', () => {
	const current = { mode: 'playground', paused: false, world: world.newScene(), match: makeMatchState(128, 'direction'), controls: { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true } };
	for (const id of ['tide', 'kiln', 'iris', 'lichen']) {
		const built = presets.buildPresetScene(id, current);
		const pal = world.PALETTES[built.world.pal];
		assert.equal(pal.name.toLowerCase(), presets.BUILTIN_PRESETS.find(p => p.id === id).palette.toLowerCase());
		assert.equal(built.world.bg, pal.bg);
		assert.deepEqual(built.world.layers.map(l => l.blend), ['screen', 'add', 'screen', 'screen']);
		for (const [i, l] of built.world.layers.entries()) {
			assert.equal(l.gen.holes, 'tone');
			assert.equal(l.gen.a, pal.cols[i][0]);
			assert.ok(l.speed > 0 && l.speed <= world.MAX_SPEED);
		}
		const prepared = scene.prepareScene(built);
		assert.deepEqual(prepared.world.layers.map(l => l.blend), ['screen', 'add', 'screen', 'screen']);
		assert.deepEqual(scene.captureScene(prepared).world.layers.map(l => l.blend), ['screen', 'add', 'screen', 'screen']);
		if (id === 'kiln') {
			const bloom = prepared.world.layers[1];
			assert.equal(bloom.gen.mode, 'rgb');
			assert.equal(bloom.gen.tint, '#fff0af');
		}
	}
	const classic = presets.buildPresetScene('classic', current);
	assert.ok(classic.world.layers.every(l => l.blend === 'normal'));
	const legacy = presets.buildPresetScene('classic', current);
	for (const l of legacy.world.layers) delete l.blend;
	assert.ok(scene.prepareScene(legacy).world.layers.every(l => l.blend === 'normal'));
	const bad = presets.buildPresetScene('classic', current);
	bad.world.layers[0].blend = 'multiply';
	assert.throws(() => scene.prepareScene(bad), /Unsupported|Invalid/);
});

test('custom image textures preserve preset settings, share storage and restore independently', () => {
	const w = world.newScene();
	world.addLayer(w); world.addLayer(w);
	const pixels = new Uint8ClampedArray(require('node:crypto').randomBytes(noise.TILE * noise.TILE * 4));
	w.layers[0].mesh3d = { stale: true };
	const imported = scene.prepareImageTextures(w, pixels);
	assert.equal(imported.name, w.name);
	assert.equal(imported.bg, w.bg);
	assert.equal(imported.layers.length, w.layers.length);
	for (let i = 0; i < w.layers.length; i++) {
		const layer = imported.layers[i];
		assert.equal(layer.gen, w.layers[i].gen);
		for (const key of ['angle', 'speed', 'scale', 'secret', 'opacity', 'blend', 'visible', 'ox', 'oy']) {
			assert.equal(layer[key], w.layers[i][key], key);
		}
		assert.ok(layer.painted && layer.dirty);
		assert.equal(layer.mesh3d, null);
		assert.notEqual(layer.pix, pixels);
		assert.notEqual(layer.pix, w.layers[i].pix);
	}
	const captured = scene.captureWorldScene(imported);
	assert.equal(captured.textures.length, 1);
	assert.ok(captured.layers.every(layer => layer.paint === 0));
	const bytes = png.embedPNGScene(tinyPng(), captured);
	assert.ok(bytes.length < png.PNG_LIMIT);
	const prepared = scene.prepareWorldScene(png.extractPNGScene(bytes));
	for (const layer of prepared.layers) {
		assert.deepEqual(layer.pix, pixels);
		assert.equal(layer.mesh3d, null);
	}
	prepared.layers[0].pix[0] ^= 255;
	assert.equal(prepared.layers[1].pix[0], pixels[0]);
	assert.equal(scene.captureWorldScene(prepared).textures.length, 2);
	assert.throws(() => scene.prepareImageTextures(w, new Uint8ClampedArray(4)), /pixels/);
	assert.throws(() => scene.prepareWorldScene({ ...captured, textures: [] }), /integer/);
	assert.throws(() => scene.prepareWorldScene({ ...captured, textures: [null] }), /texture table/);
});

test('v7 scene3d round-trips the camera, v6 scenes default it, and malformed cameras fail atomically', () => {
	const w = world.newScene();
	const m = makeMatchState(128, 'direction');
	const controls = { dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true };
	const camera = { yaw: 0.42, pitch: 0.48, distance: 1.85, target: [0, 0, 0.3], fov: 45, meshQuality: 'medium', fog: 0.35 };
	const captured = scene.captureScene({ mode: 'scene3d', paused: false, world: w, match: m, controls, camera });
	assert.equal(captured.version, 7);
	assert.deepEqual(captured.camera, camera);
	const prepared = scene.prepareScene(captured);
	assert.equal(prepared.mode, 'scene3d');
	assert.deepEqual(prepared.camera, camera);

	const legacy = { ...captured, version: 6 };
	delete legacy.camera;
	const migrated = scene.prepareScene(legacy);
	assert.equal(migrated.mode, 'scene3d');
	assert.deepEqual(migrated.camera, { yaw: 0.42, pitch: 0.48, distance: 1.85, target: [0, 0, w.layers.length * 0.5 * (w.lighting.depthScale ?? 0.2)], fov: 45, meshQuality: 'medium', fog: 0.35 });

	assert.throws(() => scene.prepareScene({ ...captured, camera: { ...camera, fov: 200 } }), /Invalid camera/);
	assert.throws(() => scene.prepareScene({ ...captured, camera: { ...camera, meshQuality: 'ultra' } }), /Invalid camera/);
	assert.throws(() => scene.prepareScene({ ...captured, camera: { ...camera, target: [0, 0] } }), /Invalid camera/);
});
