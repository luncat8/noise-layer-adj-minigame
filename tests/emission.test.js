// owns: emission-mode ambient fill, contour rim and softness wiring
// edit for: emission compositing behaviour that Surface lighting does not provide

const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(globalThis, require('../noise.js'), require('../world.js'), require('../lighting.js'), require('../surface-geometry.js'), require('../surface-lighting.js'), require('../surface-bounce.js'), require('../text-mask.js'));
const { createRenderer } = require('../renderer.js');

const TILE = globalThis.TILE;
const SIZE = 128;
const tile = (fill) => {
	const pix = new Uint8ClampedArray(TILE * TILE * 4);
	for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) fill(x / TILE, (y * TILE + x) * 4, pix);
	return pix;
};
const solid = (r, g, b) => tile((u, o, p) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = 255; });
const plane = (pix, material) => ({ pix, visible: true, opacity: 1, scale: SIZE / globalThis.SPAN, ox: 0, oy: 0, lightAnchor: [0.5, 0.5], material: { ...globalThis.defaultMaterial(), ...material } });
const scene = (layers, lighting, lights = []) => ({ layers, bg: '#000000', lights, lighting: { ...globalThis.defaultLighting(), mode: 'emission', ...lighting } });
const light = (o) => ({ x: 0.5, y: 0.5, z: 0, i: 1, color: [1, 1, 1], radius: 0.02, ...o });

function harness() {
	let fills = 0;
	const ops = [];
	const ctx2d = () => new Proxy({ ops }, {
		get: (t, k) => k in t ? t[k] : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : k === 'createPattern' ? () => ({}) : k === 'fillRect' ? () => { fills++; } : () => ({ addColorStop() {} }),
		set: (t, k, v) => { if (k === 'globalCompositeOperation') ops.push(v); t[k] = v; return true; },
	});
	global.window = { devicePixelRatio: 1 };
	global.ImageData = class { constructor(a, b, c) { if (typeof a === 'number') { this.width = a; this.height = b; this.data = new Uint8ClampedArray(a * b * 4); } else Object.assign(this, { data: a, width: b, height: c }); } };
	global.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d() }) };
	const canvas = { width: 0, height: 0, clientWidth: 64, clientHeight: 48, getContext: () => ctx2d() };
	const renderer = createRenderer(canvas);
	return { renderer, ops, count: () => fills };
}

test('emission ambient adds an additive layer pass and keeps the default quiet', () => {
	const a = harness();
	a.renderer.render(scene([plane(solid(200, 120, 60))], { ambient: 0 }, []));
	const flat = a.count();
	const b = harness();
	b.renderer.render(scene([plane(solid(200, 120, 60))], { ambient: 0.25 }, []));
	assert.ok(b.count() - flat >= 1, 'ambient adds an additive layer pass');
});

test('emission rim only paints when a light is present and the layer asks for it', () => {
	const render = (material, lights) => {
		const h = harness();
		h.renderer.render(scene([plane(solid(200, 120, 60), material)], { ambient: 0 }, lights));
		return h.count();
	};
	const unlitRim = render({ rim: 1 }, []);
	const unlitFlat = render({ rim: 0 }, []);
	assert.equal(unlitRim, unlitFlat, 'without a light the rim layer keeps the emission composite unchanged');
	const litRim = render({ rim: 1 }, [light()]);
	const litFlat = render({ rim: 0 }, [light()]);
	assert.ok(litRim - litFlat >= 1, 'a lit rim layer gains an additive contour pass');
});
