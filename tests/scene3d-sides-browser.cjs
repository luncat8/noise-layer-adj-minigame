// owns: software-WebGPU pixel checks for 3D side shading, tessellation stability and side shadows
// edit for: comb regressions, contour alpha leaks and directional side lighting
const assert = require('node:assert/strict');
const { launch } = require('./chromium-launch.cjs');

async function run() {
	const browser = await launch();
	try {
		const page = await browser.newPage({ viewport: { width: 420, height: 300 }, deviceScaleFactor: 1 });
		const pageErrors = [];
		page.on('pageerror', (error) => pageErrors.push(error.message));
		await page.goto((process.env.WEBGPU_URL || 'http://localhost:8000/') + '?renderer=wgpu');
		await page.waitForFunction(() => app.world && app.renderer);
		assert.equal(await page.evaluate(() => app.renderer.has3D), true, 'software WebGPU 3D pipeline required');
		const metrics = await page.evaluate(async () => {
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			cursorLight.on = false;
			const makeLayer = (edge) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
					const i = (y * TILE + x) * 4;
					const d = Math.hypot((x + 0.5) / TILE - 0.5, (y + 0.5) / TILE - 0.5);
					pix[i] = 235; pix[i + 1] = 170; pix[i + 2] = 110;
					pix[i + 3] = d < 0.3 ? 255 : 0;
				}
				const material = defaultMaterial();
				material.thickness = 0.55; material.edge = edge; material.edgeWidth = 32; material.roughness = 0.4;
				return { pix, visible: true, opacity: 1, scale: 1, ox: 0, oy: 0, blend: 'normal', dirty: true, lightAnchor: [0.5, 0.5], material };
			};
			const world = {
				layers: [makeLayer('rounded')], bg: '#101820', fade: 0, shadow: 0, lightShadow: 'off',
				lights: [{ x: 0.3, y: 0.35, z: -0.35, i: 1.6, color: [1, 0.9, 0.72], radius: 0.4 }],
				lighting: { mode: 'surface', dim: false, background: false, deep: false, ambient: 0.08, depthScale: 0.3, softness: 0, quality: 'high', indirect: 0, rimWidth: 4 },
			};
			app.world = world;
			app.mode = 'scene3d';
			document.body.dataset.mode = 'scene3d';
			app.camera = createCamera3d(world);
			const cam = app.camera;
			cam.yaw = 0.3; cam.pitch = 0.35; cam.distance = 0.62; cam.fov = 45; cam.target = [0, 0, 0.15]; cam.fog = 0;
			const W = 420, H = 300;
			const grab = async () => {
				app.renderNow();
				const canvas = await app.renderer.snapshot();
				return canvas.getContext('2d').getImageData(0, 0, W, H).data;
			};
			const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
			const erode = (mask, radius) => {
				let current = mask;
				for (let step = 0; step < radius; step++) {
					const next = new Uint8Array(W * H);
					for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
						const index = y * W + x;
						if (!current[index]) continue;
						let keep = 1;
						for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
							const nx = x + dx, ny = y + dy;
							if (nx < 0 || ny < 0 || nx >= W || ny >= H || !current[ny * W + nx]) keep = 0;
						}
						next[index] = keep;
					}
					current = next;
				}
				return current;
			};
			const halve = (d, i) => {
				let left = 0, leftN = 0, right = 0, rightN = 0;
				for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
					const index = y * W + x;
					if (!d[index]) continue;
					if (x < W * 0.33) { left += lum(i, index * 4); leftN++; }
					else if (x > W * 0.67) { right += lum(i, index * 4); rightN++; }
				}
				return { left: leftN ? left / leftN : 0, right: rightN ? right / rightN : 0 };
			};
			cam.meshQuality = 'high';
			const high = await grab();
			cam.meshQuality = 'medium';
			const medium = await grab();
			const mask = new Uint8Array(W * H);
			for (let i = 0; i < W * H; i++) mask[i] = lum(high, i * 4) > 38 ? 1 : 0;
			const inner = erode(mask, 4);
			let count = 0, sum = 0, big = 0, max = 0;
			for (let i = 0; i < W * H; i++) {
				if (!inner[i]) continue;
				count++;
				const d = Math.abs(high[i * 4] - medium[i * 4]) + Math.abs(high[i * 4 + 1] - medium[i * 4 + 1]) + Math.abs(high[i * 4 + 2] - medium[i * 4 + 2]);
				sum += d;
				if (d > 6) big++;
				if (d > max) max = d;
			}
			const stability = { count, mean: sum / count, big, max };
			cam.meshQuality = 'high';
			world.lights[0].x = 0.3;
			const lightLeft = halve(inner, await grab());
			world.lights[0].x = 0.78;
			const lightRight = halve(inner, await grab());
			world.lights[0].x = 0.3;
			// Side shadow: a small caster in front of the receiver must darken its bevel band.
			const caster = makeLayer('rounded');
			caster.pix = makeLayer('rounded').pix;
			const small = new Uint8ClampedArray(TILE * TILE * 4);
			for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
				const i = (y * TILE + x) * 4;
				const d = Math.hypot((x + 0.5) / TILE - 0.42, (y + 0.5) / TILE - 0.3);
				small[i] = 30; small[i + 1] = 30; small[i + 2] = 30; small[i + 3] = d < 0.13 ? 255 : 0;
			}
			caster.pix = small; caster.dirty = true;
			world.layers = [caster, world.layers[0]];
			world.lightShadow = 'off';
			const shadowOff = await grab();
			world.lightShadow = 'offset';
			const shadowOn = await grab();
			let shadowChanged = 0, shadowDarkened = 0;
			for (let i = 0; i < W * H; i++) {
				const d = Math.abs(shadowOn[i * 4] - shadowOff[i * 4]) + Math.abs(shadowOn[i * 4 + 1] - shadowOff[i * 4 + 1]) + Math.abs(shadowOn[i * 4 + 2] - shadowOff[i * 4 + 2]);
				if (d > 6) shadowChanged++;
				if (lum(shadowOn, i * 4) < lum(shadowOff, i * 4) - 2) shadowDarkened++;
			}
			return { stability, lightLeft, lightRight, shadowChanged, shadowDarkened };
		});
		assert.ok(metrics.stability.count > 10000, `side pixels sampled: ${JSON.stringify(metrics.stability)}`);
		// A comb or a partly transparent contour changes with tessellation; a smooth side barely moves.
		assert.ok(metrics.stability.mean < 1.5, `side shading must not depend on tessellation: ${JSON.stringify(metrics.stability)}`);
		assert.ok(metrics.stability.max < 120, `no side pixel may swing between quality levels: ${JSON.stringify(metrics.stability)}`);
		assert.ok(metrics.lightLeft.left > metrics.lightLeft.right + 10, `left light must brighten the left side: ${JSON.stringify(metrics.lightLeft)}`);
		assert.ok(metrics.lightRight.right > metrics.lightRight.left + 10, `right light must brighten the right side: ${JSON.stringify(metrics.lightRight)}`);
		assert.ok(metrics.shadowChanged > 200, `side shadows must change pixels: ${JSON.stringify(metrics)}`);
		assert.ok(metrics.shadowDarkened > 100, `side shadows must darken the receiver: ${JSON.stringify(metrics)}`);
		assert.deepEqual(pageErrors, []);
		console.log(JSON.stringify({ ...metrics, validationErrors: pageErrors.length, browser: await browser.version() }));
	} finally {
		await browser.close();
	}
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
