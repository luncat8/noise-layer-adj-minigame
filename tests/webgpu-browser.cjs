// owns: real WebGPU shader, float readback, match parity and fallback browser checks
// edit for: GPU validation and numeric rendering regressions; optional Playwright/Chromium runner
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { extractPNGScene } = require('../png.js');

async function run() {
	const bundled = process.env.CHROMIUM_PATH ? null : (await import('@sparticuz/chromium')).default;
	const args = process.env.CHROMIUM_ARGS ? JSON.parse(process.env.CHROMIUM_ARGS) : [...(bundled ? bundled.args : ['--no-sandbox']), '--enable-unsafe-webgpu'];
	const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || await bundled.executablePath(), args, headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		await page.addInitScript(() => {
			window.gpuTest = { devices: [], textures: [], errors: [] };
			const request = navigator.gpu.requestAdapter.bind(navigator.gpu);
			navigator.gpu.requestAdapter = async (...args) => {
				const adapter = await request(...args);
				if (!adapter) return adapter;
				const requestDevice = adapter.requestDevice.bind(adapter);
				adapter.requestDevice = async (...args) => {
					const device = await requestDevice(...args);
					gpuTest.devices.push(device);
					device.addEventListener('uncapturederror', (e) => gpuTest.errors.push(e.error.message));
					const create = device.createTexture.bind(device);
					device.createTexture = (descriptor) => {
						const texture = create({ ...descriptor, usage: descriptor.usage | GPUTextureUsage.COPY_SRC });
						gpuTest.textures.push({ texture, descriptor });
						return texture;
					};
					return device;
				};
				return adapter;
			};
		});
		await page.goto((process.env.WEBGPU_URL || 'http://localhost:8000/') + '?renderer=wgpu');
		await page.waitForFunction(() => app.world && app.renderer);
		assert.notEqual(await page.evaluate(() => app.renderer.presentation), 'cpu', 'WebGPU required, not silent CPU fallback');
		const metrics = await page.evaluate(async () => {
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			const close = (a, b, tolerance = 0.002) => {
				if (Math.abs(a - b) > tolerance) throw Error(`Pixel mismatch: ${a} vs ${b}`);
			};
			const half = (v) => {
				const sign = v & 0x8000 ? -1 : 1;
				const exponent = (v >> 10) & 31, fraction = v & 1023;
				return sign * (exponent ? 2 ** (exponent - 15) * (1 + fraction / 1024) : 2 ** -14 * fraction / 1024);
			};
			const sample = async (device, texture, x = 32, y = 32, level = 0) => {
				const buffer = device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
				const encoder = device.createCommandEncoder();
				encoder.copyTextureToBuffer({ texture, mipLevel: level, origin: [x, y] }, { buffer, bytesPerRow: 256 }, [1, 1]);
				device.queue.submit([encoder.finish()]);
				await buffer.mapAsync(GPUMapMode.READ);
				const result = Array.from(new Uint16Array(buffer.getMappedRange(), 0, 4), half);
				buffer.unmap(); buffer.destroy();
				return result;
			};
			const canvas = document.createElement('canvas');
			canvas.style.width = canvas.style.height = '64px';
			document.body.append(canvas);
			const start = gpuTest.textures.length;
			const renderer = await createWgpuRenderer(canvas);
			if (!renderer) throw Error('Fixture renderer setup failed');
			const device = gpuTest.devices.at(-1);
			const layer = (r, g, b, a = 255) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let i = 0; i < pix.length; i += 4) pix.set([r, g, b, a], i);
				return { pix, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0, blend: 'normal', dirty: true };
			};
			const front = layer(0, 255, 0, 128), back = layer(255, 0, 0);
			front.opacity = 0.5;
			const world = { layers: [front, back], bg: '#000000', fade: 0, shadow: 0 };
			renderer.render(world);
			const targets = gpuTest.textures.slice(start).filter((t) => t.descriptor.size[0] === 64 && t.descriptor.format === 'rgba16float');
			const blended = await sample(device, targets[0].texture);
			close(blended[0], 1 - 128 / 255 * 0.5); close(blended[1], 128 / 255 * 0.5); close(blended[2], 0);
			world.fade = 0.3; world.shadow = 0.4;
			renderer.render(world);
			const shadowed = await sample(device, targets[0].texture);
			const coverage = 128 / 255 * 0.5;
			close(shadowed[0], 0.7 * (1 - 0.4 * coverage) * (1 - coverage)); close(shadowed[1], coverage);
			world.fade = world.shadow = 0;
			front.blend = back.blend = 'add'; front.opacity = 1;
			front.pix.fill(255); front.dirty = true;
			back.pix.fill(255); back.dirty = true;
			renderer.render(world);
			const hdr = await sample(device, targets[0].texture);
			close(hdr[0], 2); close(hdr[1], 2); close(hdr[2], 2);
			const snapshot = await renderer.snapshot();
			const savedPixels = snapshot.getContext('2d').getImageData(0, 0, 64, 64).data;
			const encodeByte = v => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
			for (const [x, y] of [[32, 32], [0, 0], [63, 63]]) {
				const radius = Math.hypot(x + 0.5 - 32, y + 0.5 - 32) / Math.hypot(32, 32);
				const radiance = 2 * (1 - Math.min(1, Math.max(0, (radius - 0.3) / 0.6)) * 0.3);
				const expected = encodeByte(radiance / Math.sqrt(1 + radiance * radiance));
				close(savedPixels[(y * 64 + x) * 4], expected, 1);
			}


			// A transparent blue texel contributes no blue to the premultiplied mip.
			for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) front.pix.set(x % 2 ? [0, 0, 255, 0] : [255, 0, 0, 255], (y * TILE + x) * 4);
			front.dirty = true; renderer.render(world);
			const layerTextures = gpuTest.textures.slice(start).filter((t) => t.descriptor.mipLevelCount === 11 && t.descriptor.format === 'rgba16float');
			const mip = await sample(device, layerTextures[1].texture, 0, 0, 1);
			close(mip[0], 0.5); close(mip[1], 0); close(mip[2], 0); close(mip[3], 0.5);

			const cpuCanvas = document.createElement('canvas');
			cpuCanvas.style.width = cpuCanvas.style.height = '64px'; document.body.append(cpuCanvas);
			const cpu = createRenderer(cpuCanvas);
			const s = { generated: true, size: 128, lx: 3, ly: 5, ux: 3, uy: 5, lower: new Uint8Array(128 * 128), upper: new Uint8Array(128 * 128) };
			for (let i = 0; i < s.lower.length; i++) {
				s.lower[i] = (i * 17 + (i >> 7) * 37) & 255;
				const x = i % 128, y = i >> 7;
				s.upper[i] = x > 16 && x < 48 && y > 16 && y < 48 ? s.lower[i] : 255 - s.lower[i];
			}
			const pixels = (source) => {
				const copy = document.createElement('canvas'); copy.width = copy.height = 64;
				const ctx = copy.getContext('2d'); ctx.drawImage(source, 0, 0);
				return ctx.getImageData(0, 0, 64, 64).data;
			};
			let maxDifference = 0;
			for (const shift of [0, 7, 0.25]) {
				s.ux = s.lx + shift; s.uy = s.ly + shift;
				Object.assign(matchScene, s); cpu.refreshMatch(); cpu.renderMatch(s);
				renderer.renderMatch(s);
				const actual = pixels(canvas), expected = pixels(cpuCanvas);
				const exported = pixels(await renderer.snapshot());
				for (let i = 0; i < actual.length; i++) close(exported[i], actual[i], 1);
				let sum = 0;
				for (let i = 0; i < actual.length; i += 4) { const delta = Math.abs(actual[i] - expected[i]); maxDifference = Math.max(maxDifference, delta); sum += delta; }
				if (sum / 4096 > 1.5) throw Error(`Match parity shift=${shift} mean=${sum / 4096}`);
				if (!shift) for (let x = 0; x < 16; x++) close(actual[x * 4], 127.5, 1);
			}
			const sdrCanvas = document.createElement('canvas');
			sdrCanvas.style.width = sdrCanvas.style.height = '64px'; document.body.append(sdrCanvas);
			const context = sdrCanvas.getContext('webgpu'), configure = context.configure.bind(context);
			context.configure = (config) => {
				if (config.format === 'rgba16float') throw Error('SDR fixture');
				configure(config);
			};
			const sdr = await createWgpuRenderer(sdrCanvas, null, { exposure: 4, headroom: 4 });
			if (sdr?.presentation !== 'sdr') throw Error('Expected SDR fallback');
			sdr.renderMatch(s); renderer.renderMatch(s);
			const sdrPixels = pixels(sdrCanvas), hdrPixels = pixels(canvas);
			for (let i = 0; i < sdrPixels.length; i++) close(sdrPixels[i], hdrPixels[i], 1);
			const exportedMatch = pixels(await sdr.snapshot());
			for (let i = 0; i < sdrPixels.length; i++) close(exportedMatch[i], sdrPixels[i], 1);
			sdr.render(world);
			const sdrExport = pixels(await sdr.snapshot());
			const atCenter = (32 * 64 + 32) * 4;
			close(sdrExport[atCenter + 1], encodeByte(16 / Math.sqrt(1 + 24 * 24)), 1);
			sdr.dispose(); sdrCanvas.remove();
			renderer.dispose(); cpu.dispose(); canvas.remove(); cpuCanvas.remove();
			return { blendRed: blended[0], hdrPeak: hdr[0], mipRed: mip[0], matchMaxDifference: maxDifference };
		});
		await page.evaluate(async () => {
			app.matchGenerate();
			const expected = JSON.stringify(captureScene());
			const image = document.createElement('canvas'); image.width = image.height = 1;
			const bytes = Uint8Array.from(atob(image.toDataURL().split(',')[1]), (c) => c.charCodeAt(0));
			const file = new File([embedPNGScene(bytes, JSON.parse(expected))], 'scene.png', { type: 'image/png' });
			await openScenePNG(file);
			if (JSON.stringify(captureScene()) !== expected) throw Error('GPU import changed scene data');
			if (document.getElementById('btn-save').disabled) throw Error('GPU export should be enabled');
		});
		await page.evaluate(() => {
			app.world.layers[0].painted = true;
			app.world.layers[0].pix[0] = 77;
			app.world.layers[0].pix[3] = 128;
			app.world.layers[0].dirty = true;
		});
		const exportedScene = await page.evaluate(() => JSON.parse(JSON.stringify(captureScene())));
		const downloadPromise = page.waitForEvent('download');
		await page.locator('#btn-save').click();
		const stream = await (await downloadPromise).createReadStream();
		const parts = [];
		for await (const part of stream) parts.push(part);
		const saved = Buffer.concat(parts);
		assert.deepEqual(extractPNGScene(saved), exportedScene);
		const restored = await page.evaluate(async (base64) => {
			app.newScene();
			const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
			await openScenePNG(new File([bytes], 'gpu-scene.png', { type: 'image/png' }));
			return JSON.parse(JSON.stringify(captureScene()));
		}, saved.toString('base64'));
		assert.deepEqual(restored, exportedScene);

		assert.deepEqual(await page.evaluate(() => gpuTest.errors), []);
		assert.deepEqual(errors, []);
		const original = await page.evaluate(async () => {
			const world = app.world;
			world.layers[0].ox = 73;
			window.savedWorld = world;
			gpuTest.devices[0].destroy();
			return { paused: app.paused };
		});
		await page.waitForFunction(() => app.renderer.presentation === 'cpu');
		assert.equal(await page.evaluate(() => app.world === savedWorld && app.world.layers[0].ox === 73 && !document.getElementById('btn-save').disabled), true);
		assert.equal(await page.evaluate(() => app.paused), original.paused);
		console.log(JSON.stringify({ ...metrics, validationErrors: errors.length, fallback: 'cpu', gpuPngRoundtrip: 'pass', browser: await browser.version() }));
	} finally {
		await browser.close();
	}
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
