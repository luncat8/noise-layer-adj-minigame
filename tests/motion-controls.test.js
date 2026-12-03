// owns: Match motion circles (Polar drag & Direct follow) and adaptive time regression tests
// edit for: polar drag, direct-follow pursuit, adaptive radar time scale and keyboard precision
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function makeCanvas() {
	const listeners = {};
	let captured = false;
	return {
		listeners,
		addEventListener(name, handler) { listeners[name] = handler; },
		getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 200 }; },
		setPointerCapture() { captured = true; },
		hasPointerCapture() { return captured; },
		fire(name, x, y, extra = {}) {
			if (name === 'pointerup' || name === 'pointercancel') captured = false;
			listeners[name]({ clientX: x, clientY: y, button: 0, pointerId: 1, ...extra });
		}
	};
}

function controls() {
	const dials = { dialCanvas: makeCanvas(), followCanvas: makeCanvas() };
	const sandbox = { $, Math, app: { paused: false } };
	function $(id) {
		assert.ok(id in dials, 'unexpected id: ' + id);
		return dials[id];
	}
	vm.createContext(sandbox);
	for (const file of ['match.js', 'match-controls.js']) vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox);
	vm.runInContext("matchScene.hidden = 'speed'; matchScene.angle = 0; matchScene.speed = 40; matchScene.target = [40, 0]; applyVelocity(matchScene);", sandbox);
	sandbox.bindDial();
	sandbox.bindFollowDial();
	return {
		run: code => vm.runInContext(code, sandbox),
		fire: (name, x, y, extra) => dials.dialCanvas.fire(name, x, y, extra),
		fireFollow: (name, x, y, extra) => dials.followCanvas.fire(name, x, y, extra)
	};
}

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
	c.fire('pointerdown', 100, 139);
	assert.equal(c.run('matchScene.speed'), 35);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
	c.fire('pointerup', 100, 139);
	const before = c.run('matchScene.angle');
	c.fire('pointerdown', 102, 139);
	assert.equal(c.run('matchScene.angle'), before);
	c.fire('pointerup', 102, 139);

	c.run("matchScene.hidden = 'direction'; controlState.autoPrecision = false; setMatchPolar(0, 40)");
	c.fire('pointerdown', 178, 100);
	for (let step = 1; step <= 40; step++) {
		c.fire('pointermove', 178 - 78 * step / 40, 100 + 78 * step / 40);
	}
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
});

test('Polar drag auto precision slows near-target rotation without freezing and can be disabled', () => {
	const c = controls();
	assert.equal(c.run('precisionGain(12)'), 1);
	assert.equal(c.run('precisionGain(0)'), 0.14);
	c.fire('pointerdown', 100 + 40 / 70 * 78, 100);
	c.fire('pointermove', 100 + 40 / 70 * 78, 110);
	const precise = c.run('matchScene.upperVel[1]');
	assert.ok(precise > 0.8 && precise < 1.6);
	c.fire('pointerup', 100 + 40 / 70 * 78, 110);
	c.run('controlState.autoPrecision = false; setMatchVector(40, 0)');
	c.fire('pointerdown', 100 + 40 / 70 * 78, 100);
	c.fire('pointermove', 100 + 40 / 70 * 78, 110);
	assert.ok(c.run('matchScene.upperVel[1]') > precise * 6);
});

test('Direct follow glides smoothly to actual pointer direction near target and holds on release', () => {
	const c = controls();
	c.run("matchScene.hidden = 'direction'; matchScene.target = [40, 0]; setMatchPolar(0.05, 40)");
	c.fireFollow('pointerdown', 178, 100);
	assert.ok(Math.abs(c.run('matchScene.angle') - 0.05) < 1e-10);
	c.run('stepFollowDial(0.2)');
	const mid = c.run('matchScene.angle');
	assert.ok(mid > 0 && mid < 0.05);
	c.fireFollow('pointerup', 178, 100);
	c.run('stepFollowDial(1)');
	assert.equal(c.run('matchScene.angle'), mid);

	c.fireFollow('pointerdown', 178, 100);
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
	c.run('controlState.autoPrecision = false');
	let prevented = false;
	c.fire('keydown', 0, 0, { key: 'ArrowRight', preventDefault() { prevented = true; } });
	assert.equal(prevented, true);
	assert.equal(c.run('matchScene.speed'), 41);
	c.fireFollow('keydown', 0, 0, { key: 'ArrowDown', shiftKey: true, preventDefault() {} });
	assert.ok(Math.abs(c.run('matchScene.upperVel[1]') - 0.1) < 1e-10);
});
