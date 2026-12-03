// owns: boot wiring smoke for shared scripts and mode switching
// edit for: load order, boot, and scene dispatch regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function ctxStub() {
	const noop = () => {};
	return new Proxy({
		createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
		getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		measureText: () => ({ width: 100 }),
		createPattern: () => ({})
	}, { get(t, k) { return k in t ? t[k] : noop; }, set() { return true; } });
}

function makeEl(tag) {
	return {
		tagName: tag, style: {}, dataset: {}, value: '', textContent: '', innerHTML: '',
		hidden: false, checked: true, width: 0, height: 0,
		classList: { add() {}, remove() {}, toggle() {} },
		addEventListener() {}, removeEventListener() {}, setAttribute() {}, focus() {},
		showModal() {}, close() {}, appendChild() {}, replaceChildren() {},
		querySelector() { return makeEl('div'); }, querySelectorAll() { return []; },
		getBoundingClientRect() { return { width: 800, height: 400, left: 0, top: 0 }; },
		getContext() { return ctxStub(); },
		hasPointerCapture() { return false; }, setPointerCapture() {}
	};
}

function boot() {
	const byId = {};
	const document = {
		getElementById(id) { return byId[id] || (byId[id] = makeEl('div')); },
		createElement(tag) { return makeEl(tag); },
		querySelectorAll() { return [makeEl('button'), makeEl('button')]; }
	};
	byId.artCanvas = makeEl('canvas');
	const sandbox = { document, window: {}, requestAnimationFrame() {}, ResizeObserver: class { observe() {} }, console, Math, Date };
	sandbox.globalThis = sandbox;
	vm.createContext(sandbox);
	for (const f of ['noise.js', 'renderer.js', 'editor.js', 'ui.js', 'match.js', 'main.js']) {
		vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: f });
	}
	return sandbox;
}

test('boot, playground render, match generate+render, and mode switch run clean', () => {
	const sandbox = boot();
	const panel = id => sandbox.document.getElementById(id);
	sandbox.renderFrame(16);
	assert.equal(panel('matchPanel').hidden, true);
	sandbox.setMode('match');
	assert.equal(panel('matchPanel').hidden, false);
	sandbox.renderFrame(32);
	sandbox.setMode('playground');
	assert.equal(panel('matchPanel').hidden, true);
	sandbox.renderFrame(48);
});
