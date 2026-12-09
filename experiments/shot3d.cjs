// owns: 3D side-lighting screenshot probe (not loaded by the page)
// edit for: deterministic rounded-disk fixtures, camera/light sweeps, PNG dumps
const fs = require('node:fs');
const { launch } = require('../tests/chromium-launch.cjs');

async function run() {
	const browser = await launch();
	try {
		const page = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		await page.goto('http://localhost:8000/?renderer=wgpu');
		await page.waitForFunction(() => app.world && app.renderer);
		console.log('has3D', await page.evaluate(() => app.renderer.has3D));
		const shots = await page.evaluate(async () => {
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			cursorLight.on = false;
			const makeDisk = (edge, edgeWidth, thickness) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
					const i = (y * TILE + x) * 4;
					const d = Math.hypot((x + 0.5) / TILE - 0.5, (y + 0.5) / TILE - 0.5);
					pix[i] = 200; pix[i + 1] = 140; pix[i + 2] = 90;
					pix[i + 3] = d < 0.30 ? 255 : 0;
				}
				const material = defaultMaterial();
				material.thickness = thickness; material.edge = edge; material.edgeWidth = edgeWidth;
				material.roughness = 0.45; material.metallic = 0;
				return { pix, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0, blend: 'normal', dirty: true, lightAnchor: [0.5, 0.5], material };
			};
			const world = {
				layers: [makeDisk('rounded', 14, 0.5)],
				bg: '#101820', fade: 0, shadow: 0, lightShadow: 'offset',
				lights: [{ x: 0.15, y: 0.5, z: 0, i: 1.6, color: [1, 0.88, 0.68], radius: 0.3 }],
				lighting: { mode: 'surface', dim: false, background: false, deep: false, ambient: 0.12, depthScale: 0.2, softness: 0, quality: 'high', indirect: 0, rimWidth: 4 },
			};
			app.world = world;
			app.mode = 'scene3d';
			document.body.dataset.mode = 'scene3d';
			app.camera = createCamera3d(world);
			app.camera.meshQuality = 'high'; app.camera.fog = 0;
			const shot = async (name) => {
				app.renderNow();
				const canvas = await app.renderer.snapshot();
				return { name, url: canvas.toDataURL('image/png'), w: canvas.width, h: canvas.height };
			};
			const out = [];
			camera3dPreset(app.camera, 'hero'); out.push(await shot('rounded-hero-light-left'));
			camera3dPreset(app.camera, 'side'); out.push(await shot('rounded-side-light-left'));
			camera3dPreset(app.camera, 'top'); out.push(await shot('rounded-top'));
			// light from right
			world.lights[0].x = 0.85; camera3dPreset(app.camera, 'side'); out.push(await shot('rounded-side-light-right'));
			// light behind (z deep)
			world.lights[0].x = 0.5; world.lights[0].z = 3; camera3dPreset(app.camera, 'side'); out.push(await shot('rounded-side-light-behind'));
			world.lights[0].z = 0;
			// shadows off vs on, side view, light left-front
			world.lights[0].x = 0.15; camera3dPreset(app.camera, 'side');
			world.lightShadow = 'off'; out.push(await shot('rounded-side-noshadow'));
			world.lightShadow = 'offset'; out.push(await shot('rounded-side-shadow'));
			// chamfer + flat for comparison
			world.layers[0] = makeDisk('chamfer', 14, 0.5); world.layers[0].dirty = true;
			camera3dPreset(app.camera, 'side'); out.push(await shot('chamfer-side'));
			world.layers[0] = makeDisk('flat', 14, 0.5); world.layers[0].dirty = true;
			camera3dPreset(app.camera, 'side'); out.push(await shot('flat-side'));
			// two-layer self/cross shadow: front half-disk occludes back disk
			const front = makeDisk('rounded', 14, 0.5);
			// make front layer a half plane x<0.52 like existing test, back full disk
			for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) { const i = (y * TILE + x) * 4; front.pix[i + 3] = x < TILE * 0.52 ? 255 : 0; }
			front.dirty = true;
			world.layers = [makeDisk('rounded', 14, 0.5), front];
			world.lights[0].x = 0.15; world.lights[0].z = 0;
			camera3dPreset(app.camera, 'side'); out.push(await shot('two-layer-side-shadow'));
			camera3dPreset(app.camera, 'hero'); out.push(await shot('two-layer-hero-shadow'));
			return out;
		});
		fs.mkdirSync('/tmp/shots3d', { recursive: true });
		for (const s of shots) {
			fs.writeFileSync('/tmp/shots3d/' + s.name + '.png', Buffer.from(s.url.split(',')[1], 'base64'));
			console.log(s.name, s.w, s.h);
		}
		console.log('errors', errors);
	} finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
