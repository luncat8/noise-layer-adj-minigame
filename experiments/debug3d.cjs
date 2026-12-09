// owns: temporary 3D shader debug renders (not loaded by the page)
const fs = require('node:fs');
const { launch } = require('../tests/chromium-launch.cjs');
async function run() {
	const browser = await launch();
	try {
		const page = await browser.newPage({ viewport: { width: 700, height: 700 }, deviceScaleFactor: 1 });
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		await page.goto('http://localhost:8000/?renderer=wgpu');
		await page.waitForFunction(() => app.world && app.renderer);
		const shots = await page.evaluate(async () => {
			app.togglePause(true); cancelAnimationFrame(app.anim); cursorLight.on = false;
			const pix = new Uint8ClampedArray(TILE * TILE * 4);
			for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
				const i = (y * TILE + x) * 4; const d = Math.hypot((x + 0.5) / TILE - 0.5, (y + 0.5) / TILE - 0.5);
				pix[i] = 205; pix[i + 1] = 145; pix[i + 2] = 95; pix[i + 3] = d < 0.3 ? 255 : 0;
			}
			const material = defaultMaterial();
			material.thickness = 0.5; material.edge = 'rounded'; material.edgeWidth = 40; material.roughness = 0.4;
			const world = {
				layers: [{ pix, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0, blend: 'normal', dirty: true, lightAnchor: [0.5, 0.5], material }],
				bg: '#141a22', fade: 0, shadow: 0, lightShadow: 'offset',
				lights: [{ x: 0.34, y: 0.32, z: 1.6, i: 1.5, color: [1, 0.88, 0.7], radius: 0.45 }],
				lighting: { mode: 'surface', ambient: 0.3, depthScale: 0.3, softness: 0, quality: 'high', indirect: 0, rimWidth: 4 },
			};
			app.world = world; app.mode = 'scene3d'; document.body.dataset.mode = 'scene3d';
			app.camera = createCamera3d(world);
			const cam = app.camera; cam.yaw = 0.34; cam.pitch = 0.42; cam.distance = 1.15; cam.fov = 45;
			cam.target = [0, 0, 0.1]; cam.meshQuality = 'high'; cam.fog = 0;
			const out = [];
			for (const dbg of [0, 1, 2, 3, 5]) {
				app.renderNow();
				await new Promise(r => setTimeout(r, 40));
				// inject debug word directly into the packed frame buffer through a probe: re-render with patched frame
				const canvas = await app.renderer.snapshot({ debug: dbg });
				out.push({ name: 'dbg' + dbg, url: canvas.toDataURL('image/png') });
			}
			return out;
		});
		fs.mkdirSync('/tmp/dbg3d', { recursive: true });
		for (const s of shots) fs.writeFileSync('/tmp/dbg3d/' + s.name + '.png', Buffer.from(s.url.split(',')[1], 'base64'));
		console.log(shots.map((s) => s.name).join(' '), 'errors', errors);
	} finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
