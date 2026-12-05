// owns: boot wiring smoke for the fable-based CPU-first page
// edit for: load order, boot, UI hosts, texture upload, match and scene restore regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const SCRIPTS = [
	'noise.js', 'world.js', 'match.js', 'png.js', 'scene.js', 'presets.js',
	'renderer.js', 'ui/ui.js', 'ui/compass.js', 'ui/panel.js',
	'ui/match-controls.js', 'ui/scene-file.js', 'app.js', 'main.js',
];

function ctxStub(counter) {
	const noop = () => {};
	return new Proxy({
		createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
		getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		measureText: () => ({ width: 100 }),
		createPattern: () => { if (counter) counter.count++; return {}; },
		createRadialGradient: () => ({ addColorStop() {} }),
	}, { get(t, k) { return k in t ? t[k] : noop; }, set() { return true; } });
}

function makeEl(tag, counter) {
	const classes = new Set();
	const children = [];
	let html = '';
	return {
		tagName: tag.toUpperCase(),
		className: '',
		style: {},
		dataset: {},
		value: '',
		textContent: '',
		title: '',
		type: '',
		checked: false,
		open: false,
		hidden: false,
		disabled: false,
		width: 0,
		height: 0,
		clientWidth: 800,
		clientHeight: 400,
		parentNode: null,
		children,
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
			contains(c) { return classes.has(c); },
		},
		append(...nodes) {
			for (const n of nodes) {
				if (n && typeof n === 'object') n.parentNode = this;
				children.push(n);
			}
		},
		addEventListener() {},
		removeEventListener() {},
		setAttribute() {},
		focus() {},
		getBoundingClientRect() { return { width: 800, height: 400, left: 0, top: 0 }; },
		getContext() { return ctxStub(counter); },
	};
}

class ImageDataStub {
	constructor(a, b, c) {
		if (typeof a === 'number') {
			this.width = a;
			this.height = b;
			this.data = new Uint8ClampedArray(a * b * 4);
		} else {
			this.data = a;
			this.width = b;
			this.height = c;
		}
	}
}

function boot() {
	const byId = {};
	const raf = [];
	const patterns = { count: 0 };
	const document = {
		getElementById(id) { return byId[id] || (byId[id] = makeEl('div', patterns)); },
		body: makeEl('body', patterns),
		createElement(tag) { return makeEl(tag, patterns); },
		createElementNS(_ns, tag) { return makeEl(tag, patterns); },
	};
	const sandbox = {
		document,
		window: { addEventListener() {} },
		requestAnimationFrame(fn) { raf.push(fn); return raf.length; },
		cancelAnimationFrame() {},
		ImageData: ImageDataStub,
		btoa,
		atob,
		TextEncoder,
		TextDecoder,
		console,
	};
	sandbox.globalThis = sandbox;
	vm.createContext(sandbox);
	for (const f of SCRIPTS) vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: f });
	return { sandbox, byId, raf, patterns };
}

test('page loads local scripts in dependency order', () => {
	const html = fs.readFileSync('index.html', 'utf8');
	const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
	assert.deepEqual(scripts, SCRIPTS);
	for (const path of scripts) assert.ok(fs.existsSync(path));
	assert.doesNotMatch(html, /https?:\/\//);
});

test('boot renders playground, caches textures, opens editor, runs match and restores scenes atomically', () => {
	const html = fs.readFileSync('index.html', 'utf8');
	const { sandbox, byId, raf, patterns } = boot();
	for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) {
		if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(id)) continue;
		assert.equal(vm.runInContext(`typeof ${id}`, sandbox), 'undefined', 'HTML id collides with global: ' + id);
	}
	const g = (code) => vm.runInContext(code, sandbox);
	const app = g('app');
	const matchScene = g('matchScene');
	const driftSpeed = g('driftSpeed');

	assert.equal(app.world.layers.length, 4);
	assert.equal(byId['compass-box'].hidden, false);
	assert.equal(byId['panel-box'].hidden, true);
	raf[0](16);
	assert.notEqual(app.world.layers[0].ox, 0);
	assert.equal(patterns.count, 8);
	raf[1](32);
	assert.equal(patterns.count, 8);

	app.toggleEditor(true);
	assert.equal(byId['panel-box'].hidden, false);
	app.selectLayer(2);
	assert.equal(app.sel, 2);

	app.setMode('match');
	assert.equal(matchScene.generated, true);
	assert.equal(matchScene.lower.length, 256 * 256);
	assert.equal(byId['match-dial'].hidden, false);
	assert.equal(byId['match-panel'].hidden, false);
	assert.equal(byId['compass-box'].hidden, true);
	assert.equal(byId['panel-box'].hidden, true);

	const lx = matchScene.lx;
	raf[2](48);
	assert.notEqual(matchScene.lx, lx);
	app.matchSolve();
	assert.equal(matchScene.ux, matchScene.lx);
	assert.ok(driftSpeed(matchScene) < 1e-9);
	raf[3](64);

	// Load a preset and verify atomic failure leaves live state untouched.
	g("loadBuiltinPreset('velocity')");
	assert.equal(app.mode, 'match');
	assert.equal(matchScene.word, 'WAVE');
	const snap = g('captureScene()');
	assert.throws(() => g("restoreScene({ format: 'noise-field/scene', version: 1 })"), /version/);
	assert.equal(matchScene.word, 'WAVE');
	g('restoreScene')(snap);
	assert.equal(matchScene.word, 'WAVE');

	app.setMode('playground');
	assert.equal(byId['match-dial'].hidden, true);
	assert.equal(byId['compass-box'].hidden, false);
	raf[4](80);
});
