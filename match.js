// owns: match scene state, correlation tiles and drift math, scene actions
// edit for: puzzle generation, hidden target rules, match scene actions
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

// Seeded uniform bytes; the correlation math assumes plain white noise tiles.
function makeLower(size, seed) {
	const rand = seededRandom(seed);
	const lower = new Uint8ClampedArray(size * size);
	for (let i = 0; i < lower.length; i++) lower[i] = rand() * 255;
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

function setMatchPolar(state, angle, speed) {
	state.angle = wrap(angle, Math.PI * 2);
	state.speed = state.hidden === 'speed'
		? Math.min(MATCH_SPEED.max, Math.max(MATCH_SPEED.min, speed))
		: MATCH_SPEED.fixed;
	applyVelocity(state);
}

function setMatchVector(state, vx, vy) {
	const len = Math.hypot(vx, vy);
	setMatchPolar(state, len ? Math.atan2(vy, vx) : state.angle, len);
}

const matchOffsetScratch = [0, 0];

// Fills a caller-owned view so per-frame UI reads allocate nothing.
function matchReadout(state, view) {
	relativeOffset(state, matchOffsetScratch);
	view.angle = state.angle;
	view.speed = state.speed;
	view.drift = driftSpeed(state);
	view.dx = matchOffsetScratch[0];
	view.dy = matchOffsetScratch[1];
	view.size = state.size;
	view.hidden = state.hidden;
	return view;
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

const WORDS = ['FIELD', 'NOISE', 'DRIFT', 'PATTERN', 'TEXTURE', 'MOTION', 'SHAPE', 'GRAIN', 'FLOW', 'WAVE'];

const matchScene = {
	generated: false, size: 256, hidden: 'direction', angle: 0, speed: MATCH_SPEED.fixed,
	word: '', seed: 0, target: [0, 0], upperVel: [0, 0],
	lx: 0, ly: 0, ux: 0, uy: 0,
	lower: null, mask: null, upper: null
};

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

// Fresh puzzle: word, seed and the hidden target. Tile bytes follow once the
// renderer rasterizes the word mask and the caller passes its hit predicate.
function generateMatch(state, rng) {
	state.word = WORDS[(rng() * WORDS.length) | 0];
	state.seed = Math.floor(rng() * 1e9);
	pickPuzzle(state, rng);
	state.generated = true;
}

function buildSceneTiles(state, hit) {
	const tiles = buildMatchTiles(state.size, state.seed, hit);
	state.lower = tiles.lower;
	state.mask = tiles.mask;
	state.upper = tiles.upper;
}

if (typeof module !== 'undefined') module.exports = {
	seededRandom, wrap, signedWrap, upperFromLower, makeLower, makeMask, buildMatchTiles, buildSceneTiles,
	correlationScore, relativeOffset, driftSpeed, advanceMatch, pickPuzzle, generateMatch,
	applyVelocity, applySolve, applyRealign, applyNudge, setMatchPolar, setMatchVector, matchReadout,
	MATCH_SPEED, WORDS, matchScene
};
