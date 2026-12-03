// owns: unified Match motion control regression tests
// edit for: vector mapping, pointer behavior and adaptive precision
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function controls() {
	const listeners = {};
	let captured = false;
	const canvas = {
		addEventListener(name, handler) { listeners[name] = handler; },
		getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 200 }; },
		setPointerCapture() { captured = true; }, hasPointerCapture() { return captured; }
	};
	const sandbox = { $, Math };
	function $(id) { assert.equal(id, 'dialCanvas'); return canvas; }
	vm.createContext(sandbox);
	for (const file of ['match.js', 'match-controls.js']) vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox);
	sandbox.wrap = (x, n) => (x % n + n) % n;
	vm.runInContext("matchScene.hidden = 'speed'; matchScene.angle = 0; matchScene.speed = 40; matchScene.target = [40, 0]; applyVelocity(matchScene);", sandbox);
	sandbox.bindDial();
	return {
		run: code => vm.runInContext(code, sandbox),
		fire: (name, x, y, extra = {}) => listeners[name]({ clientX: x, clientY: y, button: 0, pointerId: 1, ...extra })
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

test('click places the vector directly; grabbing the arrow does not jump', () => {
	const c = controls();
	c.fire('pointerdown', 100, 139);
	assert.equal(c.run('matchScene.speed'), 35);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
	const before = c.run('matchScene.angle');
	c.fire('pointerdown', 102, 139);
	assert.equal(c.run('matchScene.angle'), before);
});

test('auto precision slows near-target drag, remains movable at zero and can be disabled', () => {
	const c = controls();
	assert.equal(c.run('precisionGain(12)'), 1);
	assert.ok(c.run('precisionGain(0) > 0 && precisionGain(0) < precisionGain(3)'));
	c.fire('pointerdown', 100 + 40 / 70 * 78, 100);
	c.fire('pointermove', 100 + 40 / 70 * 78, 110);
	const precise = c.run('matchScene.upperVel[1]');
	assert.ok(precise > 0 && precise < 0.2);
	c.run('controlState.autoPrecision = false; setMatchVector(40, 0)');
	c.fire('pointerdown', 100 + 40 / 70 * 78, 100);
	c.fire('pointermove', 100 + 40 / 70 * 78, 110);
	assert.ok(c.run('matchScene.upperVel[1]') > precise * 40);
});

test('arrow keys adjust both vector axes and Shift retains fine control', () => {
	const c = controls();
	c.run('controlState.autoPrecision = false');
	let prevented = false;
	c.fire('keydown', 0, 0, { key: 'ArrowRight', preventDefault() { prevented = true; } });
	assert.equal(prevented, true);
	assert.equal(c.run('matchScene.speed'), 41);
	c.fire('keydown', 0, 0, { key: 'ArrowDown', shiftKey: true, preventDefault() {} });
	assert.ok(Math.abs(c.run('matchScene.upperVel[1]') - 0.1) < 1e-10);
});
