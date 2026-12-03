// owns: real-browser file-protocol integration and canvas pixel checks
// edit for: studio smoke tests and alpha/wrapping regressions
const { chromium } = require('@playwright/test');
const binary = require('@sparticuz/chromium').default;
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
(async () => {
	const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || await binary.executablePath(), args: binary.args, headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
		const errors = [];
		page.on('pageerror', error => errors.push(error.message));
		await page.goto(pathToFileURL(path.resolve('index.html')).href);
		await page.waitForFunction(() => typeof studioControls !== 'undefined');
		assert.equal(await page.locator('.layer-button').count(), 4);
		await page.click('#play-toggle');
		const x = await page.evaluate(() => studioScene.current().x);
		await page.waitForTimeout(100);
		assert.equal(await page.evaluate(() => studioScene.current().x), x);
		await page.selectOption('#noise-kind', 'white');
		await page.selectOption('#color-mode', 'gray');
		await page.locator('#hole-amount').fill('70');
		assert.equal(await page.locator('#depth-fade').inputValue(), '25');
		await page.locator('#depth-fade').fill('40');
		await page.locator('#layer-opacity').fill('65');
		assert.equal(await page.evaluate(() => studioScene.depthFade), .4);
		await page.click('.layer-button:nth-child(4)');
		assert.ok(await page.locator('#depth-fade').isEnabled());
		assert.equal(await page.locator('#depth-fade').inputValue(), '40');
		await page.locator('#depth-fade').fill('25');
		await page.click('.layer-button:first-child');
		await page.selectOption('#tile-size', '64');
		assert.equal(await page.evaluate(() => studioScene.layers.every(layer => layer.tile.width === 64)), true);
		const pad = await page.locator('#vector-pad').boundingBox();
		await page.mouse.move(pad.x + 70, pad.y + 50); await page.mouse.down();
		await page.mouse.move(pad.x + 100, pad.y + 30); await page.mouse.up();
		assert.ok(await page.evaluate(() => studioScene.current().vx > 0 && studioScene.current().vy < 0));
		await page.locator('#vector-pad').focus(); await page.keyboard.press('Home');
		assert.equal(await page.evaluate(() => studioScene.current().vx), 0);
		await page.evaluate(() => {
			const layer = studioScene.current();
			const ctx = layer.tile.getContext('2d');
			ctx.clearRect(0, 0, 64, 64); layer.revision++;
			studioEditor.refresh();
		});
		await page.locator('#brush-alpha').fill('100');
		const tile = await page.locator('#tile-editor').boundingBox();
		await page.mouse.click(tile.x + 1, tile.y + tile.height / 2);
		assert.ok(await page.evaluate(() => studioScene.current().tile.getContext('2d').getImageData(63, 32, 1, 1).data[3] > 0), 'paint wraps to opposite edge');
		await page.selectOption('#brush-mode', 'erase');
		await page.mouse.click(tile.x + 1, tile.y + tile.height / 2);
		assert.equal(await page.evaluate(() => studioScene.current().tile.getContext('2d').getImageData(63, 32, 1, 1).data[3]), 0);
		await page.click('#focus-toggle'); assert.ok(await page.locator('#panel').isHidden());
		await page.keyboard.press('Escape'); assert.ok(await page.locator('#panel').isVisible());
		const compositing = await page.evaluate(() => {
			const scene = Scene.create(() => document.createElement('canvas'), true);
			for (const layer of scene.layers) {
				layer.tile.width = layer.tile.height = 64;
				layer.opacity = 1; layer.x = 0; layer.y = 0;
				const ctx = layer.tile.getContext('2d');
				ctx.fillStyle = '#ffffff';
				ctx.fillRect(layer.index * 16, 0, 16, 64);
				layer.revision++;
			}
			const canvas = document.createElement('canvas');
			const renderer = Renderer.create(canvas, scene);
			const context = canvas.getContext('2d');
			const result = [];
			for (const fade of [0, .25, .5, 1]) {
				scene.depthFade = fade; renderer.draw();
				result.push([0, 1, 2, 3].map(i => Array.from(context.getImageData(i * 16 + 8, 10, 1, 1).data)));
			}
			const edited = scene.layers[1];
			const ctx = edited.tile.getContext('2d');
			ctx.fillStyle = '#ff0000'; ctx.fillRect(16, 0, 16, 64); edited.revision++;
			scene.depthFade = .25; renderer.draw();
			const painted = Array.from(context.getImageData(24, 10, 1, 1).data);
			ctx.clearRect(16, 0, 16, 64);
			ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fillRect(16, 0, 16, 64); edited.revision++;
			renderer.draw();
			const translucent = Array.from(context.getImageData(24, 10, 1, 1).data);
			return { steps: result, painted, translucent };
		});
		const expected = [[255, 255, 255, 255], [255, 191, 128, 64], [255, 128, 0, 0], [255, 0, 0, 0]];
		for (let step = 0; step < expected.length; step++) {
			for (let layer = 0; layer < 4; layer++) {
				const pixel = compositing.steps[step][layer];
				for (let channel = 0; channel < 3; channel++) assert.ok(Math.abs(pixel[channel] - expected[step][layer]) <= 1);
				assert.equal(pixel[3], 255);
			}
		}
		assert.deepEqual(compositing.painted, [191, 0, 0, 255]);
		// Half-alpha white dimmed to 75% over #101f25, not made more transparent.
		for (const [channel, value] of [104, 111, 114].entries()) assert.ok(Math.abs(compositing.translucent[channel] - value) <= 1);
		const overlap = await page.evaluate(() => {
			const scene = Scene.create(() => document.createElement('canvas'), true);
			for (const layer of scene.layers) {
				layer.tile.width = layer.tile.height = 64;
				layer.x = layer.y = 0;
				layer.opacity = layer.index === 1 || layer.index === 2 ? 1 : 0;
				const ctx = layer.tile.getContext('2d');
				ctx.fillStyle = layer.index === 1 ? '#ffffff' : '#ff00ff';
				ctx.fillRect(0, 0, 64, 64);
				layer.revision++;
			}
			const canvas = document.createElement('canvas');
			const renderer = Renderer.create(canvas, scene);
			const context = canvas.getContext('2d');
			const samples = [];
			const front = scene.layers[1];
			const source = front.tile.getContext('2d');
			for (const dimming of [.25, 0, 1, .5, .25]) {
				scene.depthFade = dimming;
				renderer.draw();
				samples.push(Array.from(context.getImageData(8, 8, 1, 1).data));
			}
			const sourceAfter = Array.from(source.getImageData(8, 8, 1, 1).data);
			source.clearRect(0, 0, 16, 64); front.revision++;
			renderer.draw();
			const hole = Array.from(context.getImageData(8, 8, 1, 1).data);
			const solid = Array.from(context.getImageData(32, 8, 1, 1).data);
			return { samples, sourceAfter, hole, solid };
		});
		assert.deepEqual(overlap.samples, [[191, 191, 191, 255], [255, 255, 255, 255], [0, 0, 0, 255], [128, 128, 128, 255], [191, 191, 191, 255]]);
		assert.deepEqual(overlap.sourceAfter, [255, 255, 255, 255]);
		assert.deepEqual(overlap.hole, [128, 0, 128, 255]);
		assert.deepEqual(overlap.solid, [191, 191, 191, 255]);
		await page.screenshot({ path: '.artifacts/desktop.png', fullPage: true });
		await page.setViewportSize({ width: 390, height: 844 });
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		await page.screenshot({ path: '.artifacts/mobile.png', fullPage: true });
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.reload();
		assert.equal(await page.evaluate(() => studioScene.isPlaying()), false);
		await page.click('#play-toggle');
		assert.equal(await page.evaluate(() => studioScene.isPlaying()), true);
		assert.deepEqual(errors, []);
		console.log('browser_errors=0 file_protocol=pass controls=pass wrapped_brush=pass depth_dimming=pass alpha_preserved=pass opaque_overlap=pass mobile_overflow=0 reduced_motion=pass');
	} finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
