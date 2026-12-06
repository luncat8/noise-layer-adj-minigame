// owns: real Chromium lighting pixel checks on CPU and software WebGPU
// edit for: alpha transmission, repeating sources, paused controls and SDR export
// Run with locally installed playwright-core and @sparticuz/chromium, or CHROMIUM_PATH.
const { chromium } = require('playwright-core');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
	let executablePath = process.env.CHROMIUM_PATH, args = ['--no-sandbox', '--enable-unsafe-webgpu'];
	if (!executablePath) {
		const { default: bundled, inflate } = require('@sparticuz/chromium');
		executablePath = await bundled.executablePath();
		const bin = path.join(path.dirname(require.resolve('@sparticuz/chromium')), '../bin');
		const libs = await inflate(path.join(bin, 'al2023.tar.br'));
		process.env.LD_LIBRARY_PATH = path.join(libs, 'lib') + ':' + (process.env.LD_LIBRARY_PATH || '');
		args = [...bundled.args.filter(a => a !== '--in-process-gpu'), ...args, '--enable-features=Vulkan', '--use-vulkan=swiftshader'];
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
			app.toggleControls("light");
			const boxes = [...document.querySelectorAll('label')];
			for (const label of ['Dim scene light', 'Background light', 'Deepest visible layer light']) {
				const el = boxes.find(e => e.textContent.includes(label));
				if (!el) throw Error('Missing checkbox: ' + label);
				el.querySelector('input').click();
			}
			if (!Object.values(app.world.lighting).every(Boolean) || !app.paused) throw Error('Paused controls');
			const close = (actual, expected, tolerance, label) => {
				if (Math.abs(actual - expected) > tolerance) throw Error(`${label}: ${actual} != ${expected}`);
			};
			const layer = (alpha = 255, opacity = 1, blend = 'normal') => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let i = 3; i < pix.length; i += 4) pix[i] = alpha;
				return { pix, dirty: true, visible: true, opacity, blend, scale: 1, ox: 32 - SPAN / 2, oy: 32 - SPAN / 2 };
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
				const w = { bg: '#000000', layers: [], fade: 0, shadow: 0, lighting: { dim: false, background: true, deep: false } };
				const sample = async (x = 32, y = 32) => {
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
				const base = radiance(await sample());
				for (const blend of ['normal', 'screen', 'add']) for (const alpha of [0, 128, 255]) for (const opacity of [0.5, 1]) {
					w.layers = [layer(alpha, opacity, blend)];
					const ratio = radiance(await sample()) / base;
					close(ratio, 1 - alpha / 255 * opacity, gpu ? 0.06 : 0.015, `${gpu ? 'gpu' : 'cpu'} transmission ${blend}/${alpha}/${opacity}`);
				}
				w.layers = [layer(128), layer(128), layer(128)];
				close(radiance(await sample()) / base, (1 - 128 / 255) ** 3, 0.02, 'alpha product');
				const before = await sample();
				w.fade = 0.9; w.shadow = 0.8; w.lighting.dim = true;
				close(await sample(), before, 1, 'emission excluded from fade/dim/shadow');
				const painted = w.layers[0];
				painted.pix.fill(0); painted.dirty = true;
				if (await sample() <= before) throw Error('Brush alpha edit did not reveal light');
				w.layers = [layer()];
				w.lighting.background = false; w.lighting.deep = true;
				const deep = await sample();
				if (deep < 200) throw Error('Deep source missing');
				w.layers.unshift(layer());
				close(await sample(), 0, 1, 'upper solid occludes carrier');
				w.layers[0].visible = false;
				close(await sample(), deep, 1, 'hidden upper layer');
				w.layers.pop();
				w.layers[0].visible = true;
				close(await sample(), deep, 1, 'removed carrier reattaches');
				w.layers[0].pix.fill(0); w.layers[0].dirty = true;
				close(await sample(), 0, 1, 'transparent carrier emits nothing');
				w.layers = [layer()];
				for (let y = 450; y < 574; y++) for (let x = 450; x < 574; x++) w.layers[0].pix[(y * TILE + x) * 4 + 3] = 0;
				close(await sample(), 0, 1, 'carrier holes clip emission even after anchor relocation');
				w.layers = [layer()];
				canvas.style.width = '600px';
				close(await sample(32 + SPAN), await sample(32), 1, 'carrier repeats');
				w.layers[0].ox += 24;
				close(await sample(56 + SPAN), await sample(56), 1, 'moving carrier repeats');
				w.layers[0].scale = 0.5;
				close(await sample(56 + SPAN / 2), await sample(56), 1, 'scaled carrier repeats');
				w.layers = []; w.lighting.deep = false; w.lighting.background = true;
				canvas.style.width = '64px';
				close(radiance(await sample()), base, gpu ? 0.1 : 1, 'screen-fixed background');
				for (let bits = 0; bits < 8; bits++) {
					w.lighting = { dim: !!(bits & 1), background: !!(bits & 2), deep: !!(bits & 4) };
					w.layers = [layer(0), layer()];
					await sample();
				}
				if (gpu) {
					renderer.renderMatch({ generated: true, size: 2, lower: new Uint8Array(4).fill(255), upper: new Uint8Array(4).fill(255), lx: 0, ly: 0, ux: 0, uy: 0 });
					const snap = await renderer.snapshot();
					close(snap.getContext('2d').getImageData(32 * devicePixelRatio, 32 * devicePixelRatio, 1, 1).data[0], 255, 0, 'match ignores lighting and tone mapping');
				}
				if (lost) throw Error('GPU validation/device error: ' + JSON.stringify(lost));
				outcomes.push({ backend: gpu ? 'webgpu' : 'cpu', alpha_cases: 18, combos: 8, dpr: devicePixelRatio, result: 'pass' });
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
