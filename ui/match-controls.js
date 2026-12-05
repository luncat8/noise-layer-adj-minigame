// owns: match instrument cards on the fable widget kit — motion dial, phase scope, meters, adaptive time
// edit for: control feel, near-target precision, indicator scales, status hints, puzzle options

const DEG = Math.PI / 180;
const DIAL = { c: 100, r: 78, hub: 10, core: 34, grab: 18 };
const DIAL_MODES = {
	follow: ["Direct follow", "Points to cursor · Shift = fine glide", "Polar drag"],
	polar: ["Polar drag", "Orbits smoothly · holds on stop", "Direct follow"],
};
const SCOPE = { c: 100, r: 88, k: 0.5, rings: [1, 4, 16, 64], labels: ["1px", "4", "16", "64"] };
const TIME_SCALE = { min: 0.05, span: 24 };
const LOCK = { drift: 0.25, dist: 1, close: 3 };
const TRAIL = { length: 90, step: 0.05 };
const AIM_DASH = [3, 3];
const SOLID_DASH = [];
const STATUS = {
	locked: ["LOCKED", "Locked. The word holds while drift stays at zero."],
	matched: ["MATCHED", "Drift is matched but the layers are apart. Drag the scope toward centre or press Re-align."],
	hold: ["HOLD", "Aligned for now, but still drifting. Fine-tune until drift reads zero."],
	close: ["CLOSE", "Close. Hold Shift or toggle Fine ×0.1 to bring drift to zero."],
	drift: ["DRIFT", "Aim the motion arrow. Lower drift means closer; then bring phase back to centre."],
};

const matchView = { angle: 0, speed: 0, drift: 0, dx: 0, dy: 0, size: 256, hidden: "direction" };
const followTargetScratch = [0, 0];
const polarScratch = [0, 0];
const dialPointer = { active: false, shift: false, x: 0, y: 0 };

const controlState = {
	dial: "follow", assist: "radar", fine: false, autoPrecision: false, adaptiveTime: true,
	drawnAngle: NaN, drawnSpeed: NaN, drawnHidden: "", drawnLocked: false, dialDirty: true,
	driftQ: -1, phaseQ: -1, timeQ: -1, driftFillQ: -1, phaseFillQ: -1, status: "",
	trail: new Float32Array(TRAIL.length * 2), trailHead: 0, trailCount: 0, trailClock: 0,
};

const matchUi = {
	act: null, dialCanvas: null, dialCtx: null, dialModeLabel: null, dialModeSwitch: null,
	fineBtn: null, motionValue: null, dialHint: null, scopeCanvas: null, scopeCtx: null,
	statusBadge: null, matchHint: null, driftFill: null, driftValue: null,
	phaseFill: null, phaseValue: null, timeValue: null,
	hiddenSeg: null, assistSeg: null, sizePick: null, adaptiveCheck: null, precisionCheck: null,
};

// Log scales keep meters responsive across the full range: coarse far away, sharp near alignment.
function logFill(value, k, max) {
	return Math.max(0, 1 - Math.log1p(value / k) / Math.log1p(max / k));
}

function scopeSpan(size) { return Math.log1p((size * Math.SQRT1_2) / SCOPE.k); }
function scopeRadius(dist, size) { return Math.min(SCOPE.r, (SCOPE.r * Math.log1p(dist / SCOPE.k)) / scopeSpan(size)); }
function scopeDistance(radius, size) { return SCOPE.k * Math.expm1((radius / SCOPE.r) * scopeSpan(size)); }
function fineGain(event) { return controlState.fine || (event && event.shiftKey) ? 0.1 : 1; }

function canvasPoint(canvas, event, out) {
	const rect = canvas.getBoundingClientRect();
	if (!rect.width || !rect.height) { out[0] = out[1] = DIAL.c; return out; }
	out[0] = ((event.clientX - rect.left) * 200) / rect.width;
	out[1] = ((event.clientY - rect.top) * 200) / rect.height;
	return out;
}

// Velocity error drives motion gain; floor 0.14 gives ~7x finer rotation near zero without freezing.
function precisionGain(error) { return 0.14 + 0.86 * Math.min(1, Math.max(0, error) / 12) ** 2; }

function motionGain(event) {
	return fineGain(event) * (controlState.autoPrecision ? precisionGain(matchView.drift) : 1);
}

// Cancels the 1/(k + dist) derivative of scopeRadius so the radar mark crosses inner rings at an even pace.
function radarTimeScale(dist) {
	return Math.min(1, Math.max(TIME_SCALE.min, (SCOPE.k + dist) / (SCOPE.k + TIME_SCALE.span)));
}

function matchTimeScale() {
	if (!controlState.adaptiveTime) return 1;
	matchReadout(matchScene, matchView);
	return radarTimeScale(Math.hypot(matchView.dx, matchView.dy));
}

function moveMotion(dx, dy, event) {
	matchReadout(matchScene, matchView);
	const gain = motionGain(event);
	setMatchVector(matchScene, Math.cos(matchView.angle) * matchView.speed + dx * gain, Math.sin(matchView.angle) * matchView.speed + dy * gain);
}

function handleDistanceFor(px, py) {
	const max = matchView.hidden === "speed" ? MATCH_SPEED.max : MATCH_SPEED.fixed;
	const radius = (matchView.speed / max) * DIAL.r;
	return Math.hypot(px - DIAL.c - Math.cos(matchView.angle) * radius, py - DIAL.c - Math.sin(matchView.angle) * radius);
}

function followAim(px, py, out) {
	const dx = px - DIAL.c, dy = py - DIAL.c;
	const dist = Math.hypot(dx, dy);
	out[0] = dist >= DIAL.hub ? Math.atan2(dy, dx) : matchView.angle;
	out[1] = matchView.hidden === "speed"
		? Math.min(MATCH_SPEED.max, Math.max(MATCH_SPEED.min, (dist / DIAL.r) * MATCH_SPEED.max))
		: MATCH_SPEED.fixed;
	return out;
}

function placeFromPoint(px, py) {
	matchReadout(matchScene, matchView);
	followAim(px, py, followTargetScratch);
	setMatchPolar(matchScene, followTargetScratch[0], followTargetScratch[1]);
}

function polarSegment(x0, y0, x1, y1) {
	const dx = x1 - x0, dy = y1 - y0, seg2 = dx * dx + dy * dy;
	const t = seg2 > 0 ? Math.min(1, Math.max(0, -(x0 * dx + y0 * dy) / seg2)) : 0;
	polarScratch[0] = Math.hypot(x0 + dx * t, y0 + dy * t);
	polarScratch[1] = x0 * x1 + y0 * y1;
	return polarScratch;
}

// Polar deltas keep orbit and speed orthogonal; inside the unstable core, follow absolute heading so crossing centre never flips.
function movePolar(prevX, prevY, nextX, nextY, event) {
	matchReadout(matchScene, matchView);
	const x0 = prevX - DIAL.c, y0 = prevY - DIAL.c;
	const x1 = nextX - DIAL.c, y1 = nextY - DIAL.c;
	const seg = polarSegment(x0, y0, x1, y1);
	if (seg[0] < DIAL.core || seg[1] <= 0) {
		followAim(nextX, nextY, followTargetScratch);
		setMatchPolar(matchScene, followTargetScratch[0], followTargetScratch[1]);
		return;
	}
	const gain = motionGain(event);
	const dAngle = Math.atan2(x0 * y1 - y0 * x1, seg[1]);
	const dSpeed = ((Math.hypot(x1, y1) - Math.hypot(x0, y0)) / DIAL.r) * MATCH_SPEED.max;
	setMatchPolar(matchScene, matchView.angle + dAngle * gain, matchView.speed + dSpeed * gain);
}

// Bounded velocity slew converges toward pointer aim without overshooting zero drift.
function stepFollowDial(elapsed) {
	if (controlState.dial !== "follow" || !dialPointer.active || elapsed <= 0) return;
	matchReadout(matchScene, matchView);
	followAim(dialPointer.x, dialPointer.y, followTargetScratch);
	const fine = controlState.fine || dialPointer.shift;
	if (!fine && (!controlState.autoPrecision || matchView.drift >= 12)) {
		setMatchPolar(matchScene, followTargetScratch[0], followTargetScratch[1]);
		return;
	}
	const dAngle = Math.atan2(Math.sin(followTargetScratch[0] - matchView.angle), Math.cos(followTargetScratch[0] - matchView.angle));
	const dSpeed = followTargetScratch[1] - matchView.speed;
	const gap = Math.hypot(matchView.speed * dAngle, dSpeed);
	if (gap < 1e-6) return;
	const slew = controlState.autoPrecision
		? (1.4 + 180 * Math.min(1, Math.max(0, matchView.drift) / 12) ** 2) * (fine ? 0.2 : 1)
		: 2.5 + 0.8 * gap;
	const k = Math.min(1, (slew * elapsed) / gap);
	setMatchPolar(matchScene, matchView.angle + dAngle * k, matchView.speed + dSpeed * k);
}

function drawPointerCue(ctx) {
	if (!dialPointer.active) return;
	const { c, r } = DIAL;
	if (controlState.dial === "polar") {
		const dx = dialPointer.x - c, dy = dialPointer.y - c;
		if (Math.hypot(dx, dy) < DIAL.hub) return;
		const angle = Math.atan2(dy, dx), cos = Math.cos(angle), sin = Math.sin(angle);
		ctx.strokeStyle = "#5fe0c3";
		ctx.lineWidth = 2;
		ctx.beginPath(); ctx.moveTo(c + cos * (r + 1), c + sin * (r + 1)); ctx.lineTo(c + cos * (r + 13), c + sin * (r + 13)); ctx.stroke();
		return;
	}
	followAim(dialPointer.x, dialPointer.y, followTargetScratch);
	const aimRadius = matchView.hidden === "speed" ? (r * followTargetScratch[1]) / MATCH_SPEED.max : r;
	const ax = c + Math.cos(followTargetScratch[0]) * aimRadius;
	const ay = c + Math.sin(followTargetScratch[0]) * aimRadius;
	ctx.strokeStyle = "rgba(95,224,195,0.45)";
	ctx.lineWidth = 1.5;
	ctx.setLineDash(AIM_DASH);
	ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(ax, ay); ctx.stroke();
	ctx.setLineDash(SOLID_DASH);
	ctx.beginPath(); ctx.arc(ax, ay, 4.5, 0, Math.PI * 2); ctx.stroke();
}

function drawArrow(ctx, c, angle, radius, color) {
	const cos = Math.cos(angle), sin = Math.sin(angle);
	const x = c + cos * radius, y = c + sin * radius;
	ctx.fillStyle = "rgba(95,224,195,0.16)";
	ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2); ctx.fill();
	ctx.fillStyle = "rgba(255,255,255,0.45)";
	ctx.beginPath(); ctx.arc(c, c, 2.5, 0, Math.PI * 2); ctx.fill();
	ctx.strokeStyle = color;
	ctx.fillStyle = color;
	if (radius > 9) {
		ctx.lineWidth = 2.5;
		ctx.lineCap = "round";
		ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(x - cos * 9, y - sin * 9); ctx.stroke();
	}
	ctx.beginPath();
	ctx.moveTo(x, y);
	ctx.lineTo(x - cos * 13 - sin * 6, y - sin * 13 + cos * 6);
	ctx.lineTo(x - cos * 9.5, y - sin * 9.5);
	ctx.lineTo(x - cos * 13 + sin * 6, y - sin * 13 - cos * 6);
	ctx.closePath();
	ctx.fill();
}

function drawDial() {
	const ctx = matchUi.dialCtx;
	if (!ctx) return;
	const { c, r } = DIAL;
	ctx.setTransform(2, 0, 0, 2, 0, 0);
	ctx.clearRect(0, 0, 200, 200);
	ctx.fillStyle = "rgba(0,0,0,0.28)";
	ctx.beginPath(); ctx.arc(c, c, r + 14, 0, Math.PI * 2); ctx.fill();
	ctx.strokeStyle = controlState.fine ? "#5fe0c3" : "rgba(255,255,255,0.18)";
	ctx.lineWidth = controlState.fine ? 2 : 1;
	ctx.stroke();
	if (matchView.hidden === "speed") {
		ctx.strokeStyle = "rgba(255,255,255,0.1)";
		ctx.lineWidth = 1;
		ctx.beginPath(); ctx.arc(c, c, (r * MATCH_SPEED.fixed) / MATCH_SPEED.max, 0, Math.PI * 2); ctx.stroke();
	}
	for (let deg = 0; deg < 360; deg += 5) {
		const major = deg % 45 === 0;
		const inner = r + (major ? 2 : 6);
		const cos = Math.cos(deg * DEG), sin = Math.sin(deg * DEG);
		ctx.strokeStyle = major ? "rgba(255,255,255,0.42)" : "rgba(255,255,255,0.14)";
		ctx.lineWidth = major ? 1.4 : 1;
		ctx.beginPath(); ctx.moveTo(c + cos * inner, c + sin * inner); ctx.lineTo(c + cos * (r + 11), c + sin * (r + 11)); ctx.stroke();
	}
	drawPointerCue(ctx);
	const radius = matchView.hidden === "speed" ? (r * matchView.speed) / MATCH_SPEED.max : r;
	drawArrow(ctx, c, matchView.angle, radius, matchView.drift < LOCK.drift ? "#5fe0c3" : "#72b0ff");
	const summary = (matchView.angle / DEG).toFixed(1) + "° · " + matchView.speed.toFixed(2) + " px/s" + (matchView.hidden === "direction" ? " · fixed" : "");
	matchUi.motionValue.textContent = summary;
	matchUi.dialCanvas.setAttribute("aria-label", DIAL_MODES[controlState.dial][0] + " motion vector: " + summary + ". Drag or use arrow keys. Shift for fine control.");
}

function drawScopeGrid(ctx, size) {
	const { c, r } = SCOPE;
	ctx.clearRect(0, 0, 200, 200);
	ctx.fillStyle = "rgba(0,0,0,0.28)";
	ctx.beginPath(); ctx.arc(c, c, r + 4, 0, Math.PI * 2); ctx.fill();
	ctx.strokeStyle = "rgba(255,255,255,0.08)";
	ctx.lineWidth = 1;
	ctx.beginPath(); ctx.moveTo(c, c - r); ctx.lineTo(c, c + r); ctx.moveTo(c - r, c); ctx.lineTo(c + r, c); ctx.stroke();
	ctx.fillStyle = "rgba(255,255,255,0.38)";
	ctx.font = "9px ui-sans-serif, system-ui, sans-serif";
	ctx.textAlign = "left";
	ctx.textBaseline = "bottom";
	for (let i = 0; i < SCOPE.rings.length; i++) {
		const radius = scopeRadius(SCOPE.rings[i], size);
		ctx.strokeStyle = SCOPE.rings[i] === LOCK.dist ? "rgba(95,224,195,0.4)" : "rgba(255,255,255,0.12)";
		ctx.beginPath(); ctx.arc(c, c, radius, 0, Math.PI * 2); ctx.stroke();
		ctx.fillText(SCOPE.labels[i], c + radius * 0.71 + 2, c - radius * 0.71);
	}
	ctx.strokeStyle = "rgba(255,255,255,0.2)";
	ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.stroke();
}

function drawTrail(ctx, size) {
	const s = controlState;
	for (let n = 0; n < s.trailCount; n++) {
		const i = (s.trailHead - 1 - n + TRAIL.length) % TRAIL.length;
		const dx = s.trail[i * 2], dy = s.trail[i * 2 + 1];
		const dist = Math.hypot(dx, dy);
		const radius = dist ? scopeRadius(dist, size) / dist : 0;
		ctx.globalAlpha = 0.55 * (1 - n / TRAIL.length);
		ctx.fillRect(SCOPE.c + dx * radius - 1, SCOPE.c + dy * radius - 1, 2, 2);
	}
	ctx.globalAlpha = 1;
}

function drawScope() {
	const ctx = matchUi.scopeCtx;
	if (!ctx) return;
	const v = matchView;
	const dist = Math.hypot(v.dx, v.dy);
	const radius = scopeRadius(dist, v.size);
	const col = dist < LOCK.dist ? "#5fe0c3" : "#72b0ff";
	ctx.setTransform(2, 0, 0, 2, 0, 0);
	drawScopeGrid(ctx, v.size);
	ctx.fillStyle = col;
	ctx.strokeStyle = col;
	if (controlState.assist === "distance") {
		ctx.lineWidth = 2.2;
		ctx.beginPath(); ctx.arc(SCOPE.c, SCOPE.c, Math.max(2, radius), 0, Math.PI * 2); ctx.stroke();
		return;
	}
	drawTrail(ctx, v.size);
	const scale = dist ? radius / dist : 0;
	ctx.beginPath(); ctx.arc(SCOPE.c + v.dx * scale, SCOPE.c + v.dy * scale, 5.5, 0, Math.PI * 2); ctx.fill();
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
	if (drift < LOCK.drift) return dist < LOCK.dist ? "locked" : "matched";
	if (dist < LOCK.dist) return "hold";
	return drift < LOCK.close ? "close" : "drift";
}

function updateMeter(fillEl, valueEl, fill, value, keyFill, keyValue, digits, unit) {
	const s = controlState;
	const fillQ = Math.round(fill * 400);
	if (fillQ !== s[keyFill]) { s[keyFill] = fillQ; fillEl.style.width = (fillQ / 4) + "%"; }
	const valueQ = Math.round(value * 10 ** digits);
	if (valueQ !== s[keyValue]) { s[keyValue] = valueQ; valueEl.textContent = (valueQ / 10 ** digits).toFixed(digits) + unit; }
}

function updateReadouts() {
	if (!matchUi.driftFill) return;
	const v = matchView, s = controlState;
	const dist = Math.hypot(v.dx, v.dy);
	updateMeter(matchUi.driftFill, matchUi.driftValue, logFill(v.drift, 0.1, 2 * MATCH_SPEED.max), v.drift, "driftFillQ", "driftQ", 2, " px/s");
	updateMeter(matchUi.phaseFill, matchUi.phaseValue, logFill(dist, SCOPE.k, v.size * Math.SQRT1_2), dist, "phaseFillQ", "phaseQ", 1, " px");
	const timeQ = Math.round((s.adaptiveTime ? radarTimeScale(dist) : 1) * 100);
	if (timeQ !== s.timeQ) { s.timeQ = timeQ; matchUi.timeValue.textContent = (timeQ / 100).toFixed(2) + "×"; }
	const status = statusFor(v.drift, dist);
	if (status === s.status) return;
	s.status = status;
	matchUi.statusBadge.textContent = STATUS[status][0];
	matchUi.statusBadge.dataset.state = status;
	matchUi.matchHint.textContent = STATUS[status][1];
}

function matchControlsFrame(elapsed, paused) {
	const s = controlState;
	stepFollowDial(elapsed);
	matchReadout(matchScene, matchView);
	if (!paused) pushTrail(elapsed * (s.adaptiveTime ? radarTimeScale(Math.hypot(matchView.dx, matchView.dy)) : 1));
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
	matchReadout(matchScene, matchView);
}

function bindDial(canvas) {
	const point = [0, 0];
	canvas.addEventListener("pointerdown", (event) => {
		if (event.button !== 0) return;
		canvas.setPointerCapture(event.pointerId);
		canvasPoint(canvas, event, point);
		dialPointer.active = true;
		dialPointer.x = point[0];
		dialPointer.y = point[1];
		dialPointer.shift = Boolean(event.shiftKey);
		controlState.dialDirty = true;
		matchReadout(matchScene, matchView);
		if (!controlState.fine && !dialPointer.shift && handleDistanceFor(point[0], point[1]) > DIAL.grab &&
			(controlState.dial === "polar" || !controlState.autoPrecision || matchView.drift >= 12)) {
			placeFromPoint(point[0], point[1]);
		}
	});
	canvas.addEventListener("pointermove", (event) => {
		if (!dialPointer.active || !canvas.hasPointerCapture(event.pointerId)) return;
		canvasPoint(canvas, event, point);
		dialPointer.shift = Boolean(event.shiftKey);
		controlState.dialDirty = true;
		if (controlState.dial === "polar") {
			movePolar(dialPointer.x, dialPointer.y, point[0], point[1], event);
			dialPointer.x = point[0];
			dialPointer.y = point[1];
			return;
		}
		dialPointer.x = point[0];
		dialPointer.y = point[1];
		matchReadout(matchScene, matchView);
		if (!controlState.fine && !dialPointer.shift && (!controlState.autoPrecision || matchView.drift >= 12)) {
			placeFromPoint(point[0], point[1]);
		}
	});
	const release = () => { dialPointer.active = false; dialPointer.shift = false; controlState.dialDirty = true; };
	canvas.addEventListener("pointerup", release);
	canvas.addEventListener("pointercancel", release);
	canvas.addEventListener("lostpointercapture", release);
	canvas.addEventListener("keydown", (event) => {
		const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
		if (!step) return;
		event.preventDefault();
		moveMotion(step[0], step[1], event);
	});
}

// Radar drags the dot itself through log space; distance-only nudges at local scale so the ring answers hotter/colder.
function dragScope(moveX, moveY, event) {
	matchReadout(matchScene, matchView);
	const v = matchView;
	const dist = Math.hypot(v.dx, v.dy);
	const span = scopeSpan(v.size);
	const gain = fineGain(event);
	if (controlState.assist === "distance") {
		const scale = (((SCOPE.k + dist) * span) / SCOPE.r) * gain;
		applyNudge(matchScene, moveX * scale, moveY * scale);
		return;
	}
	const radius = scopeRadius(dist, v.size);
	const unitX = dist ? v.dx / dist : 0, unitY = dist ? v.dy / dist : 0;
	const px = unitX * radius + moveX * gain, py = unitY * radius + moveY * gain;
	const hypot = Math.hypot(px, py);
	const nextRadius = Math.min(SCOPE.r, hypot);
	const scale = nextRadius ? scopeDistance(nextRadius, v.size) / hypot : 0;
	applyNudge(matchScene, px * scale - v.dx, py * scale - v.dy);
}

function nudgeAlong(dx, dy, event) {
	const gain = fineGain(event);
	applyNudge(matchScene, dx * gain, dy * gain);
}

function bindScope(canvas) {
	const point = [0, 0];
	let lastX = 0, lastY = 0;
	canvas.addEventListener("pointerdown", (event) => {
		canvas.setPointerCapture(event.pointerId);
		canvasPoint(canvas, event, point);
		lastX = point[0];
		lastY = point[1];
	});
	canvas.addEventListener("pointermove", (event) => {
		if (!canvas.hasPointerCapture(event.pointerId)) return;
		canvasPoint(canvas, event, point);
		dragScope(point[0] - lastX, point[1] - lastY, event);
		lastX = point[0];
		lastY = point[1];
	});
	canvas.addEventListener("keydown", (event) => {
		const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
		if (!step) return;
		event.preventDefault();
		nudgeAlong(step[0], step[1], event);
	});
}

function setAssist(assist) {
	controlState.assist = assist;
	clearTrail();
	if (matchUi.assistSeg) matchUi.assistSeg.refresh();
}

function setDialMode(dial) {
	controlState.dial = dial;
	dialPointer.active = dialPointer.shift = false;
	if (matchUi.dialModeLabel) {
		const [title, hint, nextTitle] = DIAL_MODES[dial];
		matchUi.dialModeLabel.textContent = title;
		matchUi.dialHint.textContent = hint;
		matchUi.dialModeSwitch.title = "Switch to " + nextTitle;
		matchUi.dialModeSwitch.setAttribute("aria-label", "Switch motion control to " + nextTitle);
	}
	redrawControls();
}

function setFine(fine) {
	controlState.fine = fine;
	if (matchUi.fineBtn) {
		matchUi.fineBtn.setAttribute("aria-pressed", String(fine));
		matchUi.fineBtn.classList.toggle("on", fine);
	}
	redrawControls();
}

function makeMeterBlock(labelText) {
	const wrap = elt("div", "meter-block");
	const head = elt("div", "compass-row");
	const val = elt("span", "tabular", "0");
	head.append(elt("span", "dim", labelText), val);
	const bar = elt("div", "lock-bar meter-bar");
	const fill = elt("div", "lock-fill meter-fill");
	bar.append(fill);
	wrap.append(head, bar);
	return { el: wrap, fill, val };
}

function makeHiCanvas(cls) {
	const c = document.createElement("canvas");
	c.width = c.height = 400;
	c.className = cls;
	c.tabIndex = 0;
	return c;
}

function makeSegRow(labelText, cfg) {
	const row = elt("div", "row");
	const seg = makeSeg(cfg);
	row.append(elt("span", "row-label", labelText), seg.el);
	return { row, seg };
}

function initMatchControls(dialHost, panelHost, act) {
	matchUi.act = act;
	dialHost.innerHTML = panelHost.innerHTML = "";
	const dialHead = elt("div", "dial-head"), dialBtns = elt("span", "dial-btns");
	matchUi.dialModeLabel = elt("span", "dial-title", "Direct follow");
	matchUi.dialModeSwitch = makeBtn({ text: "⇄", title: "Switch to Polar drag", onClick: () => setDialMode(controlState.dial === "follow" ? "polar" : "follow") });
	matchUi.fineBtn = makeBtn({ text: "Fine ×0.1", title: "Fine control: 10× slower motion, scope and nudges. Shift does the same while held.", onClick: () => setFine(!controlState.fine) });
	matchUi.fineBtn.setAttribute("aria-pressed", "false");
	dialBtns.append(matchUi.dialModeSwitch, matchUi.fineBtn);
	dialHead.append(matchUi.dialModeLabel, dialBtns);

	const dc = makeHiCanvas("wheel-canvas");
	dc.setAttribute("role", "group");
	matchUi.dialCanvas = dc; matchUi.dialCtx = dc.getContext("2d");
	bindDial(dc);
	const dialFoot = elt("div", "compass-foot");
	matchUi.motionValue = elt("div", "compass-row tabular", "");
	matchUi.dialHint = elt("p", "compass-note", DIAL_MODES.follow[1]);
	dialFoot.append(matchUi.motionValue, matchUi.dialHint);
	dialHost.append(dialHead, dc, dialFoot);

	const head = elt("div", "panel-head");
	matchUi.statusBadge = elt("span", "status-pill", "DRIFT");
	matchUi.statusBadge.dataset.state = "drift";
	head.append(elt("span", "up", "Phase match"), matchUi.statusBadge);
	panelHost.append(head);

	const sigGrp = makeGroup("Signals"), driftM = makeMeterBlock("Drift"), phaseM = makeMeterBlock("Phase");
	matchUi.driftFill = driftM.fill; matchUi.driftValue = driftM.val;
	matchUi.phaseFill = phaseM.fill; matchUi.phaseValue = phaseM.val;
	const paceRow = elt("div", "compass-row");
	matchUi.timeValue = elt("span", "tabular", "1.00×");
	paceRow.append(elt("span", "dim", "Time pace"), matchUi.timeValue);
	matchUi.matchHint = elt("p", "compass-note", STATUS.drift[1]);
	sigGrp.body.append(driftM.el, phaseM.el, paceRow, matchUi.matchHint);

	const scopeGrp = makeGroup("Phase scope"), sc = makeHiCanvas("scope-canvas");
	sc.setAttribute("role", "img");
	sc.setAttribute("aria-label", "Phase scope: centre means aligned. Drag or use arrow keys to nudge.");
	matchUi.scopeCanvas = sc; matchUi.scopeCtx = sc.getContext("2d");
	bindScope(sc);
	const nudgeRow = elt("div", "tool-row");
	for (const [txt, dx, dy, tip] of [["←", -1, 0, "Nudge left"], ["↑", 0, -1, "Nudge up"], ["↓", 0, 1, "Nudge down"], ["→", 1, 0, "Nudge right"]]) {
		nudgeRow.append(makeBtn({ text: txt, title: tip, onClick: (e) => nudgeAlong(dx, dy, e) }));
	}
	nudgeRow.append(makeBtn({ text: "Re-align", title: "Drop displacement, keep velocity", onClick: () => act.realign() }));
	scopeGrp.body.append(sc, nudgeRow);

	const puzGrp = makeGroup("Puzzle");
	const hidden = makeSegRow("Hidden", {
		options: [{ value: "direction", label: "Direction" }, { value: "speed", label: "Dir + speed" }],
		get: () => matchScene.hidden,
		onChange: (v) => { act.setHidden(v); matchUi.hiddenSeg.refresh(); clearTrail(); redrawControls(); },
	});
	const assist = makeSegRow("Assist", {
		options: [{ value: "radar", label: "Radar" }, { value: "distance", label: "Distance" }],
		get: () => controlState.assist,
		onChange: (v) => setAssist(v),
	});
	matchUi.hiddenSeg = hidden.seg; matchUi.assistSeg = assist.seg;
	matchUi.sizePick = makePick({ label: "Tile", options: ["128", "256", "512"], value: String(matchScene.size), onChange: (v) => { act.setSize(Number(v)); clearTrail(); redrawControls(); } });
	matchUi.adaptiveCheck = makeCheck({ label: "Adaptive time", title: "Slows simulation time near alignment so the radar mark moves at an even pace.", checked: controlState.adaptiveTime, onChange: (v) => (controlState.adaptiveTime = v) });
	matchUi.precisionCheck = makeCheck({ label: "Auto precision", title: "Slows motion adjustments as drift approaches zero.", checked: controlState.autoPrecision, onChange: (v) => (controlState.autoPrecision = v) });
	puzGrp.body.append(hidden.row, assist.row, matchUi.sizePick.el, matchUi.adaptiveCheck.el, matchUi.precisionCheck.el);
	panelHost.append(sigGrp.el, scopeGrp.el, puzGrp.el);
	setDialMode(controlState.dial);
	setFine(controlState.fine);
}

function syncMatchControls() {
	clearTrail();
	controlState.status = "";
	controlState.timeQ = controlState.driftQ = controlState.phaseQ = controlState.driftFillQ = controlState.phaseFillQ = -1;
	if (matchUi.hiddenSeg) matchUi.hiddenSeg.refresh();
	if (matchUi.assistSeg) matchUi.assistSeg.refresh();
	if (matchUi.sizePick) matchUi.sizePick.select.value = String(matchScene.size);
	if (matchUi.adaptiveCheck) matchUi.adaptiveCheck.input.checked = controlState.adaptiveTime;
	if (matchUi.precisionCheck) matchUi.precisionCheck.input.checked = controlState.autoPrecision;
	setDialMode(controlState.dial);
	setFine(controlState.fine);
}

function captureMatchControls() {
	return {
		dial: controlState.dial, assist: controlState.assist, fine: controlState.fine,
		autoPrecision: controlState.autoPrecision, adaptiveTime: controlState.adaptiveTime,
	};
}

function restoreMatchControls(prepared) {
	Object.assign(controlState, prepared);
	controlState.trailHead = controlState.trailClock = 0;
	syncMatchControls();
}

if (typeof module !== "undefined")
	module.exports = {
		DIAL, SCOPE, controlState, matchView, matchUi,
		precisionGain, radarTimeScale, matchTimeScale, stepFollowDial, movePolar, drawPointerCue,
		setDialMode, setFine, setAssist, clearTrail, redrawControls,
		initMatchControls, syncMatchControls, matchControlsFrame, captureMatchControls, restoreMatchControls,
	};
