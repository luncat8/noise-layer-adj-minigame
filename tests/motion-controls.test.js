// owns: Match motion control (Direct follow & Polar drag), defaults and adaptive time regression tests
// edit for: direct-follow pursuit, polar drag centre-crossing, mode switch, adaptive radar time and keyboard precision
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function makeEl() {
	const listeners = {};
	const attrs = {};
	return {
		listeners, attrs, textContent: '', title: '', checked: false,
		classList: { toggle() {} },
		addEventListener(name, handler) { listeners[name] = handler; },
		setAttribute(name, value) { attrs[name] = value; }
	};
}

function makeCtx(moves) {
	const noop = () => {};
	return {
		setTransform: noop, clearRect: noop, beginPath: noop, closePath: noop,
		arc: noop, fill: noop, stroke: noop, lineTo: noop, setLineDash: noop,
		fillRect: noop, fillText: noop,
		moveTo(x, y) { moves.push([x, y]); }
	};
}

function makeCanvas() {
	const base = makeEl();
	const moves = [];
	const ctx = makeCtx(moves);
	let captured = false;
	return {
		...base,
		moves,
		getContext() { return ctx; },
		getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 200 }; },
		setPointerCapture() { captured = true; },
		hasPointerCapture() { return captured; },
		fire(name, x, y, extra = {}) {
			if (name === 'pointerup' || name === 'pointercancel') captured = false;
			base.listeners[name]({ clientX: x, clientY: y, button: 0, pointerId: 1, ...extra });
		}
	};
}

function controls() {
	const els = {
		dialCanvas: makeCanvas(),
		dialModeLabel: makeEl(),
		dialHint: makeEl(),
		dialModeSwitch: makeEl()
	};
	const sandbox = { $, Math, app: { paused: false } };
	function $(id) {
		assert.ok(id in els, 'unexpected id: ' + id);
		return els[id];
	}
	vm.createContext(sandbox);
	for (const file of ['match.js', 'match-controls.js']) vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox);
	vm.runInContext("matchScene.hidden = 'speed'; matchScene.angle = 0; matchScene.speed = 40; matchScene.target = [40, 0]; applyVelocity(matchScene);", sandbox);
	sandbox.bindDial();
	els.dialModeSwitch.addEventListener('click', () => sandbox.setDialMode(sandbox.runDial()));
	sandbox.runDial = () => vm.runInContext("controlState.dial === 'follow' ? 'polar' : 'follow'", sandbox);
	sandbox.setDialMode('follow');
	return {
		els,
		run: code => vm.runInContext(code, sandbox),
		fire: (name, x, y, extra) => els.dialCanvas.fire(name, x, y, extra),
		toggleMode: () => els.dialModeSwitch.listeners.click()
	};
}

test('defaults enable Adaptive time, disable Auto precision, use Direct follow, and switch via symbol button', () => {
	const c = controls();
	assert.equal(c.run('controlState.autoPrecision'), false);
	assert.equal(c.run('controlState.adaptiveTime'), true);
	assert.equal(c.run('controlState.dial'), 'follow');
	assert.equal(c.els.dialModeLabel.textContent, 'Direct follow');
	c.toggleMode();
	assert.equal(c.run('controlState.dial'), 'polar');
	assert.equal(c.els.dialModeLabel.textContent, 'Polar drag');
	assert.match(c.els.dialModeSwitch.title, /Direct follow/);
	c.toggleMode();
	assert.equal(c.run('controlState.dial'), 'follow');

	const html = fs.readFileSync('index.html', 'utf8');
	assert.match(html, /<input id="autoPrecision" type="checkbox">/);
	assert.match(html, /<input id="adaptiveTime" type="checkbox" checked>/);
	assert.match(html, /id="dialModeSwitch"[^>]*>⇄<\/button>/);
	assert.doesNotMatch(html, /followCanvas/);
});

test('one vector controls angle and speed, clamps length, and retains direction at centre', () => {
	const c = controls();
	c.run('setMatchVector(0, 30)');
	assert.equal(c.run('matchScene.speed'), 30);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
	c.run('setMatchVector(0, 100)');
	assert.equal(c.run('matchScene.speed'), 70);
	c.run('setMatchVector(0, 0)');
	assert.equal(c.run('matchScene.speed'), 10);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
	c.run("matchScene.hidden = 'direction'; setMatchVector(-10, 0)");
	assert.equal(c.run('matchScene.speed'), 40);
	assert.equal(c.run('matchScene.angle'), Math.PI);
});

test('Polar drag places on click away, never jumps on grab, and tracks true pointer angle across chords', () => {
	const c = controls();
	c.run("setDialMode('polar')");
	c.fire('pointerdown', 100, 139);
	assert.equal(c.run('matchScene.speed'), 35);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
	c.fire('pointerup', 100, 139);
	const before = c.run('matchScene.angle');
	c.fire('pointerdown', 102, 139);
	assert.equal(c.run('matchScene.angle'), before);
	c.fire('pointerup', 102, 139);

	c.run("matchScene.hidden = 'direction'; setMatchPolar(0, 40)");
	c.fire('pointerdown', 178, 100);
	for (let step = 1; step <= 40; step++) {
		c.fire('pointermove', 178 - 78 * step / 40, 100 + 78 * step / 40);
	}
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
});

test('Polar drag follows the pointer heading across the centre, grazes gently, and still preserves 360 orbits', () => {
	const c = controls();
	c.run("setDialMode('polar'); matchScene.hidden = 'direction'; setMatchPolar(0, 40)");
	c.fire('pointerdown', 178, 100);
	c.fire('pointermove', 60, 100);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI) < 1e-9, 'expected arrow to follow left, got ' + c.run('matchScene.angle'));
	c.fire('pointerup', 60, 100);

	c.fire('pointerdown', 178, 100);
	for (let step = 1; step <= 9; step++) {
		c.fire('pointermove', 178 - 156 * step / 9, 100);
	}
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI) < 1e-9, 'expected arrow to follow left, got ' + c.run('matchScene.angle'));
	c.fire('pointerup', 22, 100);

	c.run('setMatchPolar(0, 40)');
	c.fire('pointerdown', 178, 106);
	for (let step = 1; step <= 15; step++) {
		c.fire('pointermove', 178 - 156 * step / 15, 106);
	}
	const grazeTarget = Math.atan2(6, -78);
	assert.ok(Math.abs(c.run('matchScene.angle') - grazeTarget) < 1e-9, 'expected graze to follow pointer, got ' + c.run('matchScene.angle'));
	c.fire('pointerup', 22, 106);

	c.run('setMatchPolar(0, 40)');
	c.fire('pointerdown', 99, 100);
	assert.equal(c.run('matchScene.angle'), 0);
	c.fire('pointerup', 99, 100);

	c.run('setMatchPolar(0, 40)');
	c.fire('pointerdown', 160, 100);
	for (let step = 1; step <= 48; step++) {
		const a = 2 * Math.PI * step / 48;
		c.fire('pointermove', 100 + 60 * Math.cos(a), 100 + 60 * Math.sin(a));
	}
	const fullOrbitErr = c.run('Math.min(matchScene.angle, Math.PI * 2 - matchScene.angle)');
	assert.ok(fullOrbitErr < 1e-10, 'expected full orbit, got ' + fullOrbitErr);
});

test('Polar drag cue stays on the arrow heading when the pointer crosses centre', () => {
	const c = controls();
	c.run("setDialMode('polar'); matchScene.hidden = 'direction'; setMatchPolar(0, 40)");
	c.fire('pointerdown', 178, 100);
	c.fire('pointermove', 60, 100);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI) < 1e-9);
	c.els.dialCanvas.moves.length = 0;
	c.run("matchReadout(matchView); drawPointerCue($('dialCanvas').getContext('2d'))");
	const [x, y] = c.els.dialCanvas.moves[0];
	const cue = Math.atan2(y - 100, x - 100);
	const arrow = c.run('matchView.angle');
	assert.ok(Math.abs(cue - arrow) < 1e-9, 'cue ' + cue + ' desynced from arrow ' + arrow);
	c.fire('pointerup', 60, 100);
});

test('Polar drag tracks 1:1 by default and slows near-target rotation when Auto precision is enabled', () => {
	const c = controls();
	c.run("setDialMode('polar')");
	assert.equal(c.run('precisionGain(12)'), 1);
	assert.equal(c.run('precisionGain(0)'), 0.14);
	c.fire('pointerdown', 100 + 40 / 70 * 78, 100);
	c.fire('pointermove', 100 + 40 / 70 * 78, 110);
	const direct = c.run('matchScene.upperVel[1]');
	c.fire('pointerup', 100 + 40 / 70 * 78, 110);

	c.run('controlState.autoPrecision = true; setMatchVector(40, 0)');
	c.fire('pointerdown', 100 + 40 / 70 * 78, 100);
	c.fire('pointermove', 100 + 40 / 70 * 78, 110);
	const precise = c.run('matchScene.upperVel[1]');
	assert.ok(precise > 0.8 && precise < 1.6);
	assert.ok(direct > precise * 6);
});

test('Direct follow tracks 1:1 by default and glides smoothly with Shift or Auto precision, holding on release', () => {
	const c = controls();
	c.run("matchScene.hidden = 'direction'; matchScene.target = [40, 0]; setMatchPolar(0.5, 40)");
	c.fire('pointerdown', 178, 100);
	assert.equal(c.run('matchScene.angle'), 0);
	c.fire('pointerup', 178, 100);

	c.run('setMatchPolar(0.05, 40)');
	c.fire('pointerdown', 178, 100, { shiftKey: true });
	assert.ok(Math.abs(c.run('matchScene.angle') - 0.05) < 1e-10);
	c.run('stepFollowDial(0.2)');
	const shiftMid = c.run('matchScene.angle');
	assert.ok(shiftMid > 0 && shiftMid < 0.05);
	c.fire('pointerup', 178, 100);
	c.run('stepFollowDial(1)');
	assert.equal(c.run('matchScene.angle'), shiftMid);

	c.run('controlState.autoPrecision = true; setMatchPolar(0.05, 40)');
	c.fire('pointerdown', 178, 100);
	c.run('stepFollowDial(0.2)');
	const autoMid = c.run('matchScene.angle');
	assert.ok(autoMid > 0 && autoMid < 0.05);
	for (let i = 0; i < 10; i++) c.run('stepFollowDial(0.2)');
	assert.ok(c.run('driftSpeed(matchScene)') < 1e-6);
});

test('Adaptive time equalizes radar visual speed near alignment and restores full rate when disabled', () => {
	const c = controls();
	const rateAt = dist => c.run(`radarTimeScale(${dist}) / (SCOPE.k + ${dist})`);
	assert.ok(Math.abs(rateAt(1) - rateAt(4)) < 1e-12);
	assert.ok(Math.abs(rateAt(4) - rateAt(16)) < 1e-12);
	assert.ok(Math.abs(rateAt(16) - rateAt(24)) < 1e-12);

	c.run("matchScene.hidden = 'direction'; matchScene.size = 256; matchScene.target = [40, 0]; setMatchPolar(Math.PI / 2, 40); realignMatch()");
	c.run('matchUpdate(0.1)');
	const nearStep = c.run('Math.hypot(matchScene.ux - matchScene.lx, matchScene.uy - matchScene.ly)');
	c.run('controlState.adaptiveTime = false; realignMatch(); matchUpdate(0.1)');
	const fullStep = c.run('Math.hypot(matchScene.ux - matchScene.lx, matchScene.uy - matchScene.ly)');
	assert.ok(nearStep > 0 && nearStep < fullStep * 0.1);
});

test('arrow keys adjust both vector axes and Shift retains fine control', () => {
	const c = controls();
	let prevented = false;
	c.fire('keydown', 0, 0, { key: 'ArrowRight', preventDefault() { prevented = true; } });
	assert.equal(prevented, true);
	assert.equal(c.run('matchScene.speed'), 41);
	c.fire('keydown', 0, 0, { key: 'ArrowDown', shiftKey: true, preventDefault() {} });
	assert.ok(Math.abs(c.run('matchScene.upperVel[1]') - 0.1) < 1e-10);
});
