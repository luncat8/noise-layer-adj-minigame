// owns: real CPU/WebGPU projected-shadow geometry and source-isolation regressions
// edit for: source-local masks, coverage, motion, resize and light-panel interaction checks
const { chromium } = require('playwright-core');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
	let executablePath = process.env.CHROMIUM_PATH;
	let args = ['--no-sandbox', '--enable-unsafe-webgpu'];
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
		await page.click('#btn-pause');
		await page.click('#btn-scene');
		assert.equal(await page.locator('#scene-panel').isVisible(), true);
		await page.click('#btn-light');
		assert.equal(await page.locator('#scene-panel').isVisible(), false);
		assert.equal(await page.locator('#light-panel').isVisible(), true);
		assert.equal(await page.locator('#panel-box').isVisible(), false);
		const result = await page.evaluate(async () => {
			cancelAnimationFrame(app.anim);
			const gpuErrors = [], textures = [];
			let device;
			const requestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
			navigator.gpu.requestAdapter = async () => {
				const adapter = await requestAdapter();
				if (!adapter) return null;
				const requestDevice = adapter.requestDevice.bind(adapter);
				adapter.requestDevice = async () => {
					device = await requestDevice();
					device.addEventListener('uncapturederror', e => gpuErrors.push(e.error.message));
					const createTexture = device.createTexture.bind(device);
					device.createTexture = descriptor => {
						const texture = createTexture({ ...descriptor, usage: descriptor.usage | GPUTextureUsage.COPY_SRC });
						const destroy = texture.destroy.bind(texture);
						texture.destroy = () => { texture.testDestroyed = true; destroy(); };
						textures.push(texture);
						return texture;
					};
					return device;
				};
				return adapter;
			};
			const close = (a, b, tolerance, label) => {
				if (Math.abs(a - b) > tolerance) throw Error(`${label}: ${a} != ${b}`);
			};
			const half = v => (v & 32768 ? -1 : 1) * ((v >> 10 & 31) ? 2 ** ((v >> 10 & 31) - 15) * (1 + (v & 1023) / 1024) : 2 ** -14 * (v & 1023) / 1024);
			const outcomes = [];
			for (const gpu of [false, true]) {
				const canvas = document.createElement('canvas');
				canvas.style.cssText = 'width:128px;height:128px';
				document.body.append(canvas);
				const start = textures.length;
				const renderer = gpu ? await createWgpuRenderer(canvas) : createRenderer(canvas);
				if (!renderer) throw Error('WebGPU required, no silent fallback');
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = Math.ceil(TILE * 0.45); x < TILE * 0.5; x++) pix[(y * TILE + x) * 4 + 3] = 255;
				const caster = { pix, dirty: true, visible: true, opacity: 1, blend: 'normal', scale: 128 / SPAN, ox: 0, oy: 0 };
				const scene = { layers: [caster], bg: '#000000', fade: 0, shadow: 0, lighting: { dim: true, background: false, deep: false }, lightShadow: 'projected', lights: [] };
				const light = { x: 0.42, y: 0.5, z: 0, i: 1 };
				const red = async (x = 72, y = 64) => {
					renderer.render(scene);
					const dpr = canvas.width / 128;
					if (!gpu) return canvas.getContext('2d').getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data[0] / 255;
					// One visible receiver attenuation selects E1; punches never change E's parity.
					const emission = textures.slice(start).filter(t => !t.testDestroyed && t.width === canvas.width && t.height === canvas.height && t.format === 'rgba16float')[3];
					const buffer = device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
					const encoder = device.createCommandEncoder();
					encoder.copyTextureToBuffer({ texture: emission, origin: [Math.floor(x * dpr), Math.floor(y * dpr)] }, { buffer, bytesPerRow: 256 }, [1, 1]);
					device.queue.submit([encoder.finish()]);
					await buffer.mapAsync(GPUMapMode.READ);
					const value = half(new Uint16Array(buffer.getMappedRange())[0]);
					buffer.unmap(); buffer.destroy();
					return value;
				};
				scene.lighting.background = true;
				const background = await red();
				scene.lights = [{ ...light, i: 0 }];
				close(await red(), background, 0.002, 'dark source must not shadow background');
				scene.lighting.background = false;
				scene.lights = [{ ...light, z: 1 }];
				const otherLight = await red();
				scene.lights.push({ ...light, i: 0 });
				close(await red(), otherLight, 0.002, 'dark source must not shadow another source');

				const second = { x: 0.55, y: 0.5, z: 0, i: 0.2 };
				scene.lights = [second];
				const independent = await red();
				scene.lights = [light, second];
				close(await red(), independent, 0.002, 'blocked light must not erase a live second source');
				scene.lights.reverse();
				close(await red(), independent, 0.002, 'equal-depth source order must not change shadows');

				scene.lights = [light];
				scene.lightShadow = 'off';
				const unshadowed = await red();
				if (unshadowed < 0.05) throw Error('Fixture has no light');
				scene.lightShadow = 'projected';
				close(await red(), 0, 0.002, 'opaque projected stripe');
				caster.opacity = 0.5;
				const partial = await red();
				close(partial, unshadowed * 0.5, gpu ? 0.002 : 2 / 255, 'half-opacity transmission');
				caster.opacity = 1;
				for (let i = 3; i < pix.length; i += 4) if (pix[i]) pix[i] = 128;
				caster.dirty = true;
				close(await red(), unshadowed * (1 - 128 / 255), gpu ? 0.002 : 2 / 255, 'fractional texture alpha transmission');
				for (let i = 3; i < pix.length; i += 4) if (pix[i]) pix[i] = 255;
				caster.dirty = true;
				caster.blend = 'screen';
				close(await red(), 0, 0.002, 'coverage casts shadows independently of blend mode');
				caster.blend = 'normal';
				caster.ox = 8;
				close(await red(), unshadowed, 0.002, 'moving caster shifts projection by f times origin');
				caster.ox = 0;
				caster.visible = false;
				renderer.render(scene);
				// Sample presentation here because hiding changes the emission ping-pong parity.
				const output = gpu ? await renderer.snapshot() : canvas;
				if (output.getContext('2d').getImageData(Math.floor(72 * canvas.width / 128), Math.floor(64 * canvas.height / 128), 1, 1).data[0] < 5) throw Error('Hidden caster still blocks light');
				caster.visible = true;
				canvas.style.cssText = 'width:160px;height:160px';
				renderer.render(scene);
				canvas.style.cssText = 'width:128px;height:128px';
				close(await red(), 0, 0.002, 'resize rebuilds projected source target');
				outcomes.push({ gpu, background, otherLight, unshadowed, partial });
				if (renderer.dispose) renderer.dispose();
				canvas.remove();
			}
			if (gpuErrors.length) throw Error(gpuErrors.join('\n'));
			return outcomes;
		});
		assert.deepEqual(errors, []);
		for (const outcome of result) console.log(JSON.stringify({ dpr: Number(process.env.TEST_DPR || 1), ...outcome }));
	} finally {
		await browser.close();
	}
})().catch(error => { console.error(error); process.exitCode = 1; });
