// owns: phase-match control panel — direction dial, speed, drift/phase meters, phase scope, assist variants
// edit for: control feel, indicator scales, status hints, hidden/assist switches
const DEG = Math.PI / 180;
const DIAL = { c: 100, r: 78 };
const SCOPE = { c: 100, r: 88, k: 0.5, rings: [1, 4, 16, 64], labels: ['1px', '4', '16', '64'] };
const LOCK = { drift: 0.25, dist: 1, close: 3 };
const TRAIL = { length: 90, step: 0.05 };
const STATUS = {
	locked: ['LOCKED', 'Locked. The word holds while drift stays at zero.'],
	matched: ['MATCHED', 'Drift is matched but the layers are apart. Drag the scope toward its centre, or press Re-align.'],
	hold: ['HOLD', 'Aligned for now, but still drifting. Fine-tune until drift reads zero.'],
	close: ['CLOSE', 'Close. Switch on Fine or use the small steps to bring drift to zero.'],
	drift: ['DRIFT', 'Turn the dial. Drift responds instantly: lower means closer. Then bring the phase back to centre.']
};

const matchView = { angle: 0, speed: 0, drift: 0, dx: 0, dy: 0, size: 256, hidden: 'direction' };
const controlState = {
	assist: 'radar', fine: false,
	drawnAngle: NaN, drawnSpeed: NaN, drawnHidden: '',
	driftQ: -1, phaseQ: -1, driftFillQ: -1, phaseFillQ: -1, status: '',
	trail: new Float32Array(TRAIL.length * 2), trailHead: 0, trailCount: 0, trailClock: 0
};

// Log scales keep the meters moving across the whole range: coarse at a distance, sharp near a match.
function logFill(value, k, max) {
	return Math.max(0, 1 - Math.log1p(value / k) / Math.log1p(max / k));
}

function scopeSpan(size) { return Math.log1p(size * Math.SQRT1_2 / SCOPE.k); }
function scopeRadius(dist, size) { return Math.min(SCOPE.r, SCOPE.r * Math.log1p(dist / SCOPE.k) / scopeSpan(size)); }
function scopeDistance(radius, size) { return SCOPE.k * Math.expm1(radius / SCOPE.r * scopeSpan(size)); }

function fineGain(event) { return controlState.fine || (event && event.shiftKey) ? 0.1 : 1; }

function canvasPoint(canvas, event, out) {
	const rect = canvas.getBoundingClientRect();
	out[0] = (event.clientX - rect.left) * 200 / rect.width;
	out[1] = (event.clientY - rect.top) * 200 / rect.height;
	return out;
}

function turnDial(delta) {
	matchReadout(matchView);
	setMatchAngle(matchView.angle + delta);
}

function shiftSpeed(delta) {
	matchReadout(matchView);
	setMatchSpeed(matchView.speed + delta);
}

function drawDial() {
	const ctx = $('dialCanvas').getContext('2d');
	const { c, r } = DIAL;
	ctx.setTransform(2, 0, 0, 2, 0, 0);
	ctx.clearRect(0, 0, 200, 200);
	ctx.fillStyle = '#1d2219';
	ctx.beginPath(); ctx.arc(c, c, r + 14, 0, Math.PI * 2); ctx.fill();
	ctx.strokeStyle = controlState.fine ? '#c6e47b' : '#46503e';
	ctx.lineWidth = controlState.fine ? 2 : 1;
	ctx.stroke();
	for (let deg = 0; deg < 360; deg += 5) {
		const major = deg % 45 === 0;
		const inner = r + (major ? 2 : 6);
		const cos = Math.cos(deg * DEG), sin = Math.sin(deg * DEG);
		ctx.strokeStyle = major ? '#8c967f' : '#4a5443';
		ctx.lineWidth = major ? 1.5 : 1;
		ctx.beginPath(); ctx.moveTo(c + cos * inner, c + sin * inner); ctx.lineTo(c + cos * (r + 11), c + sin * (r + 11)); ctx.stroke();
	}
	const x = c + Math.cos(matchView.angle) * r, y = c + Math.sin(matchView.angle) * r;
	ctx.strokeStyle = '#c6e47b';
	ctx.fillStyle = '#c6e47b';
	ctx.lineWidth = 3;
	ctx.lineCap = 'round';
	ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(x, y); ctx.stroke();
	ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
	ctx.fillStyle = '#1d2219';
	ctx.beginPath(); ctx.arc(c, c, 30, 0, Math.PI * 2); ctx.fill();
	ctx.fillStyle = '#e9eadf';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.font = 'bold 15px Arial, Helvetica, sans-serif';
	ctx.fillText((matchView.angle / DEG).toFixed(1) + '°', c, c - 6);
	ctx.fillStyle = '#898e81';
	ctx.font = '10px Arial, Helvetica, sans-serif';
	ctx.fillText(matchView.speed.toFixed(1) + ' px/s', c, c + 10);
	$('dialCanvas').setAttribute('aria-valuenow', (matchView.angle / DEG).toFixed(1));
}

function drawScopeGrid(ctx, size) {
	const { c, r } = SCOPE;
	ctx.fillStyle = '#171b15';
	ctx.fillRect(0, 0, 200, 200);
	ctx.strokeStyle = '#2f362b';
	ctx.lineWidth = 1;
	ctx.beginPath(); ctx.moveTo(c, c - r); ctx.lineTo(c, c + r); ctx.moveTo(c - r, c); ctx.lineTo(c + r, c); ctx.stroke();
	ctx.fillStyle = '#5d6655';
	ctx.font = '9px Arial, Helvetica, sans-serif';
	ctx.textAlign = 'left';
	ctx.textBaseline = 'bottom';
	for (let i = 0; i < SCOPE.rings.length; i++) {
		const radius = scopeRadius(SCOPE.rings[i], size);
		ctx.strokeStyle = SCOPE.rings[i] === LOCK.dist ? '#5f7040' : '#353d30';
		ctx.beginPath(); ctx.arc(c, c, radius, 0, Math.PI * 2); ctx.stroke();
		ctx.fillText(SCOPE.labels[i], c + radius * 0.71 + 2, c - radius * 0.71);
	}
	ctx.strokeStyle = '#46503e';
	ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.stroke();
}

function drawTrail(ctx, size) {
	const s = controlState;
	for (let n = 0; n < s.trailCount; n++) {
		const i = (s.trailHead - 1 - n + TRAIL.length) % TRAIL.length;
		const dx = s.trail[i * 2], dy = s.trail[i * 2 + 1];
		const dist = Math.hypot(dx, dy);
		const radius = dist ? scopeRadius(dist, size) / dist : 0;
		ctx.globalAlpha = 0.5 * (1 - n / TRAIL.length);
		ctx.fillRect(SCOPE.c + dx * radius - 1, SCOPE.c + dy * radius - 1, 2, 2);
	}
	ctx.globalAlpha = 1;
}

function drawScope() {
	const ctx = $('scopeCanvas').getContext('2d');
	const v = matchView;
	const dist = Math.hypot(v.dx, v.dy);
	const radius = scopeRadius(dist, v.size);
	const locked = dist < LOCK.dist;
	ctx.setTransform(2, 0, 0, 2, 0, 0);
	drawScopeGrid(ctx, v.size);
	ctx.fillStyle = locked ? '#daefa0' : '#c6e47b';
	ctx.strokeStyle = locked ? '#daefa0' : '#c6e47b';
	if (controlState.assist === 'distance') {
		ctx.lineWidth = 2.5;
		ctx.beginPath(); ctx.arc(SCOPE.c, SCOPE.c, Math.max(2, radius), 0, Math.PI * 2); ctx.stroke();
		return;
	}
	drawTrail(ctx, v.size);
	const scale = dist ? radius / dist : 0;
	ctx.beginPath(); ctx.arc(SCOPE.c + v.dx * scale, SCOPE.c + v.dy * scale, 6, 0, Math.PI * 2); ctx.fill();
}

function pushTrail(elapsed) {
	const s = controlState;
	s.trailClock += elapsed;
	if (s.trailClock < TRAIL.step) return;
	s.trailClock = 0;
	s.trail[s.trailHead * 2] = matchView.dx;
	s.trail[s.trailHead * 2 + 1] = matchView.dy;
	s.trailHead = (s.trailHead + 1) % TRAIL.length;
	s.trailCount = Math.min(TRAIL.length, s.trailCount + 1);
}

function clearTrail() { controlState.trailCount = 0; }

function statusFor(drift, dist) {
	if (drift < LOCK.drift) return dist < LOCK.dist ? 'locked' : 'matched';
	if (dist < LOCK.dist) return 'hold';
	return drift < LOCK.close ? 'close' : 'drift';
}

function updateMeter(fillId, valueId, fill, value, keyFill, keyValue, digits, unit) {
	const s = controlState;
	const fillQ = Math.round(fill * 400);
	if (fillQ !== s[keyFill]) { s[keyFill] = fillQ; $(fillId).style.transform = 'scaleX(' + fillQ / 400 + ')'; }
	const valueQ = Math.round(value * 10 ** digits);
	if (valueQ !== s[keyValue]) { s[keyValue] = valueQ; $(valueId).textContent = (valueQ / 10 ** digits).toFixed(digits) + unit; }
}

function updateReadouts() {
	const v = matchView;
	const dist = Math.hypot(v.dx, v.dy);
	updateMeter('driftFill', 'driftValue', logFill(v.drift, 0.1, 2 * MATCH_SPEED.max), v.drift, 'driftFillQ', 'driftQ', 2, ' px/s');
	updateMeter('phaseFill', 'phaseValue', logFill(dist, SCOPE.k, v.size * Math.SQRT1_2), dist, 'phaseFillQ', 'phaseQ', 1, ' px');
	const status = statusFor(v.drift, dist);
	if (status === controlState.status) return;
	controlState.status = status;
	$('matchStatus').textContent = STATUS[status][0];
	$('matchStatus').setAttribute('data-state', status);
	$('matchHint').textContent = STATUS[status][1];
}

function syncSpeedControls() {
	const v = matchView;
	const fixed = v.hidden !== 'speed';
	$('speedInput').disabled = fixed;
	$('speedValue').textContent = v.speed.toFixed(1) + (fixed ? ' px/s · fixed' : ' px/s');
	if (document.activeElement !== $('speedInput')) $('speedInput').value = v.speed;
	$('speedSteps').classList.toggle('is-disabled', fixed);
}

function matchControlsFrame(elapsed) {
	const s = controlState;
	matchReadout(matchView);
	if (!app.paused) pushTrail(elapsed);
	if (matchView.angle !== s.drawnAngle || matchView.speed !== s.drawnSpeed || matchView.hidden !== s.drawnHidden) {
		s.drawnAngle = matchView.angle;
		s.drawnSpeed = matchView.speed;
		s.drawnHidden = matchView.hidden;
		drawDial();
		syncSpeedControls();
	}
	drawScope();
	updateReadouts();
}

function redrawControls() {
	controlState.drawnAngle = NaN;
	matchReadout(matchView);
}

function bindDial() {
	const canvas = $('dialCanvas');
	const point = [0, 0];
	let last = NaN;
	// Relative jog instead of jump-to-pointer: grabbing anywhere never loses the current setting,
	// and dragging farther from the centre gives finer angular control.
	function pointerAngle(event) {
		canvasPoint(canvas, event, point);
		const dx = point[0] - DIAL.c, dy = point[1] - DIAL.c;
		return Math.hypot(dx, dy) < 12 ? NaN : Math.atan2(dy, dx);
	}
	canvas.addEventListener('pointerdown', event => { canvas.setPointerCapture(event.pointerId); last = pointerAngle(event); });
	canvas.addEventListener('pointermove', event => {
		if (!canvas.hasPointerCapture(event.pointerId)) return;
		const angle = pointerAngle(event);
		if (!Number.isNaN(angle) && !Number.isNaN(last)) turnDial(Math.atan2(Math.sin(angle - last), Math.cos(angle - last)) * fineGain(event));
		last = angle;
	});
	canvas.addEventListener('wheel', event => { event.preventDefault(); turnDial(Math.sign(event.deltaY) * DEG * fineGain(event)); }, { passive: false });
	canvas.addEventListener('keydown', event => {
		const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[event.key];
		if (!step) return;
		event.preventDefault();
		turnDial(step * DEG * fineGain(event));
	});
}

function nudgeAlong(dx, dy, event) {
	const gain = fineGain(event);
	nudgeMatch(dx * gain, dy * gain);
}

// Radar drags the dot itself through the log-scaled scope; distance-only has no direction to
// show, so the drag nudges phase at the scope's local scale and the ring answers hotter/colder.
function dragScope(moveX, moveY, event) {
	matchReadout(matchView);
	const v = matchView;
	const dist = Math.hypot(v.dx, v.dy);
	const span = scopeSpan(v.size);
	const gain = fineGain(event);
	if (controlState.assist === 'distance') {
		const scale = (SCOPE.k + dist) * span / SCOPE.r * gain;
		nudgeMatch(moveX * scale, moveY * scale);
		return;
	}
	const radius = scopeRadius(dist, v.size);
	const unitX = dist ? v.dx / dist : 0, unitY = dist ? v.dy / dist : 0;
	const px = unitX * radius + moveX * gain, py = unitY * radius + moveY * gain;
	const nextRadius = Math.min(SCOPE.r, Math.hypot(px, py));
	const nextDist = scopeDistance(nextRadius, v.size);
	const scale = nextRadius ? nextDist / Math.hypot(px, py) : 0;
	nudgeMatch(px * scale - v.dx, py * scale - v.dy);
}

function bindScope() {
	const canvas = $('scopeCanvas');
	const point = [0, 0];
	let lastX = 0, lastY = 0;
	canvas.addEventListener('pointerdown', event => {
		canvas.setPointerCapture(event.pointerId);
		canvasPoint(canvas, event, point);
		lastX = point[0]; lastY = point[1];
	});
	canvas.addEventListener('pointermove', event => {
		if (!canvas.hasPointerCapture(event.pointerId)) return;
		canvasPoint(canvas, event, point);
		dragScope(point[0] - lastX, point[1] - lastY, event);
		lastX = point[0]; lastY = point[1];
	});
	canvas.addEventListener('keydown', event => {
		const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
		if (!step) return;
		event.preventDefault();
		nudgeAlong(step[0], step[1], event);
	});
}

function bindSwitch(groupId, key, apply) {
	const buttons = $(groupId).querySelectorAll('button');
	buttons.forEach(button => button.addEventListener('click', () => {
		buttons.forEach(other => other.classList.toggle('active', other === button));
		apply(button.dataset[key]);
	}));
}

function setAssist(assist) {
	controlState.assist = assist;
	clearTrail();
}

function setFine(fine) {
	controlState.fine = fine;
	$('fineToggle').setAttribute('aria-pressed', String(fine));
	$('fineToggle').classList.toggle('active', fine);
	redrawControls();
}

function bindSteps() {
	$('matchPanel').querySelectorAll('[data-turn]').forEach(button => button.addEventListener('click', () => turnDial(Number(button.dataset.turn) * DEG)));
	$('matchPanel').querySelectorAll('[data-speed]').forEach(button => button.addEventListener('click', () => shiftSpeed(Number(button.dataset.speed))));
	$('matchPanel').querySelectorAll('[data-nudge]').forEach(button => button.addEventListener('click', event => {
		const [dx, dy] = button.dataset.nudge.split(',').map(Number);
		nudgeAlong(dx, dy, event);
	}));
	$('speedInput').addEventListener('input', event => setMatchSpeed(Number(event.target.value)));
}

function sceneAction(action) {
	return () => { action(); clearTrail(); redrawControls(); };
}

function initMatchControls() {
	$('matchGenerate').addEventListener('click', sceneAction(generateMatch));
	$('matchSolve').addEventListener('click', sceneAction(solveMatch));
	$('matchRealign').addEventListener('click', sceneAction(realignMatch));
	$('matchSize').addEventListener('change', event => { setMatchSize(Number(event.target.value)); clearTrail(); });
	$('fineToggle').addEventListener('click', () => setFine(!controlState.fine));
	bindSwitch('hiddenSwitch', 'hidden', hidden => { setMatchHidden(hidden); clearTrail(); redrawControls(); });
	bindSwitch('assistSwitch', 'assist', setAssist);
	bindDial();
	bindScope();
	bindSteps();
}
