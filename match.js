// owns: phase-2 phase-matching scene, correlation math, and matching controls
// edit for: match scene generation, correlation, match UI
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

function angleMatch(a, b, tol) {
	const diff = Math.abs(a - b) % 360;
	return Math.min(diff, 360 - diff) <= tol;
}

function applyAngle(state, angle) {
	const s = state.speed;
	state.upperVel = [Math.round(s * Math.cos(angle)), Math.round(s * Math.sin(angle))];
}

function applySolve(state) {
	state.upperVel = state.target.slice();
	state.ux = state.lx;
	state.uy = state.ly;
}

function applyRealign(state) {
	state.ux = state.lx;
	state.uy = state.ly;
}

function advanceMatch(state, elapsed, paused) {
	if (paused) return;
	const s = state.size;
	state.lx = wrap(state.lx + state.target[0] * elapsed, s);
	state.ly = wrap(state.ly + state.target[1] * elapsed, s);
	state.ux = wrap(state.ux + state.upperVel[0] * elapsed, s);
	state.uy = wrap(state.uy + state.upperVel[1] * elapsed, s);
}

const WORDS = ['FIELD', 'NOISE', 'DRIFT', 'PATTERN', 'TEXTURE', 'MOTION', 'SHAPE', 'GRAIN', 'FLOW', 'WAVE'];

const matchScene = {
	generated: false, size: 256, speed: 40,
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

function rebuildMatchCanvases() {
	const size = matchScene.size;
	const lower = document.createElement('canvas');
	lower.width = lower.height = size;
	putPixels(lower, matchScene.lower);
	const upper = document.createElement('canvas');
	upper.width = upper.height = size;
	putPixels(upper, matchScene.upper);
	matchScene.lowerPattern = app.context.createPattern(lower, 'repeat');
	matchScene.upperPattern = app.context.createPattern(upper, 'repeat');
}

function generateMatch() {
	const rng = seededRandom(Math.floor(Math.random() * 1e9));
	const word = WORDS[Math.floor(rng() * WORDS.length)];
	const seed = Math.floor(rng() * 1e9);
	const angle = rng() * Math.PI * 2;
	const mask = wordMask(matchScene.size, word);
	const tiles = buildMatchTiles(matchScene.size, seed, i => mask[i]);
	Object.assign(matchScene, {
		generated: true, word, seed,
		target: [Math.round(matchScene.speed * Math.cos(angle)), Math.round(matchScene.speed * Math.sin(angle))],
		upperVel: [0, 0], lx: 0, ly: 0, ux: 0, uy: 0,
		lower: tiles.lower, mask: tiles.mask, upper: tiles.upper
	});
	rebuildMatchCanvases();
	updateMatchFeedback();
}

function setMatchSize(size) {
	matchScene.size = size;
	if (!matchScene.generated) return;
	const mask = wordMask(size, matchScene.word);
	const tiles = buildMatchTiles(size, matchScene.seed, i => mask[i]);
	matchScene.lower = tiles.lower;
	matchScene.mask = tiles.mask;
	matchScene.upper = tiles.upper;
	rebuildMatchCanvases();
	updateMatchFeedback();
}

function solveMatch() { applySolve(matchScene); updateMatchFeedback(); }
function realignMatch() { applyRealign(matchScene); updateMatchFeedback(); }
function setMatchAngle(angle) { applyAngle(matchScene, angle); updateMatchFeedback(); }

function matchUpdate(elapsed) {
	advanceMatch(matchScene, elapsed, app.paused);
	updateMatchFeedback();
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

function drawMatchPad() {
	const canvas = $('matchPad');
	const ctx = canvas.getContext('2d');
	ctx.clearRect(0, 0, 58, 58);
	ctx.strokeStyle = '#45503e';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(29, 5); ctx.lineTo(29, 53); ctx.moveTo(5, 29); ctx.lineTo(53, 29);
	ctx.stroke();
	const angle = Math.atan2(matchScene.upperVel[1], matchScene.upperVel[0]);
	const x = 29 + Math.cos(angle) * 23;
	const y = 29 + Math.sin(angle) * 23;
	ctx.strokeStyle = '#c6e47b';
	ctx.fillStyle = '#c6e47b';
	ctx.lineWidth = 2;
	ctx.beginPath(); ctx.moveTo(29, 29); ctx.lineTo(x, y); ctx.stroke();
	ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
}

function updateMatchFeedback() {
	const s = matchScene;
	const size = s.size;
	const cdx = Math.min((s.ux - s.lx + size) % size, size - (s.ux - s.lx + size) % size);
	const cdy = Math.min((s.uy - s.ly + size) % size, size - (s.uy - s.ly + size) % size);
	const dist = Math.hypot(cdx, cdy);
	const threshold = Math.max(2, size * 0.02);
	const rel = Math.hypot(s.target[0] - s.upperVel[0], s.target[1] - s.upperVel[1]);
	$('matchMeter').style.width = Math.round(Math.max(0, Math.min(1, 1 - dist / threshold)) * 100) + '%';
	$('matchStatus').textContent = dist < threshold && rel < 0.5 ? 'LOCKED' : (dist < threshold ? 'HOLD' : 'DRIFT');
	drawMatchPad();
}

function bindMatchPad() {
	const canvas = $('matchPad');
	function setAngle(event) {
		const rect = canvas.getBoundingClientRect();
		const x = ((event.clientX - rect.left) / rect.width * 58 - 29) / 23;
		const y = ((event.clientY - rect.top) / rect.height * 58 - 29) / 23;
		setMatchAngle(Math.atan2(y, x));
	}
	canvas.addEventListener('pointerdown', event => { canvas.setPointerCapture(event.pointerId); setAngle(event); });
	canvas.addEventListener('pointermove', event => { if (canvas.hasPointerCapture(event.pointerId)) setAngle(event); });
	canvas.addEventListener('keydown', event => {
		const step = { ArrowLeft: -8, ArrowRight: 8, ArrowUp: -8, ArrowDown: 8 }[event.key];
		if (!step) return;
		event.preventDefault();
		setMatchAngle(Math.atan2(matchScene.upperVel[1], matchScene.upperVel[0]) + step * Math.PI / 180);
	});
}

function initMatchUI() {
	$('matchGenerate').addEventListener('click', generateMatch);
	$('matchSolve').addEventListener('click', solveMatch);
	$('matchRealign').addEventListener('click', realignMatch);
	$('matchSize').addEventListener('change', event => setMatchSize(Number(event.target.value)));
	bindMatchPad();
}

if (typeof module !== 'undefined') module.exports = {
	seededRandom, upperFromLower, makeLower, makeMask, buildMatchTiles,
	correlationScore, angleMatch, applyAngle, applySolve, applyRealign, advanceMatch
};
