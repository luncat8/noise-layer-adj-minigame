// owns: boot wiring smoke for the CPU-first page
// edit for: load order, boot, texture upload and match flow regressions
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const SCRIPTS = ['noise.js', 'world.js', 'match.js', 'renderer.js', 'app.js', 'main.js'];

function ctxStub(counter) {
	const noop = () => {};
	return new Proxy({
		createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
		getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
		measureText: () => ({ width: 100 }),
		createPattern: () => { if (counter) counter.count++; return {}; },
		createRadialGradient: () => ({ addColorStop() {} })
	}, { get(t, k) { return k in t ? t[k] : noop; }, set() { return true; } });
}

function makeEl(tag, counter) {
	return {
		tagName: tag, style: {}, dataset: {}, value: '', textContent: '', hidden: false,
		width: 0, height: 0, clientWidth: 800, clientHeight: 400,
		addEventListener() {}, removeEventListener() {}, setAttribute() {}, focus() {},
		getBoundingClientRect() { return { width: 800, height: 400, left: 0, top: 0 }; },
		getContext() { return ctxStub(counter); }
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
		createElement(tag) { return makeEl(tag, patterns); }
	};
	const sandbox = {
		document,
		window: { addEventListener() {} },
		requestAnimationFrame(fn) { raf.push(fn); return raf.length; },
		ImageData: ImageDataStub,
		console
	};
	sandbox.globalThis = sandbox;
	vm.createContext(sandbox);
	for (const f of SCRIPTS) vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: f });
	return { sandbox, raf, patterns };
}

test('page loads local scripts in dependency order', () => {
	const html = fs.readFileSync('index.html', 'utf8');
	const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
	assert.deepEqual(scripts, SCRIPTS);
	for (const path of scripts) assert.ok(fs.existsSync(path));
	assert.doesNotMatch(html, /https?:\/\//);
});

test('boot renders the playground, caches textures, and the match scene answers solve', () => {
	const { sandbox, raf, patterns } = boot();
	const g = code => vm.runInContext(code, sandbox);
	const app = g('app');
	const matchScene = g('matchScene');
	const driftSpeed = g('driftSpeed');
	assert.equal(app.world.layers.length, 4);
	raf[0](16);
	assert.notEqual(app.world.layers[0].ox, 0);
	// four layers, each uploaded with a tile pattern plus a shadow pattern
	assert.equal(patterns.count, 8);
	raf[1](32);
	assert.equal(patterns.count, 8); // dirty flags cleared: no re-upload

	app.setMode('match');
	assert.equal(matchScene.generated, true);
	assert.equal(matchScene.lower.length, 256 * 256);
	assert.equal(sandbox.document.getElementById('match-box').hidden, false);
	const lx = matchScene.lx;
	raf[2](48);
	assert.notEqual(matchScene.lx, lx);
	app.matchSolve();
	assert.equal(matchScene.ux, matchScene.lx);
	// applySolve recomputes the velocity through cos/sin, so drift is float-noise, not zero.
	assert.ok(driftSpeed(matchScene) < 1e-9);
	raf[3](64);
	app.setMode('playground');
	assert.equal(sandbox.document.getElementById('match-box').hidden, true);
	raf[4](80);
});
