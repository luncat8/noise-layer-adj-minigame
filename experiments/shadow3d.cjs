// owns: 3D vs Surface shadow comparison fixture (not loaded by the page)
// edit for: cross-layer shadows, side receivers and self-shadow A/B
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
		const out = await page.evaluate(async () => {
			app.togglePause(true); cancelAnimationFrame(app.anim); cursorLight.on = false;
			const make = (radius, edge, width) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
					const i = (y * TILE + x) * 4; const d = Math.hypot((x + 0.5) / TILE - 0.5, (y + 0.5) / TILE - 0.5);
					pix[i] = 215; pix[i + 1] = 150; pix[i + 2] = 100; pix[i + 3] = d < radius ? 255 : 0;
				}
				const material = defaultMaterial();
				material.thickness = 0.6; material.edge = edge; material.edgeWidth = width; material.roughness = 0.45;
				return { pix, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0, blend: 'normal', dirty: true, lightAnchor: [0.5, 0.5], material };
			};
			const back = make(0.34, 'rounded', 30);
			const front = make(0.16, 'rounded', 30);
			front.ox = -110; front.oy = -60;
			const world = {
				layers: [front, back],
				bg: '#151b24', fade: 0, shadow: 0, lightShadow: 'offset',
				lights: [{ x: 0.28, y: 0.34, z: -0.35, i: 1.7, color: [1, 0.9, 0.72], radius: 0.4 }],
				lighting: { mode: 'surface', ambient: 0.28, depthScale: 0.35, softness: 0, quality: 'high', indirect: 0, rimWidth: 4 },
			};
			app.world = world;
			app.camera = createCamera3d(world);
			const cam = app.camera;
			cam.yaw = 0; cam.pitch = 0; cam.distance = 1.25; cam.fov = 45; cam.target = [0, 0, 0.3];
			cam.meshQuality = 'high'; cam.fog = 0;
			const shots = [];
			const snap = async (name) => {
				const c = await app.renderer.snapshot();
				shots.push({ name, url: c.toDataURL('image/png') });
			};
			app.mode = 'playground'; document.body.dataset.mode = 'playground';
			app.renderer.render(world); await snap('surface-shadow');
			world.lightShadow = 'off'; app.renderer.render(world); await snap('surface-noshadow'); world.lightShadow = 'offset';
			app.mode = 'scene3d'; document.body.dataset.mode = 'scene3d';
			app.renderNow(); await snap('wgpu3d-shadow');
			world.lightShadow = 'off'; app.renderNow(); await snap('wgpu3d-noshadow'); world.lightShadow = 'offset';
			// oblique view so the back layer's side faces the camera
			cam.pitch = 0.55; cam.yaw = 0.25; cam.distance = 1.1; cam.target = [0, 0, 0.28];
			app.renderNow(); await snap('wgpu3d-oblique-shadow');
			world.lightShadow = 'off'; app.renderNow(); await snap('wgpu3d-oblique-noshadow'); world.lightShadow = 'offset';
			return shots;
		});
		fs.mkdirSync('/tmp/shadow3d', { recursive: true });
		for (const s of out) fs.writeFileSync('/tmp/shadow3d/' + s.name + '.png', Buffer.from(s.url.split(',')[1], 'base64'));
		console.log(out.map((s) => s.name).join(' '), 'errors', errors);
	} finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
