// owns: Match motion control (Direct follow & Polar drag), defaults and adaptive time regression tests
// edit for: direct-follow pursuit, polar drag centre-crossing, mode switch, adaptive radar time and keyboard precision
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function makeCtx(moves) {
	const noop = () => {};
	return new Proxy({
		moveTo(x, y) { moves.push([x, y]); }
	}, { get(t, k) { return k in t ? t[k] : noop; }, set() { return true; } });
}

function makeNode(tag) {
	const listeners = {};
	const attrs = {};
	const children = [];
	const moves = [];
	const ctx = makeCtx(moves);
	let captured = false;
	let html = '';
	const classes = new Set();
	return {
		tagName: tag.toUpperCase(),
		className: '',
		textContent: '',
		title: '',
		value: '',
		type: '',
		checked: false,
		open: false,
		hidden: false,
		tabIndex: -1,
		style: {},
		dataset: {},
		children,
		listeners,
		attrs,
		moves,
		get innerHTML() { return html; },
		set innerHTML(v) { html = v; children.length = 0; },
		classList: {
			add(c) { classes.add(c); },
			remove(c) { classes.delete(c); },
			toggle(c, on) {
				const next = on === undefined ? !classes.has(c) : Boolean(on);
				if (next) classes.add(c); else classes.delete(c);
				return next;
			},
			contains(c) { return classes.has(c); }
		},
		append(...nodes) { for (const n of nodes) children.push(n); },
		addEventListener(name, fn) { listeners[name] = fn; },
		setAttribute(name, val) { attrs[name] = String(val); },
		getContext() { return ctx; },
		getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 200 }; },
		setPointerCapture() { captured = true; },
		hasPointerCapture() { return captured; },
		fire(name, x, y, extra = {}) {
			if (name === 'pointerup' || name === 'pointercancel') captured = false;
			listeners[name]({ clientX: x, clientY: y, button: 0, pointerId: 1, ...extra });
		}
	};
}

function setupControls() {
	const document = { createElement: (tag) => makeNode(tag) };
	const sandbox = { document, Math };
	sandbox.globalThis = sandbox;
	vm.createContext(sandbox);
	for (const file of ['match.js', 'ui/ui.js', 'ui/match-controls.js']) {
		vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
	}
	const dialHost = makeNode('div');
	const panelHost = makeNode('aside');
	vm.runInContext('initMatchControls', sandbox)(dialHost, panelHost, {
		setHidden(v) { vm.runInContext(`matchScene.hidden = ${JSON.stringify(v)}`, sandbox); },
		setSize(n) { vm.runInContext(`matchScene.size = ${n}`, sandbox); },
		realign() { vm.runInContext('applyRealign(matchScene)', sandbox); }
	});
	vm.runInContext("matchScene.hidden = 'speed'; matchScene.angle = 0; matchScene.speed = 40; matchScene.target = [40, 0]; applyVelocity(matchScene);", sandbox);
	const ui = vm.runInContext('matchUi', sandbox);
	return {
		ui,
		dialHost,
		panelHost,
		run: (code) => vm.runInContext(code, sandbox),
		fire: (name, x, y, extra) => ui.dialCanvas.fire(name, x, y, extra),
		toggleMode: () => ui.dialModeSwitch.listeners.click()
	};
}

test('defaults enable Adaptive time, disable Auto precision, use Direct follow, and switch via symbol button', () => {
	const c = setupControls();
	assert.equal(c.run('controlState.autoPrecision'), false);
	assert.equal(c.run('controlState.adaptiveTime'), true);
	assert.equal(c.run('controlState.dial'), 'follow');
	assert.equal(c.ui.precisionCheck.input.checked, false);
	assert.equal(c.ui.adaptiveCheck.input.checked, true);
	assert.equal(c.ui.dialModeLabel.textContent, 'Direct follow');
	assert.equal(c.ui.dialModeSwitch.textContent, '⇄');
	c.toggleMode();
	assert.equal(c.run('controlState.dial'), 'polar');
	assert.equal(c.ui.dialModeLabel.textContent, 'Polar drag');
	assert.match(c.ui.dialModeSwitch.title, /Direct follow/);
	c.toggleMode();
	assert.equal(c.run('controlState.dial'), 'follow');
});

test('one vector controls angle and speed, clamps length, and retains direction at centre', () => {
	const c = setupControls();
	c.run('setMatchVector(matchScene, 0, 30)');
	assert.equal(c.run('matchScene.speed'), 30);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
	c.run('setMatchVector(matchScene, 0, 100)');
	assert.equal(c.run('matchScene.speed'), 70);
	c.run('setMatchVector(matchScene, 0, 0)');
	assert.equal(c.run('matchScene.speed'), 10);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
	c.run("matchScene.hidden = 'direction'; setMatchVector(matchScene, -10, 0)");
	assert.equal(c.run('matchScene.speed'), 40);
	assert.equal(c.run('matchScene.angle'), Math.PI);
});

test('Polar drag places on click away, never jumps on grab, and tracks true pointer angle across chords', () => {
	const c = setupControls();
	c.run("setDialMode('polar')");
	c.fire('pointerdown', 100, 139);
	assert.equal(c.run('matchScene.speed'), 35);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
	c.fire('pointerup', 100, 139);
	const before = c.run('matchScene.angle');
	c.fire('pointerdown', 102, 139);
	assert.equal(c.run('matchScene.angle'), before);
	c.fire('pointerup', 102, 139);

	c.run("matchScene.hidden = 'direction'; setMatchPolar(matchScene, 0, 40)");
	c.fire('pointerdown', 178, 100);
	for (let step = 1; step <= 40; step++) {
		c.fire('pointermove', 178 - (78 * step) / 40, 100 + (78 * step) / 40);
	}
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI / 2) < 1e-10);
});

test('Polar drag follows the pointer heading across the centre, grazes gently, and still preserves 360 orbits', () => {
	const c = setupControls();
	c.run("setDialMode('polar'); matchScene.hidden = 'direction'; setMatchPolar(matchScene, 0, 40)");
	c.fire('pointerdown', 178, 100);
	c.fire('pointermove', 60, 100);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI) < 1e-9);
	c.fire('pointerup', 60, 100);

	c.fire('pointerdown', 178, 100);
	for (let step = 1; step <= 9; step++) {
		c.fire('pointermove', 178 - (156 * step) / 9, 100);
	}
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI) < 1e-9);
	c.fire('pointerup', 22, 100);

	c.run('setMatchPolar(matchScene, 0, 40)');
	c.fire('pointerdown', 178, 106);
	for (let step = 1; step <= 15; step++) {
		c.fire('pointermove', 178 - (156 * step) / 15, 106);
	}
	const grazeTarget = Math.atan2(6, -78);
	assert.ok(Math.abs(c.run('matchScene.angle') - grazeTarget) < 1e-9);
	c.fire('pointerup', 22, 106);

	c.run('setMatchPolar(matchScene, 0, 40)');
	c.fire('pointerdown', 99, 100);
	assert.equal(c.run('matchScene.angle'), 0);
	c.fire('pointerup', 99, 100);

	c.run('setMatchPolar(matchScene, 0, 40)');
	c.fire('pointerdown', 160, 100);
	for (let step = 1; step <= 48; step++) {
		const a = (2 * Math.PI * step) / 48;
		c.fire('pointermove', 100 + 60 * Math.cos(a), 100 + 60 * Math.sin(a));
	}
	const fullOrbitErr = c.run('Math.min(matchScene.angle, Math.PI * 2 - matchScene.angle)');
	assert.ok(fullOrbitErr < 1e-10);
});

test('Polar drag cue stays on the arrow heading when the pointer crosses centre', () => {
	const c = setupControls();
	c.run("setDialMode('polar'); matchScene.hidden = 'direction'; setMatchPolar(matchScene, 0, 40)");
	c.fire('pointerdown', 178, 100);
	c.fire('pointermove', 60, 100);
	assert.ok(Math.abs(c.run('matchScene.angle') - Math.PI) < 1e-9);
	c.ui.dialCanvas.moves.length = 0;
	c.run('matchReadout(matchScene, matchView); drawPointerCue(matchUi.dialCtx)');
	const [x, y] = c.ui.dialCanvas.moves[0];
	const cue = Math.atan2(y - 100, x - 100);
	const arrow = c.run('matchView.angle');
	assert.ok(Math.abs(cue - arrow) < 1e-9);
	c.fire('pointerup', 60, 100);
});

test('Polar drag tracks 1:1 by default and slows near-target rotation when Auto precision is enabled', () => {
	const c = setupControls();
	c.run("setDialMode('polar')");
	assert.equal(c.run('precisionGain(12)'), 1);
	assert.equal(c.run('precisionGain(0)'), 0.14);
	c.fire('pointerdown', 100 + (40 / 70) * 78, 100);
	c.fire('pointermove', 100 + (40 / 70) * 78, 110);
	const direct = c.run('matchScene.upperVel[1]');
	c.fire('pointerup', 100 + (40 / 70) * 78, 110);

	c.run('controlState.autoPrecision = true; setMatchVector(matchScene, 40, 0)');
	c.fire('pointerdown', 100 + (40 / 70) * 78, 100);
	c.fire('pointermove', 100 + (40 / 70) * 78, 110);
	const precise = c.run('matchScene.upperVel[1]');
	assert.ok(precise > 0.8 && precise < 1.6);
	assert.ok(direct > precise * 6);
});

test('Direct follow tracks 1:1 by default and glides smoothly with Shift or Auto precision, holding on release', () => {
	const c = setupControls();
	c.run("matchScene.hidden = 'direction'; matchScene.target = [40, 0]; setMatchPolar(matchScene, 0.5, 40)");
	c.fire('pointerdown', 178, 100);
	assert.equal(c.run('matchScene.angle'), 0);
	c.fire('pointerup', 178, 100);

	c.run('setMatchPolar(matchScene, 0.05, 40)');
	c.fire('pointerdown', 178, 100, { shiftKey: true });
	assert.ok(Math.abs(c.run('matchScene.angle') - 0.05) < 1e-10);
	c.run('stepFollowDial(0.2)');
	const shiftMid = c.run('matchScene.angle');
	assert.ok(shiftMid > 0 && shiftMid < 0.05);
	c.fire('pointerup', 178, 100);
	c.run('stepFollowDial(1)');
	assert.equal(c.run('matchScene.angle'), shiftMid);

	c.run('controlState.autoPrecision = true; setMatchPolar(matchScene, 0.05, 40)');
	c.fire('pointerdown', 178, 100);
	c.run('stepFollowDial(0.2)');
	const autoMid = c.run('matchScene.angle');
	assert.ok(autoMid > 0 && autoMid < 0.05);
	for (let i = 0; i < 10; i++) c.run('stepFollowDial(0.2)');
	assert.ok(c.run('driftSpeed(matchScene)') < 1e-6);
});

test('Adaptive time equalizes radar visual speed near alignment and restores full rate when disabled', () => {
	const c = setupControls();
	const rateAt = (dist) => c.run(`radarTimeScale(${dist}) / (SCOPE.k + ${dist})`);
	assert.ok(Math.abs(rateAt(1) - rateAt(4)) < 1e-12);
	assert.ok(Math.abs(rateAt(4) - rateAt(16)) < 1e-12);
	assert.ok(Math.abs(rateAt(16) - rateAt(24)) < 1e-12);

	c.run("matchScene.hidden = 'direction'; matchScene.size = 256; matchScene.target = [40, 0]; setMatchPolar(matchScene, Math.PI / 2, 40); applyRealign(matchScene)");
	c.run('advanceMatch(matchScene, 0.1 * matchTimeScale(), false)');
	const nearStep = c.run('Math.hypot(matchScene.ux - matchScene.lx, matchScene.uy - matchScene.ly)');
	c.run('controlState.adaptiveTime = false; applyRealign(matchScene); advanceMatch(matchScene, 0.1 * matchTimeScale(), false)');
	const fullStep = c.run('Math.hypot(matchScene.ux - matchScene.lx, matchScene.uy - matchScene.ly)');
	assert.ok(nearStep > 0 && nearStep < fullStep * 0.1);
});

test('arrow keys adjust both vector axes and Shift retains fine control', () => {
	const c = setupControls();
	let prevented = false;
	c.fire('keydown', 0, 0, { key: 'ArrowRight', preventDefault() { prevented = true; } });
	assert.equal(prevented, true);
	assert.equal(c.run('matchScene.speed'), 41);
	c.fire('keydown', 0, 0, { key: 'ArrowDown', shiftKey: true, preventDefault() {} });
	assert.ok(Math.abs(c.run('matchScene.upperVel[1]') - 0.1) < 1e-10);
});
