// owns: phase-match control panel — switchable motion circle, adaptive time, meters, phase scope, assist variants
// edit for: control feel, near-target precision, indicator scales, status hints, hidden/assist switches
const DEG = Math.PI / 180;
const DIAL = { c: 100, r: 78, hub: 10, core: 34, grab: 18 };
const DIAL_MODES = {
	follow: ['Direct follow', 'Points to cursor · Shift = fine glide', 'Polar drag'],
	polar: ['Polar drag', 'Orbits smoothly · holds on stop', 'Direct follow']
};
const SCOPE = { c: 100, r: 88, k: 0.5, rings: [1, 4, 16, 64], labels: ['1px', '4', '16', '64'] };
const TIME_SCALE = { min: 0.05, span: 24 };
const LOCK = { drift: 0.25, dist: 1, close: 3 };
const TRAIL = { length: 90, step: 0.05 };
const AIM_DASH = [3, 3];
const SOLID_DASH = [];
const STATUS = {
	locked: ['LOCKED', 'Locked. The word holds while drift stays at zero.'],
	matched: ['MATCHED', 'Drift is matched but the layers are apart. Drag the scope toward its centre, or press Re-align.'],
	hold: ['HOLD', 'Aligned for now, but still drifting. Fine-tune until drift reads zero.'],
	close: ['CLOSE', 'Close. Hold Shift or toggle Fine ×0.1 to bring drift to zero.'],
	drift: ['DRIFT', 'Aim the motion arrow. Lower drift means closer; then bring the phase back to centre.']
};

const matchView = { angle: 0, speed: 0, drift: 0, dx: 0, dy: 0, size: 256, hidden: 'direction' };
const followTargetScratch = [0, 0];
const dialPointer = { active: false, shift: false, x: 0, y: 0 };
const controlState = {
	dial: 'follow', assist: 'radar', fine: false, autoPrecision: false, adaptiveTime: true,
	drawnAngle: NaN, drawnSpeed: NaN, drawnHidden: '', drawnLocked: false, dialDirty: true,
	driftQ: -1, phaseQ: -1, timeQ: -1, driftFillQ: -1, phaseFillQ: -1, status: '',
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

// Velocity error drives motion gain; floor 0.14 gives ~7x finer rotation near zero without freezing.
function precisionGain(error) { return 0.14 + 0.86 * Math.min(1, Math.max(0, error) / 12) ** 2; }

function motionGain(event) {
	return fineGain(event) * (controlState.autoPrecision ? precisionGain(matchView.drift) : 1);
}

// Cancels the 1/(k + dist) derivative of scopeRadius so the radar mark moves at an even visual pace near centre.
function radarTimeScale(dist) {
	return Math.min(1, Math.max(TIME_SCALE.min, (SCOPE.k + dist) / (SCOPE.k + TIME_SCALE.span)));
}

function matchTimeScale() {
	if (!controlState.adaptiveTime) return 1;
	matchReadout(matchView);
	return radarTimeScale(Math.hypot(matchView.dx, matchView.dy));
}

function moveMotion(dx, dy, event) {
	matchReadout(matchView);
	const gain = motionGain(event);
	setMatchVector(Math.cos(matchView.angle) * matchView.speed + dx * gain,
		Math.sin(matchView.angle) * matchView.speed + dy * gain);
}

function handleDistanceFor(px, py) {
	const max = matchView.hidden === 'speed' ? MATCH_SPEED.max : MATCH_SPEED.fixed;
	const radius = matchView.speed / max * DIAL.r;
	return Math.hypot(px - DIAL.c - Math.cos(matchView.angle) * radius, py - DIAL.c - Math.sin(matchView.angle) * radius);
}

function followAim(px, py, out) {
	const dx = px - DIAL.c, dy = py - DIAL.c;
	const dist = Math.hypot(dx, dy);
	out[0] = dist >= DIAL.hub ? Math.atan2(dy, dx) : matchView.angle;
	out[1] = matchView.hidden === 'speed'
		? Math.min(MATCH_SPEED.max, Math.max(MATCH_SPEED.min, dist / DIAL.r * MATCH_SPEED.max))
		: MATCH_SPEED.fixed;
	return out;
}

function placeFromPoint(px, py) {
	matchReadout(matchView);
	followAim(px, py, followTargetScratch);
	setMatchPolar(followTargetScratch[0], followTargetScratch[1]);
}

// Closest approach of the pointer segment to the hub and the endpoint dot product. One shared scratch
// pair keeps pointer moves allocation-free; the crossing test and the orbit delta both read it.
const polarScratch = [0, 0];
function polarSegment(x0, y0, x1, y1) {
	const dx = x1 - x0, dy = y1 - y0, seg2 = dx * dx + dy * dy;
	const t = seg2 > 0 ? Math.min(1, Math.max(0, -(x0 * dx + y0 * dy) / seg2)) : 0;
	polarScratch[0] = Math.hypot(x0 + dx * t, y0 + dy * t);
	polarScratch[1] = x0 * x1 + y0 * y1;
	return polarScratch;
}

// Polar deltas keep clockwise orbit and radial speed orthogonal even when precision gain < 1. Inside the
// core the orbit angle is unstable, so the arrow follows the pointer's absolute heading instead of holding
// still and rendering reversed on the far side; outside it integrates the angular delta.
function movePolar(prevX, prevY, nextX, nextY, event) {
	matchReadout(matchView);
	const x0 = prevX - DIAL.c, y0 = prevY - DIAL.c;
	const x1 = nextX - DIAL.c, y1 = nextY - DIAL.c;
	const seg = polarSegment(x0, y0, x1, y1);
	if (seg[0] < DIAL.core || seg[1] <= 0) {
		followAim(nextX, nextY, followTargetScratch);
		setMatchPolar(followTargetScratch[0], followTargetScratch[1]);
		return;
	}
	const gain = motionGain(event);
	const dAngle = Math.atan2(x0 * y1 - y0 * x1, seg[1]);
	const dSpeed = (Math.hypot(x1, y1) - Math.hypot(x0, y0)) / DIAL.r * MATCH_SPEED.max;
	setMatchPolar(matchView.angle + dAngle * gain, matchView.speed + dSpeed * gain);
}

// Bounded velocity slew lets the arrow always converge to actual pointer direction without blowing past zero drift.
function stepFollowDial(elapsed) {
	if (controlState.dial !== 'follow' || !dialPointer.active || elapsed <= 0) return;
	matchReadout(matchView);
	followAim(dialPointer.x, dialPointer.y, followTargetScratch);
	const fine = controlState.fine || dialPointer.shift;
	if (!fine && (!controlState.autoPrecision || matchView.drift >= 12)) {
		setMatchPolar(followTargetScratch[0], followTargetScratch[1]);
		return;
	}
	const dAngle = Math.atan2(Math.sin(followTargetScratch[0] - matchView.angle), Math.cos(followTargetScratch[0] - matchView.angle));
	const dSpeed = followTargetScratch[1] - matchView.speed;
	const gap = Math.hypot(matchView.speed * dAngle, dSpeed);
	if (gap < 1e-6) return;
	const slew = controlState.autoPrecision
		? (1.4 + 180 * Math.min(1, Math.max(0, matchView.drift) / 12) ** 2) * (fine ? 0.2 : 1)
		: 2.5 + 0.8 * gap;
	const step = Math.min(1, slew * elapsed / gap);
	setMatchPolar(matchView.angle + dAngle * step, matchView.speed + dSpeed * step);
}

function drawPointerCue(ctx) {
	if (!dialPointer.active) return;
	const { c, r } = DIAL;
	if (controlState.dial === 'polar') {
		const dx = dialPointer.x - c, dy = dialPointer.y - c;
		if (Math.hypot(dx, dy) < DIAL.hub) return;
		const angle = Math.atan2(dy, dx), cos = Math.cos(angle), sin = Math.sin(angle);
		ctx.strokeStyle = '#daefa0';
		ctx.lineWidth = 2;
		ctx.beginPath(); ctx.moveTo(c + cos * (r + 1), c + sin * (r + 1)); ctx.lineTo(c + cos * (r + 13), c + sin * (r + 13)); ctx.stroke();
		return;
	}
	followAim(dialPointer.x, dialPointer.y, followTargetScratch);
	const aimRadius = matchView.hidden === 'speed' ? r * followTargetScratch[1] / MATCH_SPEED.max : r;
	const ax = c + Math.cos(followTargetScratch[0]) * aimRadius;
	const ay = c + Math.sin(followTargetScratch[0]) * aimRadius;
	ctx.strokeStyle = 'rgba(218,239,160,0.42)';
	ctx.lineWidth = 1.5;
	ctx.setLineDash(AIM_DASH);
	ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(ax, ay); ctx.stroke();
	ctx.setLineDash(SOLID_DASH);
	ctx.beginPath(); ctx.arc(ax, ay, 4.5, 0, Math.PI * 2); ctx.stroke();
}

function drawArrow(ctx, c, angle, radius, color) {
	const cos = Math.cos(angle), sin = Math.sin(angle);
	const x = c + cos * radius, y = c + sin * radius;
	ctx.fillStyle = 'rgba(198,228,123,0.14)';
	ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2); ctx.fill();
	ctx.fillStyle = '#8c967f';
	ctx.beginPath(); ctx.arc(c, c, 2.5, 0, Math.PI * 2); ctx.fill();
	ctx.strokeStyle = color;
	ctx.fillStyle = color;
	if (radius > 9) {
		ctx.lineWidth = 3;
		ctx.lineCap = 'round';
		ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(x - cos * 9, y - sin * 9); ctx.stroke();
	}
	ctx.beginPath();
	ctx.moveTo(x, y);
	ctx.lineTo(x - cos * 14 - sin * 6.5, y - sin * 14 + cos * 6.5);
	ctx.lineTo(x - cos * 10.2, y - sin * 10.2);
	ctx.lineTo(x - cos * 14 + sin * 6.5, y - sin * 14 - cos * 6.5);
	ctx.closePath();
	ctx.fill();
}

function drawDial() {
	const canvas = $('dialCanvas');
	const ctx = canvas.getContext('2d');
	const { c, r } = DIAL;
	ctx.setTransform(2, 0, 0, 2, 0, 0);
	ctx.clearRect(0, 0, 200, 200);
	ctx.fillStyle = '#1d2219';
	ctx.beginPath(); ctx.arc(c, c, r + 14, 0, Math.PI * 2); ctx.fill();
	ctx.strokeStyle = controlState.fine ? '#c6e47b' : '#46503e';
	ctx.lineWidth = controlState.fine ? 2 : 1;
	ctx.stroke();
	if (matchView.hidden === 'speed') {
		ctx.strokeStyle = '#2b3226';
		ctx.lineWidth = 1;
		ctx.beginPath(); ctx.arc(c, c, r * MATCH_SPEED.fixed / MATCH_SPEED.max, 0, Math.PI * 2); ctx.stroke();
	}
	for (let deg = 0; deg < 360; deg += 5) {
		const major = deg % 45 === 0;
		const inner = r + (major ? 2 : 6);
		const cos = Math.cos(deg * DEG), sin = Math.sin(deg * DEG);
		ctx.strokeStyle = major ? '#8c967f' : '#4a5443';
		ctx.lineWidth = major ? 1.5 : 1;
		ctx.beginPath(); ctx.moveTo(c + cos * inner, c + sin * inner); ctx.lineTo(c + cos * (r + 11), c + sin * (r + 11)); ctx.stroke();
	}
	drawPointerCue(ctx);
	const radius = matchView.hidden === 'speed' ? r * matchView.speed / MATCH_SPEED.max : r;
	drawArrow(ctx, c, matchView.angle, radius, matchView.drift < LOCK.drift ? '#daefa0' : '#c6e47b');
	const summary = (matchView.angle / DEG).toFixed(1) + '° · ' + matchView.speed.toFixed(2) + ' px/s' + (matchView.hidden === 'direction' ? ' · fixed speed' : '');
	$('motionValue').textContent = summary;
	canvas.setAttribute('aria-label', DIAL_MODES[controlState.dial][0] + ' motion vector: ' + summary + '. Drag or use arrow keys. Shift for fine control.');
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
	const s = controlState;
	const dist = Math.hypot(v.dx, v.dy);
	updateMeter('driftFill', 'driftValue', logFill(v.drift, 0.1, 2 * MATCH_SPEED.max), v.drift, 'driftFillQ', 'driftQ', 2, ' px/s');
	updateMeter('phaseFill', 'phaseValue', logFill(dist, SCOPE.k, v.size * Math.SQRT1_2), dist, 'phaseFillQ', 'phaseQ', 1, ' px');
	const timeQ = Math.round((s.adaptiveTime ? radarTimeScale(dist) : 1) * 100);
	if (timeQ !== s.timeQ) { s.timeQ = timeQ; $('timeValue').textContent = (timeQ / 100).toFixed(2) + '×'; }
	const status = statusFor(v.drift, dist);
	if (status === s.status) return;
	s.status = status;
	$('matchStatus').textContent = STATUS[status][0];
	$('matchStatus').setAttribute('data-state', status);
	$('matchHint').textContent = STATUS[status][1];
}

function matchControlsFrame(elapsed) {
	const s = controlState;
	stepFollowDial(elapsed);
	matchReadout(matchView);
	if (!app.paused) pushTrail(elapsed);
	const locked = matchView.drift < LOCK.drift;
	if (matchView.angle !== s.drawnAngle || matchView.speed !== s.drawnSpeed ||
		matchView.hidden !== s.drawnHidden || locked !== s.drawnLocked || s.dialDirty) {
		s.drawnAngle = matchView.angle;
		s.drawnSpeed = matchView.speed;
		s.drawnHidden = matchView.hidden;
		s.drawnLocked = locked;
		s.dialDirty = false;
		drawDial();
	}
	drawScope();
	updateReadouts();
}

function redrawControls() {
	controlState.drawnAngle = NaN;
	controlState.dialDirty = true;
	matchReadout(matchView);
}

function bindDialKeys(canvas) {
	canvas.addEventListener('keydown', event => {
		const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
		if (!step) return;
		event.preventDefault();
		moveMotion(step[0], step[1], event);
	});
}

function bindDial() {
	const canvas = $('dialCanvas');
	const point = [0, 0];
	canvas.addEventListener('pointerdown', event => {
		if (event.button !== 0) return;
		canvas.setPointerCapture(event.pointerId);
		canvasPoint(canvas, event, point);
		dialPointer.active = true;
		dialPointer.x = point[0]; dialPointer.y = point[1];
		dialPointer.shift = Boolean(event.shiftKey);
		controlState.dialDirty = true;
		matchReadout(matchView);
		// Grabbing the arrow never jumps; clicking elsewhere places it when coarse tracking is active.
		if (!controlState.fine && !dialPointer.shift && handleDistanceFor(point[0], point[1]) > DIAL.grab &&
			(controlState.dial === 'polar' || !controlState.autoPrecision || matchView.drift >= 12)) {
			placeFromPoint(point[0], point[1]);
		}
	});
	canvas.addEventListener('pointermove', event => {
		if (!dialPointer.active || !canvas.hasPointerCapture(event.pointerId)) return;
		canvasPoint(canvas, event, point);
		dialPointer.shift = Boolean(event.shiftKey);
		controlState.dialDirty = true;
		if (controlState.dial === 'polar') {
			movePolar(dialPointer.x, dialPointer.y, point[0], point[1], event);
			dialPointer.x = point[0]; dialPointer.y = point[1];
			return;
		}
		dialPointer.x = point[0]; dialPointer.y = point[1];
		matchReadout(matchView);
		if (!controlState.fine && !dialPointer.shift && (!controlState.autoPrecision || matchView.drift >= 12)) {
			placeFromPoint(point[0], point[1]);
		}
	});
	const release = () => { dialPointer.active = false; dialPointer.shift = false; controlState.dialDirty = true; };
	canvas.addEventListener('pointerup', release);
	canvas.addEventListener('pointercancel', release);
	canvas.addEventListener('lostpointercapture', release);
	bindDialKeys(canvas);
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

function setDialMode(dial) {
	controlState.dial = dial;
	dialPointer.active = dialPointer.shift = false;
	const [title, hint, nextTitle] = DIAL_MODES[dial];
	$('dialModeLabel').textContent = title;
	$('dialHint').textContent = hint;
	$('dialModeSwitch').title = 'Switch to ' + nextTitle;
	$('dialModeSwitch').setAttribute('aria-label', 'Switch motion control to ' + nextTitle);
	redrawControls();
}

function setFine(fine) {
	controlState.fine = fine;
	$('fineToggle').setAttribute('aria-pressed', String(fine));
	$('fineToggle').classList.toggle('active', fine);
	redrawControls();
}

function bindSteps() {
	$('matchPanel').querySelectorAll('[data-nudge]').forEach(button => button.addEventListener('click', event => {
		const [dx, dy] = button.dataset.nudge.split(',').map(Number);
		nudgeAlong(dx, dy, event);
	}));
}

function sceneAction(action) {
	return () => { action(); clearTrail(); redrawControls(); };
}

function initMatchControls() {
	$('matchGenerate').addEventListener('click', sceneAction(generateMatch));
	$('matchSolve').addEventListener('click', sceneAction(solveMatch));
	$('matchRealign').addEventListener('click', sceneAction(realignMatch));
	$('matchSize').addEventListener('change', event => { setMatchSize(Number(event.target.value)); clearTrail(); });
	$('autoPrecision').addEventListener('change', event => { controlState.autoPrecision = event.target.checked; });
	$('adaptiveTime').addEventListener('change', event => { controlState.adaptiveTime = event.target.checked; });
	$('fineToggle').addEventListener('click', () => setFine(!controlState.fine));
	$('dialModeSwitch').addEventListener('click', () => setDialMode(controlState.dial === 'follow' ? 'polar' : 'follow'));
	bindSwitch('hiddenSwitch', 'hidden', hidden => { setMatchHidden(hidden); clearTrail(); redrawControls(); });
	bindSwitch('assistSwitch', 'assist', setAssist);
	bindDial();
	bindScope();
	bindSteps();
	setDialMode(controlState.dial);
}

function captureMatchControls() {
	return {
		dial: controlState.dial, assist: controlState.assist, fine: controlState.fine,
		autoPrecision: controlState.autoPrecision, adaptiveTime: controlState.adaptiveTime
	};
}

function prepareMatchControls(data) {
	sceneObject(data);
	return {
		dial: data.dial === undefined ? 'follow' : sceneChoice(data.dial, ['follow', 'polar']),
		assist: sceneChoice(data.assist, ['radar', 'distance']),
		fine: sceneBoolean(data.fine), autoPrecision: sceneBoolean(data.autoPrecision),
		adaptiveTime: data.adaptiveTime === undefined ? true : sceneBoolean(data.adaptiveTime)
	};
}

function restoreMatchControls(prepared) {
	Object.assign(controlState, prepared);
	controlState.trailHead = controlState.trailClock = 0;
	controlState.timeQ = -1;
	clearTrail();
	$('autoPrecision').checked = prepared.autoPrecision;
	$('adaptiveTime').checked = prepared.adaptiveTime;
	$('assistSwitch').querySelectorAll('button').forEach(button => button.classList.toggle('active', button.dataset.assist === prepared.assist));
	setDialMode(prepared.dial);
	setFine(prepared.fine);
}
