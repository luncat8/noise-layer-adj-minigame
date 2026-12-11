// owns: compact GUI parameter copy checks
// edit for: snapshot coverage, change keys and formatting regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildGuiParameterSnapshot, guiParameterChanges, formatGuiParameterChanges, fallbackClipboardWrite } = require('../ui/parameter-copy.js');

function state() {
	return {
		mode: 'playground', selectedLayer: 0, paletteName: 'Abyss',
		world: {
			name: 'Abyss', bg: '#03111c', ink: '#ff8552', pal: 0, fade: 0.2, shadow: 0.3, rate: 1.234567, tol: 8,
			lightShadow: 'projected',
			lighting: { mode: 'surface', ambient: 0.25, depthScale: 0.4, softness: 0.3, quality: 'high', indirect: 0.5, rimWidth: 6, dim: true, background: false, deep: true },
			lights: [{ x: 0.25, y: 0.75, z: 1, i: 0.8, color: [1, 0.5, 0.25], radius: 0.4 }],
			layers: [{
				id: 2, visible: true, opacity: 0.8, scale: 1.2, blend: 'screen', angle: Math.PI * 2 + 0.25, speed: 24,
				ox: 153, oy: 92, secret: 0.7, coh: 0.5, pix: new Uint8Array(12),
				gen: { seed: 1234, mode: 'duo', slope: 1.1, smooth: 0.2, dist: 'gauss', contrast: 1.2, a: '#bdeff2', b: '#15607f', tint: '#ffffff', holes: 'blobs', amount: 0.4, hslope: 0.8, hsize: 0.6, edge: 3, rim: 0.2 },
				material: { roughness: 0.45, metallic: 0.1, emissive: '#223344', emissiveStrength: 0.5, transmission: 0.3, rim: 0.2, thickness: 0.4, edge: 'rounded', edgeWidth: 7.5 },
			}],
		},
		cursorLight: { on: true, x: 0.1, y: 0.9, z: 1, i: 0.7, color: [1, 0.9, 0.7], radius: 0.3 },
		lightPreset: 'warm', keepLighting: true,
		brush: { tool: 'erase', color: '#ffffff', alpha: 0.6, size: 32, soft: 0.4 },
		match: { word: 'WAVE', size: 256, hidden: 'direction', angle: 0.5, speed: 40, target: [30, 40], lx: 10, lower: new Uint8Array(16) },
		matchControls: { dial: 'polar', assist: 'distance', fine: true, autoPrecision: true, adaptiveTime: false },
	};
}

test('snapshot contains editable parameters but omits animation, hidden targets and image bytes', () => {
	const snapshot = buildGuiParameterSnapshot(state());
	assert.equal(snapshot.format, 'noise-field/gui-parameters');
	assert.equal(snapshot.selectedLayer, 1);
	assert.equal(snapshot.scene.flow, 1.23457);
	assert.equal(snapshot.scene.layers[0].angle, 0.25);
	assert.equal(snapshot.scene.layers[0].generator.slope, 1.1);
	assert.equal(snapshot.scene.layers[0].material.bevel, 7.5);
	assert.equal(snapshot.scene.lighting.bounce, 0.5);
	assert.equal(snapshot.scene.lights[0].intensity, 0.8);
	assert.equal(snapshot.cursorLight.depth, 1);
	assert.equal(snapshot.match.dial, 'polar');
	assert.equal(snapshot.match.target, undefined);
	const text = JSON.stringify(snapshot);
	assert.doesNotMatch(text, /"ox"|"oy"|"secret"|"coh"|"target"|"lower"|"pix"/);
	assert.ok(text.length < 5000, 'the parameter copy stays small and excludes texture data');
});

test('changed output names the layer control and copies only current arg=value values', () => {
	const current = state();
	const baseline = buildGuiParameterSnapshot(current);
	current.world.layers[0].gen.slope = 2.35;
	current.world.lighting.ambient = 0.42;
	const changed = buildGuiParameterSnapshot(current);
	assert.equal(formatGuiParameterChanges(baseline, changed), 'layer[1].generator.slope=2.35\nlighting.ambient=0.42');
	assert.deepEqual(guiParameterChanges(changed, changed), []);
});

test('diff reports new and removed layer or light entries with readable one-based paths', () => {
	const before = { scene: { layers: [{ opacity: 1 }], lights: [] } };
	const after = { scene: { layers: [{ opacity: 1 }, { opacity: 0.5 }], lights: [{ x: 0.25 }] } };
	assert.equal(
		formatGuiParameterChanges(before, after),
		'layer[2].opacity=0.5\nlight[1].x=0.25\nscene.layerCount=2\nscene.lightCount=1',
	);
	assert.equal(formatGuiParameterChanges(after, before), 'layer[2].opacity=null\nlight[1].x=null\nscene.layerCount=1\nscene.lightCount=0');
});

test('clipboard fallback selects a temporary textarea and removes it after copying', () => {
	const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
	let field, copied = false, removed = false;
	const fakeDocument = {
		body: { append(node) { field = node; node.parentNode = this; } },
		createElement(tag) {
			assert.equal(tag, 'textarea');
			return {
				style: {}, value: '', parentNode: null,
				setAttribute(name, value) { assert.deepEqual([name, value], ['readonly', '']); },
				select() { this.selected = true; },
				remove() { removed = true; this.parentNode = null; },
			};
		},
		execCommand(command) {
			assert.equal(command, 'copy');
			copied = field.value === 'scene.flow=1.25' && field.selected === true;
			return copied;
		},
	};
	Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: fakeDocument });
	try {
		assert.equal(fallbackClipboardWrite('scene.flow=1.25'), true);
		assert.equal(copied, true);
		assert.equal(removed, true);
	} finally {
		if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
		else delete globalThis.document;
	}
});

test('cursor light and light preset survive a snapshot taken while no world is loaded', () => {
	const current = state();
	const full = buildGuiParameterSnapshot(current);
	const worldless = buildGuiParameterSnapshot({ ...current, world: null });
	assert.equal(worldless.scene, undefined);
	assert.deepEqual(worldless.cursorLight, full.cursorLight, 'cursor light is not part of the world');
	assert.equal(worldless.lightPreset, 'warm');
	assert.equal(worldless.keepLighting, true);

	// A missing world may only add scene paths; whole blocks must not read as edits.
	const outside = guiParameterChanges(worldless, full).map((change) => change.path)
		.filter((path) => /^(cursorLight|lightPreset|keepLighting|brush|match|camera)\b/.test(path));
	assert.deepEqual(outside, []);
});
