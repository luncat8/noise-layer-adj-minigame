// owns: Surface vs 3D side-lighting parity screenshots (not loaded by the page)
// edit for: reference comparison of the same fixture in both renderers
const fs = require('node:fs');
const { launch } = require('../tests/chromium-launch.cjs');

const FIXTURE = `
const makeDisk = (edge, w) => {
	const pix = new Uint8ClampedArray(TILE * TILE * 4);
	for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
		const i = (y * TILE + x) * 4;
		const d = Math.hypot((x + 0.5) / TILE - 0.5, (y + 0.5) / TILE - 0.5);
		pix[i] = 200; pix[i + 1] = 140; pix[i + 2] = 90;
		pix[i + 3] = d < 0.30 ? 255 : 0;
	}
	const material = defaultMaterial();
	material.thickness = 0.5; material.edge = edge; material.edgeWidth = w;
	material.roughness = 0.45; material.metallic = 0;
	return { pix, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0, blend: 'normal', dirty: true, lightAnchor: [0.5, 0.5], material };
};
`;

async function run() {
	const browser = await launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: 1 });
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		await page.goto('http://localhost:8000/?renderer=wgpu');
		await page.waitForFunction(() => app.world && app.renderer);
		const shots = await page.evaluate(async () => {
			const makeDisk = (edge, w) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
					const i = (y * TILE + x) * 4;
					const d = Math.hypot((x + 0.5) / TILE - 0.5, (y + 0.5) / TILE - 0.5);
					pix[i] = 200; pix[i + 1] = 140; pix[i + 2] = 90;
					pix[i + 3] = d < 0.30 ? 255 : 0;
				}
				const material = defaultMaterial();
				material.thickness = 0.5; material.edge = edge; material.edgeWidth = w;
				material.roughness = 0.45; material.metallic = 0;
				return { pix, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0, blend: 'normal', dirty: true, lightAnchor: [0.5, 0.5], material };
			};
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			cursorLight.on = false;
			const world = {
				layers: [makeDisk('rounded', 14)],
				bg: '#101820', fade: 0, shadow: 0, lightShadow: 'offset',
				lights: [{ x: 0.3, y: 0.45, z: 1.2, i: 1.6, color: [1, 0.88, 0.68], radius: 0.3 }],
				lighting: { mode: 'surface', dim: false, background: false, deep: false, ambient: 0.35, depthScale: 0.3, softness: 0, quality: 'high', indirect: 0, rimWidth: 4 },
			};
			app.world = world;
			document.body.dataset.mode = 'scene3d';
			app.mode = 'surface';
			const out = [];
			const snap = async (name) => {
				const canvas = await app.renderer.snapshot();
				out.push({ name, url: canvas.toDataURL('image/png') });
			};
			app.renderNow();
			await snap('surface-hero');
			app.mode = 'scene3d';
			app.camera = createCamera3d(world);
			app.camera.meshQuality = 'high'; app.camera.fog = 0;
			camera3dPreset(app.camera, 'hero');
			app.renderNow();
			await snap('wgpu3d-hero');
			// close-up on the flank: pull the camera closer
			app.camera.distance *= 0.55;
			app.camera.pitch = 0.15;
			app.renderNow();
			await snap('wgpu3d-close');
			return out;
		});
		fs.mkdirSync('/tmp/parity', { recursive: true });
		for (const s of shots) fs.writeFileSync('/tmp/parity/' + s.name + '.png', Buffer.from(s.url.split(',')[1], 'base64'));
		console.log(shots.map((s) => s.name).join('\n'), 'errors', errors);
	} finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
