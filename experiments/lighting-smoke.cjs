// owns: real Chromium dynamic-light pixel checks on CPU and software WebGPU
// edit for: transmission, lamp-ray shadows, HUD toggles and SDR export
// Run with locally installed playwright-core and @sparticuz/chromium, or CHROMIUM_PATH.
const { chromium } = require('playwright-core');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
	let executablePath = process.env.CHROMIUM_PATH, args = ['--no-sandbox', '--enable-unsafe-webgpu'];
	if (!executablePath) {
		const bundled = require('@sparticuz/chromium');
		executablePath = await bundled.executablePath();
		const bin = path.join(path.dirname(require.resolve('@sparticuz/chromium')), '../bin');
		const { default: Lambdafs } = require('@sparticuz/chromium/build/lambdafs');
		const libs = await Lambdafs.inflate(path.join(bin, 'al2023.tar.br'));
		process.env.LD_LIBRARY_PATH = path.join(libs, 'lib') + ':' + (process.env.LD_LIBRARY_PATH || '');
		// Single merged --enable-features (Chromium keeps one occurrence) and no
		// --single-process: both silently disable the WebGPU adapter otherwise.
		const features = bundled.args.find(a => a.startsWith('--enable-features='));
		args = [
			...bundled.args.filter(a => a !== '--in-process-gpu' && a !== '--single-process' && !a.startsWith('--enable-features=')),
			...args,
			(features ? features + ',' : '--enable-features=') + 'Vulkan',
			'--use-vulkan=swiftshader',
		];
	}
	const browser = await chromium.launch({ executablePath, args, headless: true });
	try {
		const page = await browser.newPage({ deviceScaleFactor: Number(process.env.TEST_DPR || 1) });
		const errors = [];
		page.on('pageerror', e => errors.push(e.message));
		await page.goto(pathToFileURL(path.resolve('index.html')).href + '?renderer=cpu');
		await page.waitForFunction(() => app.renderer);
		const result = await page.evaluate(async () => {
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			if (!app.paused) throw Error('Pause failed');
			const byId = (id) => document.getElementById(id);
			// HUD buttons drive the rig while paused.
			byId('btn-cursor').click();
			if (app.world.lighting.cursor) throw Error('Cursor toggle off');
			byId('btn-cursor').click();
			if (!app.world.lighting.cursor) throw Error('Cursor toggle on');
			byId('btn-lights').click();
			if (app.world.lighting.on) throw Error('Scene light off');
			byId('btn-lights').click();
			if (!app.world.lighting.on) throw Error('Scene light on');
			byId('btn-addlights').click();
			byId('btn-addlights').click();
			byId('btn-addlights').click();
			if (app.world.lighting.points.length !== 9) throw Error('Light cap fill');
			byId('btn-addlights').click();
			if (app.world.lighting.points.length !== 9) throw Error('Light cap hold');

			const close = (actual, expected, tolerance, label) => {
				if (Math.abs(actual - expected) > tolerance) throw Error(`${label}: ${actual} != ${expected}`);
			};
			const layer = (alpha = 255, opacity = 1, blend = 'normal', id = 0) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let i = 3; i < pix.length; i += 4) pix[i] = alpha;
				return { id, pix, dirty: true, visible: true, opacity, blend, scale: 1, ox: 32 - SPAN / 2, oy: 32 - SPAN / 2 };
			};
			const outcomes = [];
			for (const gpu of [false, true]) {
				const canvas = document.createElement('canvas');
				canvas.style.cssText = 'width:64px;height:64px';
				document.body.append(canvas);
				// SwiftShader lacks an rgba16float swapchain; exercise the native SDR fallback.
				if (gpu) {
					const context = canvas.getContext('webgpu');
					canvas.getContext = () => new Proxy(context, { get(target, key) {
						if (key === 'configure') return config => {
							if (config.format === 'rgba16float') throw Error('SDR test adapter');
							target.configure(config);
						};
						const value = Reflect.get(target, key, target);
						return typeof value === 'function' ? value.bind(target) : value;
					} });
				}
				let lost;
				const renderer = gpu ? await createWgpuRenderer(canvas, e => { lost = e; }, { headroom: 4 }) : createRenderer(canvas);
				if (!renderer) throw Error('WebGPU unavailable');
				const w = {
					bg: '#000000', layers: [], fade: 0, shadow: 0,
					lighting: { on: true, cursor: true, points: [], cx: 10, cy: 10 },
				};
				const sample = async (x = 10, y = 10) => {
					renderer.render(w);
					const image = gpu ? await renderer.snapshot() : canvas;
					return image.getContext('2d').getImageData(Math.floor(x * devicePixelRatio), Math.floor(y * devicePixelRatio), 1, 1).data[0];
				};
				const radiance = byte => {
					if (!gpu) return byte;
					const v = byte / 255;
					const linear = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
					return linear / Math.sqrt(1 - linear * linear);
				};
				// Forward model for the SDR shoulder: predicting the byte from the
				// measured base avoids inverting near-saturation quantization.
				const shoulderByte = c => {
					const lin = c / Math.sqrt(1 + c * c);
					const e = lin <= 0.0031308 ? 12.92 * lin : 1.055 * lin ** (1 / 2.4) - 0.055;
					return e * 255;
				};
				const predict = (baseByte, factor) =>
					gpu ? shoulderByte(radiance(baseByte) * factor) : baseByte * factor;

				// Sample away from the glow peak: byte inversion of a saturated
				// shoulder amplifies quantization well past the assertion tolerance.
				const probe = () => sample(17, 17);
				const baseByte = await probe();
				const base = radiance(baseByte);
				if (base <= 0) throw Error(`${gpu ? 'gpu' : 'cpu'} cursor glow missing`);
				w.layers = [layer()];
				close(await probe(), 0, 1, `${gpu ? 'gpu' : 'cpu'} opaque occludes`);

				// Uniform translucency attenuates by (1 - a)^2: once at the pixel,
				// once where the lamp ray crosses the layer.
				let occlusionCases = 0;
				for (const alpha of [128, 64]) for (const opacity of [1, 0.5]) {
					w.layers = [layer(alpha, opacity)];
					const a = (alpha / 255) * opacity;
					close(await probe(), predict(baseByte, (1 - a) ** 2), 2, `${gpu ? 'gpu' : 'cpu'} occlusion ${alpha}/${opacity}`);
					occlusionCases++;
				}
				w.layers = [layer(128), layer(128), layer(128)];
				close(await probe(), predict(baseByte, (1 - 128 / 255) ** 6), 2, `${gpu ? 'gpu' : 'cpu'} occlusion product`);

				const before = await sample();
				w.fade = 0.9; w.shadow = 0.8;
				close(await sample(), before, 1, 'emission excluded from fade/shadow');
				w.fade = 0; w.shadow = 0;
				w.lighting.on = false;
				close(await sample(), 0, 1, 'scene light off blacks the emission');
				w.lighting.on = true;

				// Lamp-ray shadow: an opaque block at the crossing point darkens a
				// transparent pixel; the same block off the ray lets the light through.
				w.layers = [layer(0)];
				const unshadowed = await sample(20, 20);
				if (unshadowed <= 0) throw Error('transparent stack must pass light');
				const shadowLayer = w.layers[0];
				const blockAt = (sx, sy) => {
					const tx = Math.round((sx - shadowLayer.ox) * TILE / SPAN);
					const ty = Math.round((sy - shadowLayer.oy) * TILE / SPAN);
					for (let y = ty - 6; y <= ty + 6; y++) for (let x = tx - 6; x <= tx + 6; x++) {
						shadowLayer.pix[((((y % TILE) + TILE) % TILE) * TILE + (((x % TILE) + TILE) % TILE)) * 4 + 3] = 255;
					}
					shadowLayer.dirty = true;
				};
				// Cursor at (10,10), pixel (20,20), one layer: crossing at (15,15).
				blockAt(15, 15);
				close(await sample(20, 20), 0, 1, `${gpu ? 'gpu' : 'cpu'} lamp-ray crossing casts shadow`);
				shadowLayer.pix.fill(0);
				blockAt(10, 25);
				const offRay = await sample(20, 20);
				if (offRay <= 0) throw Error('block off the ray must not shadow');
				shadowLayer.pix.fill(0); shadowLayer.dirty = true;
				close(await sample(20, 20), unshadowed, 2, 'clearing the block restores light');

				// A lamp rides its own layer: front layers occlude, its own does not.
				w.lighting.cursor = false;
				w.lighting.points = [{ id: 0, x: 0.5, y: 0.5, r: 0.12, color: '#ffd9a6' }];
				w.layers = [layer(255, 1, 'normal', 0)];
				const lampBase = radiance(await sample(32, 32));
				if (lampBase <= 0) throw Error('point lamp missing or self-occluded');
				w.layers.unshift(layer(255, 1, 'normal', 1));
				close(await sample(32, 32), 0, 1, 'front layer occludes the lamp');
				w.layers.shift();
				w.layers[0].ox += 24;
				close(radiance(await sample(56, 32)), lampBase, Math.max(2, lampBase * 0.05), 'motion carries the lamp');
				close(await sample(32, 32), 0, 1, 'old lamp position is dark');
				canvas.style.width = '600px';
				close(radiance(await sample(56 + SPAN)), radiance(await sample(56)), Math.max(2, lampBase * 0.05), 'lamp repeats with the material');
				w.layers[0].scale = 0.5;
				w.layers[0].ox = -28;
				w.layers[0].oy = -96;
				close(radiance(await sample(100, 32)), lampBase, Math.max(2, lampBase * 0.05), 'scaled lamp');
				close(radiance(await sample(100 + SPAN / 2, 32)), radiance(await sample(100, 32)), 2, 'scaled lamp repeats');

				if (gpu) {
					renderer.renderMatch({ generated: true, size: 2, lower: new Uint8Array(4).fill(255), upper: new Uint8Array(4).fill(255), lx: 0, ly: 0, ux: 0, uy: 0 });
					const snap = await renderer.snapshot();
					close(snap.getContext('2d').getImageData(32 * devicePixelRatio, 32 * devicePixelRatio, 1, 1).data[0], 255, 0, 'match ignores lighting and tone mapping');
				}
				if (lost) throw Error('GPU validation/device error: ' + JSON.stringify(lost));
				outcomes.push({ backend: gpu ? 'webgpu' : 'cpu', occlusion_cases: occlusionCases, dpr: devicePixelRatio, result: 'pass' });
				renderer.dispose(); canvas.remove();
			}
			loadBuiltinPreset('openwindow');
			app.togglePause(true);
			app.renderer.render(app.world);
			return outcomes;
		});
		if (process.env.LIGHTING_SCREENSHOT) await page.screenshot({ path: process.env.LIGHTING_SCREENSHOT });
		assert.deepEqual(errors, []);
		for (const entry of result) console.log(JSON.stringify(entry));
	} finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
