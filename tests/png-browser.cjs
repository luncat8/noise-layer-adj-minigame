// owns: real-browser offline PNG, built-in preset and mobile smoke checks for the fable page
// edit for: presets, download, file input, canvas fidelity and file:// regressions
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');
const { extractPNGScene, embedPNGScene, pngChunks, pngChecksum } = require('../png.js');

async function run() {
	const bundled = process.env.CHROMIUM_PATH ? null : (await import('@sparticuz/chromium')).default;
	const browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH || await bundled.executablePath(),
		args: bundled ? bundled.args.filter((arg) => arg !== '--disable-web-security') : ['--no-sandbox'],
		headless: true,
	});
	const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'drift-'));
	try {
		const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
		const errors = [];
		page.on('pageerror', (error) => errors.push(error.message));
		await page.context().setOffline(true);
		await page.goto(pathToFileURL(path.resolve('index.html')).href + '?renderer=cpu');

		assert.equal(await page.evaluate(() => controlState.autoPrecision), false);
		assert.equal(await page.evaluate(() => controlState.adaptiveTime), true);
		assert.equal(await page.evaluate(() => controlState.dial), 'follow');
		await page.evaluate(() => app.togglePause(true));

		const { BUILTIN_PRESETS } = require('../presets.js');
		assert.equal(await page.locator('#preset-select option').count(), BUILTIN_PRESETS.length + 1);
		for (const recipe of ['classic', 'direction', 'velocity', 'crosswind']) {
			await page.evaluate((id) => loadBuiltinPreset(id), recipe);
			const snap = await page.evaluate(() => JSON.parse(JSON.stringify(captureScene())));
			assert.equal(snap.paused, true);
		}

		await page.evaluate(() => {
			loadBuiltinPreset('openwindow');
			app.setMode('playground');
			app.world.layers[0].visible = false;
			app.world.layers[1].painted = true;
			app.world.layers[1].pix[0] = 222;
			app.world.layers[1].pix[3] = 180;
			app.world.layers[1].dirty = true;
			setDialMode('polar');
			setFine(true);
			setAssist('distance');
			controlState.autoPrecision = true;
			syncMatchControls();
			app.renderNow();
		});

		const expected = await page.evaluate(() => JSON.parse(JSON.stringify(captureScene())));
		const expectedImage = await page.evaluate(() => document.getElementById('canv').toDataURL());
		const downloadPromise = page.waitForEvent('download');
		await page.locator('#btn-save').click();
		const download = await downloadPromise;
		const saved = path.join(temporary, 'scene.png');
		await download.saveAs(saved);
		const bytes = await fs.readFile(saved);
		assert.deepEqual(extractPNGScene(bytes), expected);

		await page.evaluate(() => { app.newScene(); setFine(false); });
		await page.locator('#png-input').setInputFiles(saved);
		await page.locator('#hud-status').filter({ hasText: 'Editable scene restored.' }).waitFor();
		assert.deepEqual(await page.evaluate(() => JSON.parse(JSON.stringify(captureScene()))), expected);
		assert.equal(await page.evaluate(() => document.getElementById('canv').toDataURL()), expectedImage);

		const badImage = Buffer.from(bytes);
		const imageChunk = pngChunks(badImage).find((c) => c.type === 'IDAT');
		badImage.fill(0, imageChunk.start + 8, imageChunk.end - 4);
		badImage.writeUInt32BE(pngChecksum(badImage, imageChunk.start + 4, imageChunk.end - 4), imageChunk.end - 4);
		for (const [name, buf] of [
			['bad-image.png', badImage],
			['corrupt.png', Buffer.from(bytes.map((v, i) => (i === 40 ? v ^ 1 : v)))],
			['version.png', embedPNGScene(bytes, { ...expected, version: 1 })],
			['lighting.png', embedPNGScene(bytes, { ...expected, world: { ...expected.world, lighting: { dim: 'invalid' } } })],
		]) {
			await page.locator('#png-input').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(buf) });
			await page.locator('#hud-status[data-error="true"]').waitFor();
			assert.deepEqual(await page.evaluate(() => JSON.parse(JSON.stringify(captureScene()))), expected);
		}

		const texturePNG = await page.evaluate(() => {
			const canvas = document.createElement('canvas'); canvas.width = 16; canvas.height = 8;
			const ctx = canvas.getContext('2d'); ctx.fillStyle = 'rgba(220, 40, 80, 0.5)'; ctx.fillRect(0, 0, 16, 8);
			return canvas.toDataURL().split(',')[1];
		});
		await page.locator('#mode-match').click();
		const prior = await page.evaluate(() => JSON.parse(JSON.stringify({ world: captureWorldScene(app.world), match: captureMatchScene(), controls: captureMatchControls() })));
		await page.locator('#png-input').setInputFiles({ name: 'texture.png', mimeType: 'image/png', buffer: Buffer.from(texturePNG, 'base64') });
		await page.locator('#hud-status').filter({ hasText: 'Image applied to all playground layers' }).waitFor();
		const custom = await page.evaluate(() => JSON.parse(JSON.stringify({ mode: app.mode, scene: captureScene(), rgba: Array.from(app.world.layers[0].pix.subarray(0, 4)) })));
		assert.equal(custom.mode, 'playground');
		assert.equal(custom.scene.world.name, prior.world.name);
		assert.equal(custom.scene.world.textures.length, 1);
		assert.deepEqual(custom.scene.match, JSON.parse(JSON.stringify(prior.match)));
		assert.deepEqual(custom.scene.controls, JSON.parse(JSON.stringify(prior.controls)));
		assert.ok(custom.rgba[0] >= 218 && custom.rgba[0] <= 222 && custom.rgba[3] === 128);
		for (let i = 0; i < prior.world.layers.length; i++) {
			const { paint: oldPaint, ...before } = prior.world.layers[i];
			const { paint: newPaint, ...after } = custom.scene.world.layers[i];
			assert.deepEqual(after, before);
			assert.equal(newPaint, 0);
		}
		const customDownloadPromise = page.waitForEvent('download');
		await page.locator('#btn-save').click();
		const customFile = path.join(temporary, 'custom.png');
		await (await customDownloadPromise).saveAs(customFile);
		await page.evaluate(() => app.newScene());
		await page.locator('#png-input').setInputFiles(customFile);
		await page.locator('#hud-status').filter({ hasText: 'Editable scene restored.' }).waitFor();
		assert.deepEqual(await page.evaluate(() => JSON.parse(JSON.stringify(captureScene()))), custom.scene);

		await page.locator('#mode-match').click();
		await page.setViewportSize({ width: 400, height: 800 });
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		assert.equal(await page.locator('#canv').evaluate((el) => getComputedStyle(el).position), 'sticky');
		assert.equal(await page.locator('#canv').evaluate((el) => el.getBoundingClientRect().height), 200);
		assert.deepEqual(errors, []);
		console.log('fable_png_roundtrip=pass presets_checked=4 invalid_atomic=pass custom_image_roundtrip=pass mobile_width_px=400 page_errors=0');
	} finally {
		await browser.close();
		await fs.rm(temporary, { recursive: true, force: true });
	}
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
