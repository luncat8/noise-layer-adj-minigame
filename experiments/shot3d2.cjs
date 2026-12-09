// owns: 3D comb diagnostic renders (not loaded by the page)
// edit for: ambient/diffuse isolation, wireframe, mesh-quality and MSAA comparisons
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
		const shots = await page.evaluate(async () => {
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			cursorLight.on = false;
			const makeDisk = (edge) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
					const i = (y * TILE + x) * 4;
					const d = Math.hypot((x + 0.5) / TILE - 0.5, (y + 0.5) / TILE - 0.5);
					pix[i] = 200; pix[i + 1] = 140; pix[i + 2] = 90;
					pix[i + 3] = d < 0.30 ? 255 : 0;
				}
				const material = defaultMaterial();
				material.thickness = 0.5; material.edge = edge; material.edgeWidth = 14;
				material.roughness = 0.45; material.metallic = 0;
				return { pix, visible: true, opacity: 1, scale: 1, ox: 64, oy: -156, blend: 'normal', dirty: true, lightAnchor: [0.5, 0.5], material };
			};
			const world = {
				layers: [makeDisk('rounded')],
				bg: '#101820', fade: 0, shadow: 0, lightShadow: 'off',
				lights: [{ x: 0.15, y: 0.5, z: 0, i: 1.6, color: [1, 0.88, 0.68], radius: 0.3 }],
				lighting: { mode: 'surface', dim: false, background: false, deep: false, ambient: 0.12, depthScale: 0.2, softness: 0, quality: 'high', indirect: 0, rimWidth: 4 },
			};
			app.world = world;
			app.mode = 'scene3d';
			document.body.dataset.mode = 'scene3d';
			app.camera = createCamera3d(world);
			app.camera.meshQuality = 'high'; app.camera.fog = 0;
			app.cameraOptions = { msaa: false, wireframe: false };
			const shot = async (name) => {
				app.renderNow();
				const canvas = await app.renderer.snapshot();
				return { name, url: canvas.toDataURL('image/png') };
			};
			const out = [];
			camera3dPreset(app.camera, 'side');
			out.push(await shot('diag-base-side'));
			camera3dPreset(app.camera, 'hero');
			out.push(await shot('diag-base-hero'));
			// ambient only: no lights
			world.lights = []; world.lighting.ambient = 0.6;
			camera3dPreset(app.camera, 'side'); out.push(await shot('diag-ambient-side'));
			camera3dPreset(app.camera, 'hero'); out.push(await shot('diag-ambient-hero'));
			// diffuse only: roughness 1 (spec ~0), one light
			world.lights = [{ x: 0.15, y: 0.5, z: 0, i: 1.6, color: [1, 0.88, 0.68], radius: 0.3 }];
			world.lighting.ambient = 0.12;
			world.layers[0].material.roughness = 1;
			camera3dPreset(app.camera, 'side'); out.push(await shot('diag-diffuse-side'));
			camera3dPreset(app.camera, 'hero'); out.push(await shot('diag-diffuse-hero'));
			// wireframe
			world.layers[0].material.roughness = 0.45;
			app.cameraOptions.wireframe = true;
			camera3dPreset(app.camera, 'side'); out.push(await shot('diag-wire-side'));
			app.cameraOptions.wireframe = false;
			// mesh low
			app.camera.meshQuality = 'low';
			camera3dPreset(app.camera, 'side'); out.push(await shot('diag-lowmesh-side'));
			camera3dPreset(app.camera, 'hero'); out.push(await shot('diag-lowmesh-hero'));
			app.camera.meshQuality = 'high';
			// msaa
			app.cameraOptions.msaa = true;
			camera3dPreset(app.camera, 'side'); out.push(await shot('diag-msaa-side'));
			app.cameraOptions.msaa = false;
			// top view (flank seen from above, front face)
			camera3dPreset(app.camera, 'top'); out.push(await shot('diag-top'));
			return out;
		});
		fs.mkdirSync('/tmp/shots3d2', { recursive: true });
		for (const s of shots) fs.writeFileSync('/tmp/shots3d2/' + s.name + '.png', Buffer.from(s.url.split(',')[1], 'base64'));
		console.log(shots.map((s) => s.name).join('\n'));
		console.log('errors', errors);
	} finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
