// owns: temporal WebGPU layer-transform and application animation regressions
// edit for: independent layer motion, paused edits, wrap, DPR and renderer comparisons
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright-core');

async function run() {
	const bundled = process.env.CHROMIUM_PATH ? null : (await import('@sparticuz/chromium')).default;
	const args = process.env.CHROMIUM_ARGS ? JSON.parse(process.env.CHROMIUM_ARGS) : [...(bundled ? bundled.args : ['--no-sandbox']), '--enable-unsafe-webgpu'];
	const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || await bundled.executablePath(), args, headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: Number(process.env.TEST_DPR || 1) });
		if (process.env.RENDERER_PATH) {
			const source = await fs.readFile(process.env.RENDERER_PATH, 'utf8');
			await page.route('**/renderer-wgpu.js', (route) => route.fulfill({ contentType: 'application/javascript', body: source }));
		}
		await page.addInitScript(() => {
			window.motionTest = { devices: [], textures: [], errors: [] };
			const request = navigator.gpu.requestAdapter.bind(navigator.gpu);
			navigator.gpu.requestAdapter = async (...args) => {
				const adapter = await request(...args);
				if (!adapter) return adapter;
				const requestDevice = adapter.requestDevice.bind(adapter);
				adapter.requestDevice = async (...args) => {
					const device = await requestDevice(...args);
					motionTest.devices.push(device);
					device.addEventListener('uncapturederror', (e) => motionTest.errors.push(e.error.message));
					const create = device.createTexture.bind(device);
					device.createTexture = (descriptor) => {
						const texture = create({ ...descriptor, usage: descriptor.usage | GPUTextureUsage.COPY_SRC });
						motionTest.textures.push({ texture, descriptor });
						return texture;
					};
					return device;
				};
				return adapter;
			};
		});
		const pageErrors = [];
		page.on('pageerror', (e) => pageErrors.push(e.message));
		await page.goto((process.env.WEBGPU_URL || 'http://localhost:8000/') + '?renderer=wgpu');
		await page.waitForFunction(() => app.world && app.renderer);
		assert.notEqual(await page.evaluate(() => app.renderer.presentation), 'cpu');
		const metrics = await page.evaluate(async () => {
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			const half = (v) => {
				const exponent = (v >> 10) & 31, fraction = v & 1023;
				return (v & 0x8000 ? -1 : 1) * (exponent ? 2 ** (exponent - 15) * (1 + fraction / 1024) : 2 ** -14 * fraction / 1024);
			};
			const canvas = document.createElement('canvas');
			canvas.style.width = canvas.style.height = '64px';
			document.body.append(canvas);
			const renderer = await createWgpuRenderer(canvas);
			if (!renderer) throw Error('Fixture renderer setup failed');
			const device = motionTest.devices.at(-1);
			const dpr = Math.min(devicePixelRatio, 2);
			const makeLayer = (front) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
					const i = (y * TILE + x) * 4;
					pix[i] = !front && x < TILE / 2 ? 255 : 0;
					pix[i + 1] = front && y < TILE / 2 ? 255 : 0;
					pix[i + 3] = front ? 128 : 255;
				}
				return { pix, visible: true, opacity: 1, scale: 0.125, ox: 0, oy: 0, blend: 'normal', dirty: true };
			};
			const front = makeLayer(true), back = makeLayer(false);
			const world = { layers: [front, back], bg: '#000000', fade: 0, shadow: 0 };
			renderer.render(world);
			const scene = motionTest.textures.find((t) => t.descriptor.format === 'rgba16float' && t.descriptor.size[0] === 64 * dpr).texture;
			const sample = async () => {
				const buffer = device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
				const encoder = device.createCommandEncoder();
				encoder.copyTextureToBuffer({ texture: scene, origin: [8 * dpr, 8 * dpr] }, { buffer, bytesPerRow: 256 }, [1, 1]);
				device.queue.submit([encoder.finish()]);
				await buffer.mapAsync(GPUMapMode.READ);
				const values = Array.from(new Uint16Array(buffer.getMappedRange(), 0, 4), half);
				buffer.unmap(); buffer.destroy();
				return values;
			};
			const initial = await sample();
			back.ox = 32; renderer.render(world);
			const backMoved = await sample();
			back.ox = 0; front.oy = 32; renderer.render(world);
			const frontMoved = await sample();
			front.oy = 64; renderer.render(world);
			const wrapped = await sample();
			renderer.dispose(); canvas.remove();
			return { initial, backMoved, frontMoved, wrapped, dpr };
		});
		console.log(JSON.stringify({ renderer: process.env.RENDERER_PATH || 'working-tree', ...metrics }));
		const close = (a, b) => assert.ok(Math.abs(a - b) < 0.002, `${a} != ${b}`);
		close(metrics.initial[0], 127 / 255); close(metrics.initial[1], 128 / 255);
		close(metrics.backMoved[0], 0); close(metrics.backMoved[1], metrics.initial[1]);
		close(metrics.frontMoved[0], metrics.initial[0]); close(metrics.frontMoved[1], 0);
		for (let i = 0; i < 4; i++) close(metrics.wrapped[i], metrics.initial[i]);
		assert.deepEqual(await page.evaluate(() => motionTest.errors), []);

		// Use RAF timestamps rather than wall-clock delays: the actual app loop must advance visible pixels.
		const animation = await page.evaluate(async () => {
			app.setMode('playground'); app.toggleUi(false);
			loadBuiltinPreset('classic');
			const copy = document.createElement('canvas'); copy.width = 128; copy.height = 128;
			const ctx = copy.getContext('2d');
			const pixels = () => { ctx.drawImage(document.getElementById('canv'), 0, 0, 128, 128); return ctx.getImageData(0, 0, 128, 128).data; };
			const delta = (a, b) => { let sum = 0; for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]); return sum / (a.length / 4); };
			app.renderNow(); const first = pixels(); const ox = app.world.layers[0].ox;
			let resolveFrame, pausedAt = 0, moving, moved, pausedPose;
			const frame = new Promise((resolve) => { resolveFrame = resolve; });
			const finish = (now) => {
				if (now - start < 600) { requestAnimationFrame(finish); return; }
				if (!pausedAt) {
					app.togglePause(true); app.renderNow();
					moving = pixels(); moved = app.world.layers[0].ox !== ox;
					pausedPose = app.world.layers[0].ox; pausedAt = now;
				}
				if (now - pausedAt < 150) { requestAnimationFrame(finish); return; }
				cancelAnimationFrame(app.anim); app.renderNow();
				resolveFrame({ moved, movingDelta: delta(first, moving), pausedDelta: delta(moving, pixels()), pausedPoseHeld: app.world.layers[0].ox === pausedPose });
			};
			const start = performance.now();
			app.togglePause(false); app.lastTime = start; app.startLoop(app.renderer);
			requestAnimationFrame(finish);
			return frame;
		});
		assert.equal(animation.moved, true);
		assert.ok(animation.movingDelta > 1, 'running app must visibly change pixels');
		assert.equal(animation.pausedDelta, 0);
		assert.equal(animation.pausedPoseHeld, true);
		assert.deepEqual(pageErrors, []);
		console.log(JSON.stringify({ animation, gpuErrors: await page.evaluate(() => motionTest.errors) }));
	} finally {
		await browser.close();
	}
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
