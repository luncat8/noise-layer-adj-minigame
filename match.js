// owns: phase-match scene state, tile construction, correlation and drift math, scene drawing
// edit for: puzzle generation, hidden target rules, scene actions (solve, realign, nudge)
function seededRandom(seed) {
	let s = seed >>> 0;
	return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Upper tile copies the lower inside the mask and inverts it outside, so aligned
// layers average to uniform grey outside the word while the word keeps noise contrast.
function upperFromLower(lower, mask) {
	const upper = new Uint8ClampedArray(lower.length);
	for (let i = 0; i < lower.length; i++) upper[i] = mask[i] ? lower[i] : 255 - lower[i];
	return upper;
}

function makeLower(size, seed) {
	const rgba = noisePixels(size, 'white', 'gray', seededRandom(seed));
	const lower = new Uint8ClampedArray(size * size);
	for (let i = 0; i < lower.length; i++) lower[i] = rgba[i * 4];
	return lower;
}

function makeMask(size, hit) {
	const mask = new Uint8Array(size * size);
	for (let i = 0; i < mask.length; i++) mask[i] = hit(i) ? 1 : 0;
	return mask;
}

function buildMatchTiles(size, seed, hit) {
	const lower = makeLower(size, seed);
	const mask = makeMask(size, hit);
	return { lower, mask, upper: upperFromLower(lower, mask) };
}

function wrap(value, size) { return ((value % size) + size) % size; }

// Mean deviation from mid-grey over the outside-mask region; a peak means the
// outside averaged to uniform grey, i.e. the tiles are aligned.
function correlationScore(lower, upper, dx, dy, mask, size) {
	const step = Math.max(1, Math.floor(size / 32));
	let sum = 0, count = 0;
	for (let y = 0; y < size; y += step) {
		for (let x = 0; x < size; x += step) {
			const i = y * size + x;
			if (mask[i]) continue;
			const wx = wrap(x - dx, size), wy = wrap(y - dy, size);
			const composite = 0.5 * lower[i] + 0.5 * upper[wy * size + wx];
			sum += Math.abs(composite - 127.5);
			count++;
		}
	}
	return count ? 1 - sum / count / 127.5 : 0;
}

function signedWrap(value, size) { return wrap(value + size / 2, size) - size / 2; }

function applyVelocity(state) {
	state.upperVel[0] = state.speed * Math.cos(state.angle);
	state.upperVel[1] = state.speed * Math.sin(state.angle);
}

function applyRealign(state) {
	state.ux = state.lx;
	state.uy = state.ly;
}

function applySolve(state) {
	state.angle = Math.atan2(state.target[1], state.target[0]);
	state.speed = Math.hypot(state.target[0], state.target[1]);
	applyVelocity(state);
	applyRealign(state);
}

function applyNudge(state, dx, dy) {
	state.ux = wrap(state.ux + dx, state.size);
	state.uy = wrap(state.uy + dy, state.size);
}

function relativeOffset(state, out) {
	out[0] = signedWrap(state.ux - state.lx, state.size);
	out[1] = signedWrap(state.uy - state.ly, state.size);
	return out;
}

function driftSpeed(state) {
	return Math.hypot(state.target[0] - state.upperVel[0], state.target[1] - state.upperVel[1]);
}

function advanceMatch(state, elapsed, paused) {
	if (paused) return;
	const s = state.size;
	state.lx = wrap(state.lx + state.target[0] * elapsed, s);
	state.ly = wrap(state.ly + state.target[1] * elapsed, s);
	state.ux = wrap(state.ux + state.upperVel[0] * elapsed, s);
	state.uy = wrap(state.uy + state.upperVel[1] * elapsed, s);
}

const MATCH_SPEED = { fixed: 40, min: 10, max: 70, targetMin: 20, targetMax: 60 };

// The start vector is 30-150 degrees off target so a fresh puzzle never begins solved,
// yet starts aligned so the player sees the word dissolve and knows what to restore.
function pickPuzzle(state, rng) {
	const targetAngle = rng() * Math.PI * 2;
	const hiddenSpeed = state.hidden === 'speed';
	const targetSpeed = hiddenSpeed ? MATCH_SPEED.targetMin + rng() * (MATCH_SPEED.targetMax - MATCH_SPEED.targetMin) : MATCH_SPEED.fixed;
	state.target[0] = targetSpeed * Math.cos(targetAngle);
	state.target[1] = targetSpeed * Math.sin(targetAngle);
	state.angle = wrap(targetAngle + (rng() < 0.5 ? -1 : 1) * (Math.PI / 6 + rng() * Math.PI * 2 / 3), Math.PI * 2);
	state.speed = hiddenSpeed ? MATCH_SPEED.min + rng() * (MATCH_SPEED.max - MATCH_SPEED.min) : MATCH_SPEED.fixed;
	applyVelocity(state);
	state.lx = state.ly = state.ux = state.uy = 0;
}

const WORDS = ['FIELD', 'NOISE', 'DRIFT', 'PATTERN', 'TEXTURE', 'MOTION', 'SHAPE', 'GRAIN', 'FLOW', 'WAVE'];

const matchScene = {
	generated: false, size: 256, hidden: 'direction', angle: 0, speed: MATCH_SPEED.fixed,
	word: '', seed: 0, target: [0, 0], upperVel: [0, 0],
	lx: 0, ly: 0, ux: 0, uy: 0,
	lower: null, mask: null, upper: null,
	lowerPattern: null, upperPattern: null
};

function wordMask(size, word) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext('2d');
	const margin = size * 0.12;
	ctx.fillStyle = '#fff';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.letterSpacing = '0.1em';
	let font = Math.floor(size * 0.5);
	ctx.font = 'bold ' + font + 'px Arial, Helvetica, sans-serif';
	const width = ctx.measureText(word).width;
	if (width > size - 2 * margin) {
		font = Math.floor(font * (size - 2 * margin) / width);
		ctx.font = 'bold ' + font + 'px Arial, Helvetica, sans-serif';
	}
	ctx.fillText(word, size / 2, size / 2);
	const data = ctx.getImageData(0, 0, size, size).data;
	const mask = new Uint8Array(size * size);
	for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 128 ? 1 : 0;
	return mask;
}

function putPixels(canvas, pixels) {
	const ctx = canvas.getContext('2d');
	const image = ctx.createImageData(canvas.width, canvas.height);
	for (let i = 0; i < pixels.length; i++) {
		image.data[i * 4] = pixels[i];
		image.data[i * 4 + 1] = pixels[i];
		image.data[i * 4 + 2] = pixels[i];
		image.data[i * 4 + 3] = 255;
	}
	ctx.putImageData(image, 0, 0);
}

function rebuildMatchCanvases(state = matchScene) {
	const size = state.size;
	const lower = document.createElement('canvas');
	lower.width = lower.height = size;
	putPixels(lower, state.lower);
	const upper = document.createElement('canvas');
	upper.width = upper.height = size;
	putPixels(upper, state.upper);
	state.lowerPattern = app.context.createPattern(lower, 'repeat');
	state.upperPattern = app.context.createPattern(upper, 'repeat');
}

function generateMatch() {
	const rng = seededRandom(Math.floor(Math.random() * 1e9));
	const word = WORDS[Math.floor(rng() * WORDS.length)];
	const seed = Math.floor(rng() * 1e9);
	pickPuzzle(matchScene, rng);
	matchScene.generated = true;
	matchScene.word = word;
	matchScene.seed = seed;
	buildSceneTiles();
}

function buildSceneTiles() {
	const mask = wordMask(matchScene.size, matchScene.word);
	const tiles = buildMatchTiles(matchScene.size, matchScene.seed, i => mask[i]);
	matchScene.lower = tiles.lower;
	matchScene.mask = tiles.mask;
	matchScene.upper = tiles.upper;
	rebuildMatchCanvases();
}

function ensureMatchScene() { if (!matchScene.generated) generateMatch(); }

function setMatchSize(size) {
	const s = matchScene;
	s.size = size;
	if (!s.generated) return;
	s.lx = wrap(s.lx, size); s.ly = wrap(s.ly, size);
	s.ux = wrap(s.ux, size); s.uy = wrap(s.uy, size);
	buildSceneTiles();
}

function setMatchHidden(hidden) {
	matchScene.hidden = hidden;
	generateMatch();
}

function setMatchPolar(angle, speed) {
	matchScene.angle = wrap(angle, Math.PI * 2);
	matchScene.speed = matchScene.hidden === 'speed'
		? Math.min(MATCH_SPEED.max, Math.max(MATCH_SPEED.min, speed)) : MATCH_SPEED.fixed;
	applyVelocity(matchScene);
}

function setMatchVector(vx, vy) {
	const length = Math.hypot(vx, vy);
	setMatchPolar(length ? Math.atan2(vy, vx) : matchScene.angle, length);
}

function solveMatch() { applySolve(matchScene); }
function realignMatch() { applyRealign(matchScene); }
function nudgeMatch(dx, dy) { applyNudge(matchScene, dx, dy); }

const matchOffsetScratch = [0, 0];

// Fills a caller-owned view so per-frame UI reads allocate nothing.
function matchReadout(view) {
	relativeOffset(matchScene, matchOffsetScratch);
	view.angle = matchScene.angle;
	view.speed = matchScene.speed;
	view.drift = driftSpeed(matchScene);
	view.dx = matchOffsetScratch[0];
	view.dy = matchOffsetScratch[1];
	view.size = matchScene.size;
	view.hidden = matchScene.hidden;
	return view;
}

function matchUpdate(elapsed) {
	advanceMatch(matchScene, elapsed * matchTimeScale(), app.paused);
}

function matchRender(ctx, width, height) {
	ctx.save();
	ctx.translate(matchScene.lx, matchScene.ly);
	ctx.fillStyle = matchScene.lowerPattern;
	ctx.fillRect(-matchScene.lx, -matchScene.ly, width, height);
	ctx.restore();
	ctx.save();
	ctx.globalAlpha = 0.5;
	ctx.translate(matchScene.ux, matchScene.uy);
	ctx.fillStyle = matchScene.upperPattern;
	ctx.fillRect(-matchScene.ux, -matchScene.uy, width, height);
	ctx.restore();
}

function captureMatchScene(source = matchScene) {
	const state = { ...source, target: source.target.slice(), upperVel: source.upperVel.slice() };
	delete state.lowerPattern;
	delete state.upperPattern;
	for (const key of ['lower', 'upper', 'mask']) state[key] = source.generated ? encodeSceneBytes(source[key]) : null;
	return state;
}

function createMatchPreset(recipe) {
	const state = {
		generated: true, size: recipe.size, hidden: recipe.hidden, word: recipe.word,
		seed: recipe.seed, target: [0, 0], upperVel: [0, 0]
	};
	pickPuzzle(state, seededRandom(recipe.seed));
	const mask = wordMask(state.size, state.word);
	Object.assign(state, buildMatchTiles(state.size, state.seed, i => mask[i]));
	return captureMatchScene(state);
}

function prepareMatchScene(data) {
	sceneObject(data);
	const state = {
		generated: sceneBoolean(data.generated), size: sceneChoice(data.size, [128, 256, 512]),
		hidden: sceneChoice(data.hidden, ['direction', 'speed']),
		angle: sceneNumber(data.angle, -Math.PI * 2, Math.PI * 2), speed: sceneNumber(data.speed, 10, 70),
		seed: sceneNumber(data.seed, 0, 0xffffffff), word: data.word,
		lowerPattern: null, upperPattern: null
	};
	if (!Number.isInteger(state.seed) || typeof state.word !== 'string' || state.word.length > 32) throw Error('Invalid match puzzle.');
	for (const key of ['lx', 'ly', 'ux', 'uy']) state[key] = sceneNumber(data[key], 0, state.size);
	for (const key of ['target', 'upperVel']) {
		if (!Array.isArray(data[key]) || data[key].length !== 2) throw Error('Invalid match vector.');
		state[key] = data[key].map(value => sceneNumber(value, -70, 70));
	}
	for (const key of ['lower', 'upper', 'mask']) state[key] = state.generated ? decodeSceneBytes(data[key], state.size * state.size) : null;
	if (!state.generated) return state;
	if (state.mask.some(value => value > 1)) throw Error('Invalid match mask.');
	const speed = Math.hypot(...state.target);
	if (speed < 20 - 1e-9 || speed > 60 + 1e-9 ||
		Math.abs(state.upperVel[0] - state.speed * Math.cos(state.angle)) > 1e-9 ||
		Math.abs(state.upperVel[1] - state.speed * Math.sin(state.angle)) > 1e-9 ||
		(state.hidden === 'direction' && (Math.abs(speed - 40) > 1e-9 || Math.abs(state.speed - 40) > 1e-9))) throw Error('Inconsistent match velocity.');
	rebuildMatchCanvases(state);
	return state;
}

function restoreMatchScene(prepared) {
	Object.assign(matchScene, prepared);
	$('matchSize').value = matchScene.size;
	$('hiddenSwitch').querySelectorAll('button').forEach(button => button.classList.toggle('active', button.dataset.hidden === matchScene.hidden));
}

if (typeof module !== 'undefined') module.exports = {
	seededRandom, upperFromLower, makeLower, makeMask, buildMatchTiles, correlationScore,
	applyVelocity, applySolve, applyRealign, applyNudge, relativeOffset, driftSpeed, advanceMatch, pickPuzzle, MATCH_SPEED
};
