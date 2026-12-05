// owns: compact built-in scene recipes and preset picker
// edit for: preset names, seeded compositions and loading behavior
const BUILTIN_PRESETS = [
	{
		id: 'classic', name: 'Classic drift', mode: 'playground', seed: 1701,
		description: 'Four crossing fields of grey grain with 32px windows.',
		distribution: 'white', color: 'gray', holeSize: 32, depth: 0.1,
		vectors: [[12, 5], [-8, 13], [10, -10], [-12, -6]]
	},
	{
		id: 'soft', name: 'Soft currents', mode: 'playground', seed: 4207,
		description: 'Slow brown-noise currents, broad windows and gentle depth.',
		distribution: 'brown', color: 'gray', holeSize: 64, depth: 0.08,
		vectors: [[3, 1], [-2, 4], [1, -3], [-4, -1]]
	},
	{
		id: 'spectrum', name: 'Spectrum flow', mode: 'playground', seed: 8021,
		description: 'Smooth RGB fields moving in opposing directions.',
		distribution: 'brown', color: 'rgb', holeSize: 32, depth: 0.12,
		vectors: [[8, 3], [-7, 4], [5, -8], [-4, -6]]
	},
	{
		id: 'spark', name: 'Hail', mode: 'playground', seed: 9337,
		description: 'Bright RGB grain through tiny windows, falling at different speeds with 35% depth.',
		distribution: 'white', color: 'rgb', holeSize: 8, depth: 0.35,
		vectors: [[0, 18], [2, 26], [-2, 12], [1, 34]]
	},
	{
		id: 'rain', name: 'Pixel rain', mode: 'playground', seed: 5150,
		description: 'Per-pixel transparent holes in fast falling RGB grain, with 35% depth.',
		distribution: 'white', color: 'rgb', holeSize: 1, depth: 0.35,
		vectors: [[0, 18], [2, 26], [-2, 12], [1, 34]]
	},
	{
		id: 'deep', name: 'Deep windows', mode: 'playground', seed: 6129,
		description: 'Large 128px cutouts reveal strongly dimmed layers below.',
		distribution: 'white', color: 'gray', holeSize: 128, depth: 0.3,
		vectors: [[6, 0], [0, 8], [-10, 0], [0, -12]]
	},
	{
		id: 'crosswind', name: 'Crosswind', mode: 'playground', seed: 82103,
		description: 'Slow falling grain against three fast crosswinds, with 22% depth.',
		distribution: 'white', color: 'gray', holeSize: 32, depth: 0.22,
		vectors: [[-1, 8], [-50, -4], [-37, -8], [-46, -20]],
		offsets: [
			[-1.225599999999953, 160.01979999999605],
			[-84.42299999999769, -11.965100000001271],
			[-11.085499999999348, -92.23279999999633],
			[-249.57619999999832, -70.44099999999787]
		]
	},
	{
		id: 'direction', name: 'Direction / Radar', mode: 'match', seed: 2718,
		description: 'Find the direction at a fixed speed; use radar to recover phase.',
		size: 256, hidden: 'direction', word: 'FLOW', assist: 'radar'
	},
	{
		id: 'velocity', name: 'Velocity / Distance', mode: 'match', seed: 3141,
		description: 'Match direction and speed, then recover phase with distance alone.',
		size: 256, hidden: 'speed', word: 'WAVE', assist: 'distance'
	}
];

function buildPresetScene(id) {
	const recipe = BUILTIN_PRESETS.find(preset => preset.id === id);
	if (!recipe) throw Error('Unknown built-in preset.');
	const scene = captureScene();
	scene.mode = recipe.mode;
	if (recipe.mode === 'match') {
		scene.match = createMatchPreset(recipe);
		scene.controls = { dial: 'follow', assist: recipe.assist, fine: false, autoPrecision: false, adaptiveTime: true };
		return scene;
	}
	const random = seededRandom(recipe.seed);
	scene.depth = recipe.depth;
	scene.layers = recipe.vectors.map((vector, index) => {
		const offset = recipe.offsets ? recipe.offsets[index] : [0, 0];
		const layer = {
			distribution: recipe.distribution, color: recipe.color, holeSize: recipe.holeSize,
			visible: true, x: offset[0], y: offset[1], vx: vector[0], vy: vector[1], canvas: document.createElement('canvas')
		};
		layer.canvas.width = layer.canvas.height = 256;
		generateTile(layer, random);
		return captureSceneLayer(layer);
	});
	return scene;
}

function loadBuiltinPreset(id) {
	const scene = buildPresetScene(id);
	restoreScene(scene);
	drawArtwork();
}

function updatePresetHint() {
	const recipe = BUILTIN_PRESETS.find(preset => preset.id === $('presetSelect').value);
	$('presetHint').textContent = recipe ? recipe.description : 'Choose a preset to load it. The other mode and pause state stay unchanged.';
}

function initPresets() {
	const select = $('presetSelect');
	for (const mode of ['playground', 'match']) {
		const group = document.createElement('optgroup');
		group.label = mode === 'playground' ? 'Playground' : 'Match';
		for (const recipe of BUILTIN_PRESETS) {
			if (recipe.mode !== mode) continue;
			const option = document.createElement('option');
			option.value = recipe.id;
			option.textContent = recipe.name;
			group.appendChild(option);
		}
		select.appendChild(group);
	}
	select.value = '';
	select.addEventListener('change', () => {
		try {
			loadBuiltinPreset(select.value);
			updatePresetHint();
		} catch (error) {
			$('presetHint').textContent = 'Preset failed: ' + error.message;
		}
	});
	updatePresetHint();
}

if (typeof module !== 'undefined') module.exports = { BUILTIN_PRESETS };
