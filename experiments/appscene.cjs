// owns: realistic default-scene 3D/Surface comparison (not loaded by the page)
const fs = require('node:fs');
const { launch } = require('../tests/chromium-launch.cjs');
async function run() {
	const browser = await launch();
	try {
		const page = await browser.newPage({ viewport: { width: 900, height: 640 }, deviceScaleFactor: 1 });
		// Pin the scene: the app builds layers from Math.random(), and an unpinned scene cannot be compared
		// before/after a renderer change.
		await page.addInitScript(() => {
			let state = 12345;
			Math.random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
		});
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		await page.goto('http://localhost:8000/?renderer=wgpu');
		await page.waitForFunction(() => app.world && app.renderer);
		const shots = await page.evaluate(async () => {
			app.togglePause(true); cancelAnimationFrame(app.anim);
			const out = [];
			const snap = async (name) => { app.renderNow(); const c = await app.renderer.snapshot(); out.push({ name, url: c.toDataURL('image/png') }); };
			app.world.lighting.mode = 'surface';
			app.mode = 'playground'; document.body.dataset.mode = 'playground';
			app.toggleSolid(true);
			await snap('surface-solid');
			app.setMode('scene3d');
			app.camera = createCamera3d(app.world);
			app.camera.meshQuality = 'high';
			camera3dPreset(app.camera, 'hero');
			await snap('scene3d-hero');
			camera3dPreset(app.camera, 'side');
			await snap('scene3d-side');
			app.camera.pitch = 0.15; app.camera.yaw = 0.9;
			await snap('scene3d-grazing');
			return out;
		});
		fs.mkdirSync('/tmp/appscene', { recursive: true });
		for (const s of shots) fs.writeFileSync('/tmp/appscene/' + s.name + '.png', Buffer.from(s.url.split(',')[1], 'base64'));
		console.log(shots.map((s) => s.name).join(' '), 'errors', errors, 'layers', await page.evaluate(() => app.world.layers.length));
	} finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
