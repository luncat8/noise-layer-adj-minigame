// owns: light preset recipes, scene overrides and kept light settings across scene swaps
// edit for: Surface lighting looks, persistent settings and scene-light override behavior
const LIGHT_PRESETS = [
	{ id: 'scene', name: 'Light: scene values' },
	{ id: 'off', name: 'Light: off · ambient', lighting: { mode: 'surface', ambient: 0.35, depthScale: 0.1 }, lights: [] },
	{ id: 'warm', name: 'Light: warm spotlight', lighting: { mode: 'surface', ambient: 0.12, depthScale: 0.1, softness: 0.022 }, lights: [
		{ x: 0.42, y: 0.4, z: 0, i: 0.65, color: [1, 0.75, 0.48], radius: 0.35 }
	] },
	{ id: 'cool', name: 'Light: cool wash', lighting: { mode: 'surface', ambient: 0.16, depthScale: 0.1, softness: 0.04 }, lights: [
		{ x: 0.62, y: 0.35, z: 0, i: 0.55, color: [0.55, 0.75, 1], radius: 0.4 }
	] },
	{ id: 'duo', name: 'Light: colored duo', lighting: { mode: 'surface', ambient: 0.1, depthScale: 0.1, softness: 0.031 }, lights: [
		{ x: 0.3, y: 0.4, z: 0, i: 0.5, color: [0.4, 0.75, 1], radius: 0.35 },
		{ x: 0.72, y: 0.6, z: 1, i: 0.65, color: [1, 0.4, 0.5], radius: 0.35 }
	] }
];

const lightPresetState = { selected: 'scene', baseline: null, world: null, cursor: false, select: null };
const lightKeepState = { enabled: false, snapshot: null };

function snapshotSceneLight(world) {
	return { lighting: prepareLighting(world.lighting), lights: captureLights(world) };
}

function setWorldLight(world, values) {
	world.lighting = prepareLighting(values.lighting);
	world.lights = prepareLights(values.lights);
}

function captureKeptLightSettings(world) {
	return {
		...snapshotSceneLight(world),
		lightShadow: world.lightShadow,
		cursor: {
			on: cursorLight.on, z: cursorLight.z, i: cursorLight.i, color: cursorLight.color.slice(),
			radius: cursorLight.radius, sourceRadius: cursorLight.sourceRadius
		},
		materials: world.layers.map((layer) => {
			const material = layer.material || defaultMaterial();
			return { rim: material.rim ?? 0, transmission: material.transmission ?? 0 };
		}),
	};
}

function setKeepLightSettings(enabled, world) {
	lightKeepState.enabled = Boolean(enabled);
	lightKeepState.snapshot = lightKeepState.enabled && world ? captureKeptLightSettings(world) : null;
}

function rememberKeptLightSettings(world) {
	if (lightKeepState.enabled && world) lightKeepState.snapshot = captureKeptLightSettings(world);
}

function applyKeptLightSettings(world) {
	const saved = lightKeepState.snapshot;
	if (!lightKeepState.enabled || !saved || !world) return false;
	setWorldLight(world, saved);
	if (saved.lightShadow === undefined) delete world.lightShadow;
	else world.lightShadow = saved.lightShadow;
	cursorLight.on = saved.cursor.on;
	cursorLight.z = saved.cursor.z;
	cursorLight.i = saved.cursor.i;
	cursorLight.color = saved.cursor.color.slice();
	cursorLight.radius = saved.cursor.radius;
	cursorLight.sourceRadius = saved.cursor.sourceRadius;
	for (let i = 0; i < world.layers.length; i++) {
		const material = world.layers[i].material || (world.layers[i].material = defaultMaterial());
		const values = saved.materials[Math.min(i, saved.materials.length - 1)];
		if (!values) continue;
		material.rim = values.rim;
		material.transmission = values.transmission;
	}
	return true;
}

function applySceneLightPreset(world, cursorOn = cursorLight.on) {
	const changed = lightPresetState.world !== world;
	lightPresetState.baseline = snapshotSceneLight(world);
	lightPresetState.world = world;
	if (changed || lightPresetState.selected === 'scene') lightPresetState.cursor = cursorOn;
	const preset = LIGHT_PRESETS.find(p => p.id === lightPresetState.selected);
	if (preset && preset.id !== 'scene') {
		setWorldLight(world, preset);
		cursorLight.on = false;
	}
}

function selectLightPreset(id, world) {
	const preset = LIGHT_PRESETS.find(p => p.id === id);
	if (!preset) throw Error('Unknown light preset.');
	if (lightPresetState.world !== world || lightPresetState.selected === 'scene') {
		lightPresetState.baseline = snapshotSceneLight(world);
		lightPresetState.world = world;
		lightPresetState.cursor = cursorLight.on;
	}
	lightPresetState.selected = id;
	setWorldLight(world, id === 'scene' ? lightPresetState.baseline : preset);
	cursorLight.on = id === 'scene' ? lightPresetState.cursor : false;
	resetLightOff();
	rememberKeptLightSettings(world);
}

function resetLightPreset() {
	lightPresetState.selected = 'scene';
	lightPresetState.world = null;
	lightPresetState.baseline = null;
	if (lightPresetState.select) lightPresetState.select.value = 'scene';
}

function initLightPresets(select) {
	lightPresetState.select = select;
	for (const preset of LIGHT_PRESETS) {
		const option = document.createElement('option');
		option.value = preset.id;
		option.textContent = preset.name;
		select.append(option);
	}
	select.value = lightPresetState.selected;
	select.addEventListener('change', () => {
		selectLightPreset(select.value, app.world);
		app.syncUi();
		app.renderNow();
	});
}

if (typeof module !== 'undefined') module.exports = {
	LIGHT_PRESETS, lightPresetState, lightKeepState, snapshotSceneLight, captureKeptLightSettings,
	setKeepLightSettings, rememberKeptLightSettings, applyKeptLightSettings,
	applySceneLightPreset, selectLightPreset, resetLightPreset, initLightPresets,
};
