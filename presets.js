// owns: compact built-in scene recipes expressed on the fable generator and v2 scene API
// edit for: preset names, seeded compositions, preset picker wiring
const HOLE_SIZE_STEP = { 1: 0, 4: 1 / 6, 8: 2 / 6, 16: 3 / 6, 32: 4 / 6, 64: 5 / 6, 128: 1 };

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

function fallbackWordMask(size, word) {
	const mask = new Uint8Array(size * size);
	const cols = Math.max(1, word.length);
	const padX = Math.floor(size * 0.14);
	const padY = Math.floor(size * 0.32);
	const spanX = size - padX * 2;
	const cellW = spanX / cols;
	for (let y = padY; y < size - padY; y++) {
		for (let x = padX; x < size - padX; x++) {
			const gx = (x - padX) / cellW;
			if (gx - Math.floor(gx) < 0.78) mask[y * size + x] = 1;
		}
	}
	return mask;
}

function createMatchPreset(recipe, maskFn) {
	const state = {
		generated: true, size: recipe.size, hidden: recipe.hidden, word: recipe.word,
		seed: recipe.seed, angle: 0, speed: MATCH_SPEED.fixed,
		target: [0, 0], upperVel: [0, 0], lx: 0, ly: 0, ux: 0, uy: 0,
		lower: null, mask: null, upper: null
	};
	pickPuzzle(state, seededRandom(recipe.seed));
	const make = maskFn || (typeof app !== 'undefined' && app.renderer ? app.renderer.wordMask : fallbackWordMask);
	const mask = make(state.size, state.word);
	buildSceneTiles(state, i => mask[i]);
	return captureMatchScene(state);
}

function buildPresetWorld(recipe) {
	const r = rng(recipe.seed);
	const brown = recipe.distribution === 'brown';
	const layers = recipe.vectors.map((vec, i) => {
		const off = recipe.offsets ? recipe.offsets[i] : [0, 0];
		const angle = Math.atan2(vec[1], vec[0]);
		return {
			id: i,
			gen: {
				seed: (r() * 1e9) | 0,
				mode: recipe.color === 'rgb' ? 'rgb' : 'grey',
				slope: brown ? 2 : 0,
				smooth: brown ? 0.15 : 0,
				dist: 'uniform',
				contrast: brown ? 1.15 : 1,
				a: '#ffffff',
				b: '#000000',
				holes: 'squares',
				amount: 0.5,
				hslope: 1,
				hsize: HOLE_SIZE_STEP[recipe.holeSize] ?? 4 / 6,
				edge: 0,
				rim: recipe.holeSize === 1 ? 0 : 0.25
			},
			angle,
			speed: Math.hypot(vec[0], vec[1]),
			scale: 1,
			secret: angle + 0.9 + r() * 4.4,
			opacity: 1,
			visible: true,
			ox: (((off[0] % SPAN) + SPAN) % SPAN),
			oy: (((off[1] % SPAN) + SPAN) % SPAN),
			paint: null
		};
	});
	return {
		pal: 7, name: recipe.name, bg: '#0b0b0d', ink: '#ff5a36',
		fade: recipe.depth, shadow: 0.28, tol: 8, rate: 1, layers
	};
}

function buildPresetScene(id, current, maskFn) {
	const recipe = BUILTIN_PRESETS.find(p => p.id === id);
	if (!recipe) throw Error('Unknown built-in preset.');
	const scene = captureScene(current);
	scene.mode = recipe.mode;
	if (recipe.mode === 'match') {
		scene.match = createMatchPreset(recipe, maskFn);
		scene.controls = { dial: 'follow', assist: recipe.assist, fine: false, autoPrecision: false, adaptiveTime: true };
		return scene;
	}
	scene.world = buildPresetWorld(recipe);
	return scene;
}

function loadBuiltinPreset(id) {
	const recipe = BUILTIN_PRESETS.find(p => p.id === id);
	if (!recipe) throw Error('Unknown built-in preset.');
	restoreScene(buildPresetScene(id));
	app.renderNow();
	return recipe;
}

function initPresets(select, onStatus) {
	for (const mode of ['playground', 'match']) {
		const group = document.createElement('optgroup');
		group.label = mode === 'playground' ? 'Playground' : 'Match';
		for (const recipe of BUILTIN_PRESETS) {
			if (recipe.mode !== mode) continue;
			const opt = document.createElement('option');
			opt.value = recipe.id;
			opt.textContent = recipe.name;
			group.append(opt);
		}
		select.append(group);
	}
	select.value = '';
	select.addEventListener('change', () => {
		const id = select.value;
		if (!id) return;
		const recipe = BUILTIN_PRESETS.find(p => p.id === id);
		if (recipe && recipe.mode === 'playground') {
			app.runBusy('Loading ' + recipe.name + '…', () => {
				try {
					loadBuiltinPreset(id);
					if (onStatus) onStatus(recipe.description, false);
				} catch (err) {
					if (onStatus) onStatus('Preset failed: ' + err.message, true);
				}
			});
			return;
		}
		try {
			const loaded = loadBuiltinPreset(id);
			if (onStatus) onStatus(loaded.description, false);
		} catch (err) {
			if (onStatus) onStatus('Preset failed: ' + err.message, true);
		}
	});
}

if (typeof module !== 'undefined') module.exports = { BUILTIN_PRESETS, createMatchPreset, buildPresetWorld, buildPresetScene, loadBuiltinPreset, initPresets };
