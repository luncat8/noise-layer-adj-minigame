// owns: real CPU/WebGPU projected-shadow geometry and source-isolation regressions
// edit for: source-local masks, coverage, motion, resize and light-panel interaction checks
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const { launch } = require('./chromium-launch.cjs');

(async () => {
	const browser = await launch();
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
			const flatControls = async (renderer, canvas) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4), rgba = new Uint32Array(pix.buffer);
				for (let y = 0; y < TILE; y++) rgba.fill(0xff404040, y * TILE, y * TILE + TILE / 4);
				const layer = { pix, dirty: true, visible: true, opacity: 1, blend: 'normal', scale: 256 / SPAN, ox: 0, oy: 0, material: defaultMaterial() };
				const lighting = { ...defaultLighting(), softness: 0 };
				const scene = { layers: [layer], bg: '#141820', fade: 0, shadow: 0, lighting, lightShadow: 'off', lights: [{ x: 0.8, y: 0.5, z: 0, i: 0.5, radius: 0.2 }] };
				const sample = async () => {
					renderer.render(scene);
					const image = renderer.snapshot ? await renderer.snapshot() : canvas;
					const row = image.getContext('2d').getImageData(0, image.height / 2, image.width, 1).data;
					const at = x => row[4 * Math.floor(x * image.width / 128)];
					return { interior: at(32), band: at(61), edge: at(63), hole: at(72), glow: at(91) };
				};
				const base = await sample();
				lighting.ambient = 0.5;
				const fill = await sample();
				if (fill.interior < base.interior + 5) throw Error('Flat ambient did not brighten the layer');
				close(fill.hole, base.hole, 1, 'ambient stays out of the hole');
				lighting.ambient = 0; lighting.softness = 0.04;
				const soft = await sample();
				if (soft.glow < base.glow + 5) throw Error('Flat softness did not widen the falloff');
				close(soft.hole, base.hole, 1, 'softness keeps the light footprint bounded');
				lighting.softness = 0; layer.material.rim = 1;
				const narrow = await sample();
				if (narrow.edge < base.edge + 10) throw Error('Flat rim did not highlight the contour');
				for (const key of ['interior', 'band', 'hole']) close(narrow[key], base[key], 1, 'rim leaked into ' + key);
				lighting.rimWidth = 16;
				const wide = await sample();
				if (wide.band < base.band + 10) throw Error('wider Flat rim did not extend inward');
				lighting.rimWidth = 0;
				close((await sample()).edge, base.edge, 1, 'zero width removes rim');
				lighting.rimWidth = 16;
				const light = scene.lights.pop();
				close((await sample()).edge, base.edge, 1, 'unlit contour stays dark');
				scene.lights.push(light);
				layer.ox = 32;
				if ((await sample()).interior < base.interior + 10) throw Error('moving the layer must move its rim');
				rgba.fill(0xff404040);
				layer.dirty = true; layer.sdf = null;
				close((await sample()).interior, base.interior, 1, 'filling the hole removes the rim at the tile seam');
				return { ambient: fill.interior - base.interior, softness: soft.glow - base.glow, rim: narrow.edge - base.edge, width: wide.band - base.band };
			};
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
				scene.lights = [{ ...light, radius: 0.1 }];
				close(await red(), 0, 0.002, 'the probe falls outside the smaller Flat bulb');
				scene.lights = [light];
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
				outcomes.push({ gpu, background, otherLight, unshadowed, partial, flat: await flatControls(renderer, canvas) });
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
