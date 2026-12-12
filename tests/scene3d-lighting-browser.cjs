// owns: software-WebGPU pixel checks for 3D lighting parity and side shadows
// edit for: deterministic 3D fixtures, control isolation and shadow regressions
const assert = require('node:assert/strict');
const { launch } = require('./chromium-launch.cjs');

async function run() {
	const browser = await launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 240 }, deviceScaleFactor: 1 });
		const pageErrors = [];
		page.on('pageerror', (error) => pageErrors.push(error.message));
		await page.addInitScript(() => {
			window.gpuTest = { errors: [] };
			const request = navigator.gpu.requestAdapter.bind(navigator.gpu);
			navigator.gpu.requestAdapter = async (...args) => {
				const adapter = await request(...args);
				if (!adapter) return adapter;
				const requestDevice = adapter.requestDevice.bind(adapter);
				adapter.requestDevice = async (...deviceArgs) => {
					const device = await requestDevice(...deviceArgs);
					device.addEventListener('uncapturederror', (event) => gpuTest.errors.push(event.error.message));
					return device;
				};
				return adapter;
			};
		});
		await page.goto((process.env.WEBGPU_URL || 'http://localhost:8000/') + '?renderer=wgpu');
		await page.waitForFunction(() => app.world && app.renderer);
		assert.equal(await page.evaluate(() => app.renderer.has3D), true, 'software WebGPU 3D pipeline required');
		const metrics = await page.evaluate(async () => {
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			cursorLight.on = false;
			const makeLayer = (front) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
					const i = (y * TILE + x) * 4;
					const inside = Math.hypot((x + 0.5) / TILE - 0.5, (y + 0.5) / TILE - 0.5) < 0.44;
					// A disk keeps the tile corners empty so the background glow has somewhere to show.
					const covered = inside && (!front || x < TILE * 0.52);
					pix[i] = front ? 220 : 40;
					pix[i + 1] = front ? 70 : 190;
					pix[i + 2] = front ? 45 : 210;
					pix[i + 3] = covered ? 255 : 0;
				}
				const material = defaultMaterial();
				material.thickness = 0.32; material.edge = 'rounded'; material.edgeWidth = 10; material.roughness = 0.42;
				return { pix, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0, blend: 'normal', dirty: true, lightAnchor: [0.5, 0.5], material };
			};
			const layers = [makeLayer(true), makeLayer(false)];
			const world = {
				layers, bg: '#101820', fade: 0, shadow: 0, lightShadow: 'offset', lights: [],
				lighting: { mode: 'emission', dim: false, background: false, deep: false, ambient: 0, depthScale: 0.24, softness: 0, quality: 'medium', indirect: 0, rimWidth: 4 },
			};
			app.world = world;
			app.mode = 'scene3d';
			document.body.dataset.mode = 'scene3d';
			app.camera = createCamera3d(world);
			app.camera.meshQuality = 'low'; app.camera.fog = 0;
			const render = async () => {
				app.renderNow();
				const canvas = await app.renderer.snapshot();
				return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
			};
			const diff = (a, b) => {
				let changed = 0, sum = 0;
				for (let i = 0; i < a.length; i += 4) {
					const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
					if (d) changed++;
					sum += d;
				}
				return { changed, mean: sum / (a.length / 4) };
			};
			const resetEmission = () => {
				world.lighting.mode = 'emission'; world.lighting.background = false; world.lighting.deep = false;
				world.lighting.ambient = 0; world.lighting.indirect = 0; world.lighting.softness = 0; world.lighting.quality = 'medium';
				world.fade = 0; world.shadow = 0; world.lightShadow = 'offset'; world.lights = [];
			};
			resetEmission();
			camera3dPreset(app.camera, 'hero');
			const emissionBase = await render();
			world.lighting.background = true;
			const background = diff(emissionBase, await render());
			world.lighting.background = false; world.lighting.deep = true;
			const deep = diff(emissionBase, await render());
			world.lighting.deep = false; world.fade = 0.85;
			const fade = diff(emissionBase, await render());
			world.fade = 0; world.shadow = 0.65;
			const dropShadow = diff(emissionBase, await render());
			world.shadow = 0; world.lighting.indirect = 1;
			const emissionBounce = diff(emissionBase, await render());

			resetEmission();
			world.lighting.mode = 'surface'; world.lighting.ambient = 0.16; world.lighting.softness = 0.85;
			world.lights = [{ x: 0.12, y: 0.42, z: 0.2, i: 1.4, color: [1, 0.88, 0.68], radius: 0.28 }];
			camera3dPreset(app.camera, 'side');
			const surfaceBase = await render();
			world.lighting.background = true;
			const surfaceBackground = diff(surfaceBase, await render());
			world.lighting.background = false; world.lighting.deep = true;
			const surfaceDeep = diff(surfaceBase, await render());
			world.lighting.deep = false; world.fade = 1;
			const surfaceFade = diff(surfaceBase, await render());
			world.fade = 0; world.shadow = 0.9;
			const surfaceDropShadow = diff(surfaceBase, await render());
			world.shadow = 0; world.lighting.indirect = 1;
			const bounce = diff(surfaceBase, await render());
			world.lighting.indirect = 0; world.lighting.quality = 'low';
			const qualityLow = await render();
			world.lighting.quality = 'high';
			const quality = diff(qualityLow, await render());
			world.lightShadow = 'off';
			const shadowsOff = await render();
			world.lightShadow = 'offset';
			const shadows = diff(shadowsOff, await render());

			// The ninth source must illuminate geometry, not just draw a tiny billboard.
			camera3dPreset(app.camera, 'top');
			world.lightShadow = 'off';
			while (world.lights.length < MAX_LIGHTS) spawnLight(world, 0.2, 0.2, 0, 0.05);
			const crowded = await render();
			Object.assign(cursorLight, { on: true, x: 0.6, y: 0.5, z: 0, i: 0.25, radius: 0.3 });
			const large = await render();
			cursorLightGesture(-500, 0, false, true, world.layers.length);
			const tiny = await render();
			const ninth = diff(crowded, tiny);
			const shrink = diff(large, tiny);
			shrink.maxIncrease = 0;
			for (let i = 0; i < large.length; i += 4) shrink.maxIncrease = Math.max(shrink.maxIncrease, tiny[i] - large[i]);
			cursorLightGesture(0, -40, false, true, world.layers.length);
			const brighten = diff(tiny, await render());
			return { background, deep, fade, dropShadow, emissionBounce, surfaceBackground, surfaceDeep, surfaceFade, surfaceDropShadow, bounce, quality, shadows, ninth, shrink, brighten };
		});
		assert.ok(metrics.ninth.changed > 1000, `the cursor must still light surfaces: ${JSON.stringify(metrics.ninth)}`);
		assert.ok(metrics.shrink.changed > 0 && metrics.shrink.changed < 1000 && metrics.shrink.maxIncrease <= 1, `Ctrl+left shrinks only the bulb: ${JSON.stringify(metrics.shrink)}`);
		assert.ok(metrics.brighten.changed > 1000, `Ctrl+up changes receiver lighting: ${JSON.stringify(metrics.brighten)}`);
		for (const key of ['background', 'deep', 'fade', 'dropShadow', 'bounce', 'quality', 'shadows']) assert.ok(metrics[key].changed > 20, `${key} must change 3D pixels: ${JSON.stringify(metrics[key])}`);
		for (const key of ['emissionBounce', 'surfaceDropShadow']) assert.equal(metrics[key].changed, 0, `${key} must stay quiet outside its mode: ${JSON.stringify(metrics[key])}`);
		for (const key of ['surfaceBackground', 'surfaceDeep', 'surfaceFade']) assert.ok(metrics[key].changed > 20, `${key} must reach Solid mode: ${JSON.stringify(metrics[key])}`);
		assert.deepEqual(await page.evaluate(() => gpuTest.errors), []);
		assert.deepEqual(pageErrors, []);
		console.log(JSON.stringify({ ...metrics, validationErrors: pageErrors.length, browser: await browser.version() }));
	} finally {
		await browser.close();
	}
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
