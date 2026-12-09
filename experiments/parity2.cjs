// owns: controlled Surface-vs-3D parity fixture (not loaded by the page)
// edit for: one centred disk, matching framing, shadow A/B and bevel close-ups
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
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			cursorLight.on = false;
			const makeDisk = (edge, width, radius = 0.3) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
					const i = (y * TILE + x) * 4;
					const d = Math.hypot((x + 0.5) / TILE - 0.5, (y + 0.5) / TILE - 0.5);
					pix[i] = 205; pix[i + 1] = 145; pix[i + 2] = 95;
					pix[i + 3] = d < radius ? 255 : 0;
				}
				const material = defaultMaterial();
				material.thickness = 0.5; material.edge = edge; material.edgeWidth = width;
				material.roughness = 0.4; material.metallic = 0;
				return { pix, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0, blend: 'normal', dirty: true, lightAnchor: [0.5, 0.5], material };
			};
			const world = {
				layers: [makeDisk('rounded', 40)],
				bg: '#141a22', fade: 0, shadow: 0, lightShadow: 'offset',
				lights: [{ x: 0.34, y: 0.32, z: -0.4, i: 1.5, color: [1, 0.88, 0.7], radius: 0.45 }],
				lighting: { mode: 'surface', dim: false, background: false, deep: false, ambient: 0.3, depthScale: 0.3, softness: 0, quality: 'high', indirect: 0, rimWidth: 4 },
			};
			app.world = world;
			app.mode = 'playground';
			document.body.dataset.mode = 'playground';
			app.renderer.render(world);
			const out = [];
			const snap = async (name) => {
				const canvas = await app.renderer.snapshot();
				out.push({ name, url: canvas.toDataURL('image/png') });
			};
			await snap('surface');
			world.lightShadow = 'off';
			app.renderer.render(world);
			await snap('surface-noshadow');
			world.lightShadow = 'offset';
			// 3D framing: one tile across the frame
			app.mode = 'scene3d';
			document.body.dataset.mode = 'scene3d';
			app.camera = createCamera3d(world);
			const cam = app.camera;
			cam.yaw = 0.34; cam.pitch = 0.42; cam.distance = 1.15; cam.fov = 45;
			cam.target = [0, 0, 0.1]; cam.meshQuality = 'high'; cam.fog = 0;
			app.renderNow();
			await snap('wgpu3d');
			world.lightShadow = 'off';
			app.renderNow();
			await snap('wgpu3d-noshadow');
			world.lightShadow = 'offset';
			// close-up of the near flank
			cam.distance = 0.62; cam.target = [0.12, 0.1, 0.1]; cam.pitch = 0.22;
			app.renderNow();
			await snap('wgpu3d-close');
			world.layers[0].material.edge = 'chamfer';
			app.renderNow();
			await snap('wgpu3d-close-chamfer');
			world.layers[0].material.edge = 'rounded';
			// flat walls close-up
			world.layers[0].material.edge = 'flat';
			app.renderNow();
			await snap('wgpu3d-close-flat');
			return out;
		});
		fs.mkdirSync('/tmp/parity2', { recursive: true });
		for (const s of shots) fs.writeFileSync('/tmp/parity2/' + s.name + '.png', Buffer.from(s.url.split(',')[1], 'base64'));
		console.log(shots.map((s) => s.name).join('\n'), 'errors', errors);
	} finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
