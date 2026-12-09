// owns: emission background-glow probe for the 3D lighting test fixture (not loaded by the page)
const fs = require('node:fs');
const { launch } = require('../tests/chromium-launch.cjs');
async function run() {
	const browser = await launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 240 }, deviceScaleFactor: 1 });
		await page.goto('http://localhost:8000/?renderer=wgpu');
		await page.waitForFunction(() => app.world && app.renderer);
		const out = await page.evaluate(async () => {
			app.togglePause(true); cancelAnimationFrame(app.anim); cursorLight.on = false;
			const makeLayer = (front) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
					const i = (y * TILE + x) * 4; const covered = !front || x < TILE * 0.52;
					pix[i] = front ? 220 : 40; pix[i + 1] = front ? 70 : 190; pix[i + 2] = front ? 45 : 210;
					pix[i + 3] = covered ? 255 : 0;
				}
				const material = defaultMaterial();
				material.thickness = 0.32; material.edge = 'rounded'; material.edgeWidth = 10; material.roughness = 0.42;
				return { pix, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0, blend: 'normal', dirty: true, lightAnchor: [0.5, 0.5], material };
			};
			const world = {
				layers: [makeLayer(true), makeLayer(false)], bg: '#101820', fade: 0, shadow: 0, lightShadow: 'offset', lights: [],
				lighting: { mode: 'emission', dim: false, background: false, deep: false, ambient: 0, depthScale: 0.24, softness: 0, quality: 'medium', indirect: 0, rimWidth: 4 },
			};
			app.world = world; app.mode = 'scene3d'; document.body.dataset.mode = 'scene3d';
			app.camera = createCamera3d(world); app.camera.meshQuality = 'low'; app.camera.fog = 0;
			camera3dPreset(app.camera, 'hero');
			const shots = [];
			const snap = async (name) => { app.renderNow(); const c = await app.renderer.snapshot(); shots.push({ name, url: c.toDataURL('image/png') }); };
			await snap('base');
			world.lighting.background = true;
			await snap('background');
			// also: does the frame uniform carry the flag?
			const flag = (() => { try { return app.renderer.__frame98; } catch (e) { return 'n/a'; } })();
			return { shots, flag };
		});
		fs.mkdirSync('/tmp/emissionbg', { recursive: true });
		for (const s of out.shots) fs.writeFileSync('/tmp/emissionbg/' + s.name + '.png', Buffer.from(s.url.split(',')[1], 'base64'));
		console.log('flag', out.flag);
	} finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
