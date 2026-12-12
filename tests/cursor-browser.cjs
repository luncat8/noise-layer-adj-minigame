// owns: real pointer, touch and editable PNG checks for the cursor light
// edit for: screen-space gestures, sprite coverage, placement and cancellation regressions
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const { launch } = require('./chromium-launch.cjs');

async function run() {
	const browser = await launch();
	try {
		const dpr = Number(process.env.TEST_DPR || 1);
		const page = await browser.newPage({ viewport: { width: 512, height: 288 }, deviceScaleFactor: dpr, hasTouch: true });
		const errors = [];
		page.on('pageerror', e => errors.push(e.message));
		await page.goto(pathToFileURL('index.html').href + '?renderer=wgpu');
		await page.waitForFunction(() => app.world && app.renderer);
		assert.equal(await page.evaluate(() => app.renderer.has3D), true, 'WebGPU required');
		await page.evaluate(() => {
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			app.toggleUi(false);
			// Black emission glass isolates the depth-tested bulb from its reflected light.
			const w = app.world;
			w.layers.length = 1;
			const layer = w.layers[0];
			layer.painted = layer.dirty = true;
			new Uint32Array(layer.pix.buffer).fill(0xff000000);
			layer.sdf = layer.contourSdf = layer.normalField = layer.mesh3d = null;
			layer.material = { ...defaultMaterial(), thickness: 0.07 };
			w.bg = '#000000'; w.lights = []; w.shadow = 0;
			w.lighting = { ...defaultLighting(), depthScale: 0.14 };
			const recipe = BUILTIN_PRESETS.find(p => p.id === '3d-gilded-orbit-2');
			app.restoreCamera(recipe.camera);
			applyPresetCursor(recipe);
			app.setMode('scene3d');
			app.renderNow();
		});
		const bulb = async (x, y) => {
			const result = await page.evaluate(async () => {
				app.renderNow();
				const c = await app.renderer.snapshot();
				const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
				let sum = 0, u = 0, v = 0;
				for (let i = 0; i < pixels.length; i += 4) {
					const r = pixels[i];
					sum += r;
					u += (i / 4 % c.width + 0.5) * r;
					v += (Math.floor(i / 4 / c.width) + 0.5) * r;
				}
				return { x: u / sum / devicePixelRatio, y: v / sum / devicePixelRatio, sum, z: cursorLight.z, i: cursorLight.i };
			});
			assert.ok(result.sum > 0, `bulb disappeared at ${x},${y}`);
			assert.ok(Math.hypot(result.x - x, result.y - y) < 0.3, `expected bulb at ${x},${y}, got ${JSON.stringify(result)}`);
			return result;
		};
		await page.mouse.move(392, 113);
		await bulb(392, 113);
		await page.keyboard.down('Shift');
		await page.mouse.move(392, 153);
		assert.equal((await bulb(392, 113)).z, 0.1);
		await page.mouse.move(364, 153);
		await page.keyboard.up('Shift');
		// Chromium converts the injected device-pixel wheel delta to CSS pixels.
		await page.mouse.wheel(0, 100 * dpr);
		await page.waitForFunction(() => cursorLight.z > 0.1);
		const before = await bulb(364, 113);
		assert.equal(before.z, 0.35);
		await page.keyboard.down('Control');
		await page.mouse.move(204, 153, { steps: 4 });
		await page.keyboard.up('Control');
		const smaller = await bulb(364, 113);
		assert.equal(smaller.i, before.i);
		assert.ok(smaller.sum < before.sum);

		await page.mouse.click(498, 21);
		const [light] = await page.evaluate(() => app.world.lights);
		assert.deepEqual([light.x, light.y, light.sourceRadius], [1, 0, 0.26]);
		const download = page.waitForEvent('download');
		await page.evaluate(() => saveScenePNG());
		const buffer = await readFile(await (await download).path());
		await page.evaluate(() => { app.world.lights = []; });
		await page.locator('#png-input').setInputFiles({ name: 'cursor.png', mimeType: 'image/png', buffer });
		await page.waitForFunction(() => !sceneFile.busy);
		assert.deepEqual(await page.evaluate(() => app.world.lights), [light], 'a corner placement must reopen');

		await page.evaluate(() => {
			app.world.lights = [];
			for (let i = 0; i < MAX_LIGHTS; i++) spawnLight(app.world, 0.2, 0.2, 0, 0);
			cursorLight.radius = 0.02;
		});
		// Input after a resize can precede the first render at the new aspect ratio.
		await page.setViewportSize({ width: 480, height: 288 });
		await page.mouse.move(340, 144);
		await bulb(340, 144);
		await page.setViewportSize({ width: 512, height: 288 });
		for (const x of [256, 256.5, 257]) {
			await page.mouse.move(x, 144);
			await bulb(x, 144);
		}
		// The sticky stage has a bottom border outside its drawing area.
		await page.evaluate(() => app.toggleUi(true));
		await page.mouse.move(250, 173);
		await bulb(250, 173);
		await page.evaluate(() => { app.toggleUi(false); app.world.lights = []; });
		await page.mouse.down();
		await page.evaluate(() => window.dispatchEvent(new Event('blur')));
		await page.mouse.up();
		const cdp = await page.context().newCDPSession(page);
		const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
		const a = { x: 160, y: 140, id: 1 }, b = { x: 300, y: 140, id: 2 };
		await touch('touchStart', a);
		await touch('touchCancel');
		await touch('touchStart', a, b);
		b.x += 70;
		await touch('touchMove', a, b);
		await touch('touchEnd', b);
		a.x += 20;
		await touch('touchMove', a);
		await touch('touchEnd');
		const camera = await page.evaluate(() => captureCamera3d(app.camera));
		assert.ok(Math.abs(camera.distance - 1.85 * 140 / 210) < 1e-5, 'pinch changes camera distance');
		assert.ok(Math.abs(camera.yaw - (-0.4632 + 20 * 0.008)) < 1e-5, 'one remaining finger orbits without jumping');
		assert.equal(await page.evaluate(() => app.world.lights.length), 0, 'interrupted drags and pinches are not taps');
		await page.touchscreen.tap(256, 144);
		assert.equal(await page.evaluate(() => app.world.lights.length), 1, 'a subsequent tap still places one light');

		await page.mouse.move(318, 113);
		await page.mouse.down();
		await page.evaluate(() => app.switchView('solid'));
		await page.mouse.up();
		assert.equal(await page.evaluate(() => app.world.lights.length), 1, 'changing view cancels a held press');
		for (const view of ['solid', 'flat']) {
			await page.evaluate(view => {
				app.switchView(view);
				app.world.lights = [];
				Object.assign(cursorLight, { on: true, z: 0, i: 0.3, radius: 0.26 });
			}, view);
			await page.mouse.move(370, 140);
			await page.keyboard.down('Control');
			await page.mouse.down();
			await page.mouse.move(210, 140, { steps: 4 });
			await page.mouse.up();
			await page.keyboard.up('Control');
			const state = await page.evaluate(() => ({ ...cursorLight, count: app.world.lights.length }));
			assert.equal(state.count, 0, `${view}: a Ctrl-drag is not a click`);
			assert.equal(state.i, 0.3);
			assert.ok(Math.abs(state.radius - 0.26 * Math.exp(-0.96)) < 1e-9);
			await page.keyboard.down('Control');
			await page.mouse.down();
			await page.mouse.move(209, 140);
			await page.mouse.up();
			await page.keyboard.up('Control');
			assert.equal(await page.evaluate(() => app.world.lights.length), 0, `${view}: a 1px resize must not place a light`);
			await page.mouse.down();
			await page.evaluate(() => window.dispatchEvent(new Event('blur')));
			await page.mouse.up();
			assert.equal(await page.evaluate(() => app.world.lights.length), 0, `${view}: blur cancels the press`);
			await page.mouse.click(210, 140);
			assert.equal(await page.evaluate(() => app.world.lights.length), 1, `${view}: an ordinary click places one light`);
		}
		assert.deepEqual(errors, []);
		console.log(JSON.stringify({ dpr, bulb: [smaller.x, smaller.y], depth: smaller.z, corner: [light.x, light.y], pinch: camera.distance }));
	} finally {
		await browser.close();
	}
}

run().catch(error => { console.error(error); process.exitCode = 1; });
