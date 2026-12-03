// owns: real-browser offline PNG, built-in preset and mobile smoke checks
// edit for: presets, download, file input, canvas fidelity and file:// regressions
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');
const { extractPNGScene, embedPNGScene, pngChunks, pngChecksum } = require('../png.js');

function assertSceneEqual(actual, expected, field = 'scene') {
	if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
		assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), field);
		for (const key of Object.keys(actual)) assertSceneEqual(actual[key], expected[key], field + '.' + key);
		return;
	}
	if (typeof actual === 'string' && actual.length > 100) {
		if (actual === expected) return;
		if (field.endsWith('.pixels')) {
			const a = Buffer.from(actual, 'base64'), b = Buffer.from(expected, 'base64');
			assert.equal(a.length, b.length, field + ' length');
			for (let i = 0; i < a.length; i += 4) {
				assert.equal(a[i + 3], b[i + 3], field + ' alpha at ' + i);
				const tol = a[i + 3] > 0 && a[i + 3] < 255 ? 1 : 0;
				for (let c = 0; c < 3; c++) assert.ok(Math.abs(a[i + c] - b[i + c]) <= tol, field + ' channel at ' + (i + c));
			}
			return;
		}
		assert.equal(actual === expected, true, field + ' differs');
		return;
	}
	assert.equal(actual, expected, field);
}

async function run() {
	const bundled = process.env.CHROMIUM_PATH ? null : (await import('@sparticuz/chromium')).default;
	const browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH || await bundled.executablePath(),
		args: bundled ? bundled.args.filter(arg => arg !== '--disable-web-security') : ['--no-sandbox'], headless: true
	});
	const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'noise-field-'));
	try {
		const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
		const errors = [];
		page.on('pageerror', error => errors.push(error.message));
		await page.context().setOffline(true);
		await page.goto(pathToFileURL(path.resolve('index.html')).href);
		assert.equal(await page.locator('#autoPrecision').isChecked(), false);
		assert.equal(await page.locator('#adaptiveTime').isChecked(), true);
		assert.equal(await page.locator('#dialModeLabel').textContent(), 'Direct follow');
		assert.equal(await page.locator('#followCanvas').count(), 0);
		await page.evaluate(() => { app.paused = true; });
		const { BUILTIN_PRESETS } = require('../presets.js');
		assert.equal(await page.locator('#presetSelect option').count(), BUILTIN_PRESETS.length + 1);
		assert.equal(await page.locator('#presetSelect').inputValue(), '');
		assert.equal(await page.getByRole('button', { name: 'Load preset', exact: true }).count(), 0);
		for (const recipe of BUILTIN_PRESETS) {
			const before = await page.evaluate(() => JSON.parse(JSON.stringify(captureScene())));
			await page.locator('#presetSelect').selectOption(recipe.id);
			assert.equal(await page.locator('#presetHint').textContent(), recipe.description);
			const first = await page.evaluate(() => JSON.parse(JSON.stringify(captureScene())));
			assert.equal(first.mode, recipe.mode);
			assert.equal(first.paused, true);
			if (recipe.mode === 'match') {
				assert.deepEqual(first.layers, before.layers);
				assert.equal(await page.locator('#matchSize').inputValue(), String(recipe.size));
				assert.equal(first.controls.assist, recipe.assist);
			} else {
				assert.deepEqual(first.match, before.match);
				assert.equal(await page.locator('.distribution').first().inputValue(), recipe.distribution);
				assert.equal(first.depth, recipe.depth);
				for (let index = 0; index < first.layers.length; index++) {
					const layer = first.layers[index];
					assert.deepEqual([layer.x, layer.y], recipe.offsets ? recipe.offsets[index] : [0, 0]);
					assert.deepEqual([layer.vx, layer.vy], recipe.vectors[index]);
				}
				const tile = Buffer.from(first.layers[0].pixels, 'base64');
				assert.ok(tile.some((value, i) => i % 4 === 3 && value === 0));
				assert.ok(tile.some((value, i) => i % 4 === 3 && value === 255));
			}
			await page.locator('#presetSelect').dispatchEvent('change');
			assert.deepEqual(await page.evaluate(() => JSON.parse(JSON.stringify(captureScene()))), first);
		}

		await page.evaluate(() => {
			app.paused = true;
			app.depth = 0.31;
			app.layers[0].visible = false;
			const layer = app.layers[1];
			layer.distribution = 'brown'; layer.color = 'rgb'; layer.holeSize = 64;
			generateTile(layer, seededRandom(2468));
			app.editing = layer;
			$('brushColor').value = '#e57929'; $('brushOpacity').value = '58';
			paintStroke({ x: 250, y: 30 }, { x: 270, y: 90 });
			app.erasing = true;
			paintStroke({ x: 70, y: 50 }, { x: 100, y: 100 });
			app.erasing = false;
			app.editing = null;
			layer.x = -17.125; layer.y = 42.875; layer.vx = 13.25; layer.vy = -4.5;
			setMode('match'); setMatchHidden('speed'); setMatchSize(512);
			nudgeMatch(12.25, -45.5); setDialMode('polar'); setFine(true); setAssist('distance');
			controlState.autoPrecision = true; $('autoPrecision').checked = true;
			setMode('playground'); app.layers.forEach(layer => refreshLayer(layer)); drawArtwork();
		});
		const expected = await page.evaluate(() => JSON.parse(JSON.stringify(captureScene())));
		const expectedImage = await page.evaluate(() => app.canvas.toDataURL());
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Save PNG', exact: true }).click();
		const download = await downloadPromise;
		const saved = path.join(temporary, 'scene.png');
		await download.saveAs(saved);
		const bytes = await fs.readFile(saved);
		assert.deepEqual(extractPNGScene(bytes), expected);
		const decodedImage = await page.evaluate(async base64 => {
			const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
			const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
			const canvas = document.createElement('canvas');
			canvas.width = bitmap.width; canvas.height = bitmap.height;
			canvas.getContext('2d').drawImage(bitmap, 0, 0);
			bitmap.close();
			return canvas.toDataURL();
		}, bytes.toString('base64'));
		assert.equal(decodedImage, expectedImage);
		await page.evaluate(() => { resetComposition(); generateMatch(); setFine(false); });
		await page.locator('#scenePNGInput').setInputFiles(saved);
		await page.getByRole('status').filter({ hasText: 'Editable scene restored.' }).waitFor();
		assertSceneEqual(await page.evaluate(() => JSON.parse(JSON.stringify(captureScene()))), expected);
		assert.equal(await page.evaluate(() => app.canvas.toDataURL()), expectedImage);
		assert.equal(await page.locator('.visibility').first().isChecked(), false);
		assert.equal(await page.locator('.distribution').nth(1).inputValue(), 'brown');
		assert.equal(await page.locator('.color-mode').nth(1).inputValue(), 'rgb');
		assert.equal(await page.locator('.hole-control select').nth(1).inputValue(), '64');
		assert.equal(await page.locator('#pauseButton').getAttribute('aria-label'), 'Play animation');

		const badImage = Buffer.from(bytes);
		const imageChunk = pngChunks(badImage).find(chunk => chunk.type === 'IDAT');
		badImage.fill(0, imageChunk.start + 8, imageChunk.end - 4);
		badImage.writeUInt32BE(pngChecksum(badImage, imageChunk.start + 4, imageChunk.end - 4), imageChunk.end - 4);
		const invalidFiles = [
			['bad-image.png', badImage],
			['oversized.png', Buffer.alloc(16 * 1024 * 1024 + 1)],
			['corrupt.png', Buffer.from(bytes.map((v, i) => i === 40 ? v ^ 1 : v))],
			['truncated.png', bytes.subarray(0, 100)],
			['version.png', embedPNGScene(bytes, { ...expected, version: 999 })],
			['schema.png', embedPNGScene(bytes, { ...expected, controls: { assist: 'invalid' } })]
		];
		for (const [name, buffer] of invalidFiles) {
			await page.locator('#scenePNGInput').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from(buffer) });
			await page.locator('#sceneFileStatus[data-error=true]').waitFor();
			assertSceneEqual(await page.evaluate(() => JSON.parse(JSON.stringify(captureScene()))), expected);
		}
		const plain = Buffer.from(expectedImage.split(',')[1], 'base64');
		await page.locator('#scenePNGInput').setInputFiles({ name: 'ordinary.png', mimeType: 'image/png', buffer: plain });
		await page.getByRole('status').filter({ hasText: 'no editable Noise Field scene' }).waitFor();
		assertSceneEqual(await page.evaluate(() => JSON.parse(JSON.stringify(captureScene()))), expected);

		await page.getByRole('button', { name: 'Match', exact: true }).click();
		assert.equal(await page.locator('#dialModeLabel').textContent(), 'Polar drag');
		assert.equal(await page.locator('#autoPrecision').isChecked(), true);
		await page.locator('#dialModeSwitch').click();
		assert.equal(await page.locator('#dialModeLabel').textContent(), 'Direct follow');
		for (const size of [128, 256, 512]) {
			await page.evaluate(size => { setMatchSize(size); const data = captureScene(); restoreScene(data); }, size);
		}
		const desktopDial = await page.evaluate(() => {
			const rect = $('dialCanvas').getBoundingClientRect();
			return { width: rect.width, adaptive: $('adaptiveTime').checked, pace: $('timeValue').textContent };
		});
		assert.equal(desktopDial.width >= 200 && desktopDial.adaptive, true);
		assert.match(desktopDial.pace, /×$/);
		await page.setViewportSize({ width: 400, height: 800 });
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		const mobileDial = await page.evaluate(() => {
			const dial = $('dialCanvas').getBoundingClientRect(), btn = $('dialModeSwitch').getBoundingClientRect();
			return { dialWidth: dial.width, btnVisible: btn.width > 0 && btn.height > 0 };
		});
		assert.equal(mobileDial.dialWidth >= 180 && mobileDial.btnVisible, true);
		assert.equal(await page.locator('.stage').evaluate(el => getComputedStyle(el).position), 'sticky');
		assert.equal(await page.locator('.stage').evaluate(el => el.getBoundingClientRect().height), 200);
		await page.locator('#presetSelect').scrollIntoViewIfNeeded();
		assert.equal(await page.locator('#presetSelect').isVisible(), true);
		await page.locator('#savePNG').scrollIntoViewIfNeeded();
		assert.equal(await page.locator('#savePNG').isVisible(), true);

		await page.evaluate(() => { app.paused = false; });
		const runningDownload = page.waitForEvent('download');
		await page.locator('#savePNG').click();
		const running = await runningDownload;
		const runningPath = path.join(temporary, 'running.png');
		await running.saveAs(runningPath);
		const runningScene = extractPNGScene(await fs.readFile(runningPath));
		assert.equal(runningScene.paused, false);
		assert.equal(await page.evaluate(() => app.paused), false);
		await page.waitForFunction(() => !sceneFileBusy);
		await page.evaluate(data => { restoreScene({ ...data, paused: true }); drawArtwork(); }, runningScene);
		const liveSnapshotMatches = await page.evaluate(async base64 => {
			const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
			const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
			const canvas = document.createElement('canvas');
			canvas.width = bitmap.width; canvas.height = bitmap.height;
			canvas.getContext('2d').drawImage(bitmap, 0, 0);
			bitmap.close();
			return canvas.toDataURL() === app.canvas.toDataURL();
		}, (await fs.readFile(runningPath)).toString('base64'));
		assert.equal(liveSnapshotMatches, true);
		assert.deepEqual(errors, []);
		console.log('builtin_presets=' + BUILTIN_PRESETS.length + ' immediate_select=pass seeded_pixels=pass offline_roundtrip=pass painted_rgba=pass settings_ui=pass invalid_atomic=pass match_sizes=3 mobile_width_px=400 running_save=pass page_errors=0');
	} finally {
		await browser.close();
		await fs.rm(temporary, { recursive: true, force: true });
	}
}

run().catch(error => { console.error(error); process.exitCode = 1; });
