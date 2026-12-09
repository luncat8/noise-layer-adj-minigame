// owns: mesh-quality A/B on the pinned default scene (not loaded by the page)
const fs = require('node:fs');
const { launch } = require('../tests/chromium-launch.cjs');
async function run() {
	const browser = await launch();
	try {
		const page = await browser.newPage({ viewport: { width: 900, height: 640 }, deviceScaleFactor: 1 });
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
			app.world.lighting.mode = 'surface';
			app.mode = 'playground'; document.body.dataset.mode = 'playground';
			app.toggleSolid(true);
			app.renderNow(); out.push({ name: 'surface', url: (await app.renderer.snapshot()).toDataURL('image/png') });
			app.setMode('scene3d');
			app.camera = createCamera3d(app.world);
			for (const q of ['low', 'medium', 'high']) {
				app.camera.meshQuality = q;
				camera3dPreset(app.camera, 'hero');
				app.camera.pitch = 0.15; app.camera.yaw = 0.9;
				app.renderNow();
				out.push({ name: 'q-' + q, url: (await app.renderer.snapshot()).toDataURL('image/png') });
			}
			return out;
		});
		fs.mkdirSync('/tmp/qual', { recursive: true });
		for (const s of shots) fs.writeFileSync('/tmp/qual/' + s.name + '.png', Buffer.from(s.url.split(',')[1], 'base64'));
		console.log(shots.map((s) => s.name).join(' '), 'errors', errors);
	} finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
