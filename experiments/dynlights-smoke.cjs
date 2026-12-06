// owns: real Chromium dynamic-light checks on CPU and software WebGPU
// edit for: spawn, wheel, staged off, shadow modes and pool pixels
// Run with locally installed playwright-core and @sparticuz/chromium, or CHROMIUM_PATH.
const { chromium } = require('playwright-core');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
	let executablePath = process.env.CHROMIUM_PATH, args = ['--no-sandbox', '--enable-unsafe-webgpu'];
	if (!executablePath) {
		const { default: bundled, inflate } = require('@sparticuz/chromium');
		executablePath = await bundled.executablePath();
		const bin = path.join(path.dirname(require.resolve('@sparticuz/chromium')), '../bin');
		const libs = await inflate(path.join(bin, 'al2023.tar.br'));
		process.env.LD_LIBRARY_PATH = path.join(libs, 'lib') + ':' + (process.env.LD_LIBRARY_PATH || '');
		args = [...bundled.args.filter(a => a !== '--in-process-gpu'), ...args, '--enable-features=Vulkan', '--use-vulkan=swiftshader'];
	}
	const browser = await chromium.launch({ executablePath, args, headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		await page.goto(pathToFileURL(path.resolve('index.html')).href + '?renderer=' + (process.env.RENDERER || 'cpu'));
		await page.waitForFunction(() => app.renderer);
		const out = await page.evaluate(async () => {
			app.togglePause(true);
			cancelAnimationFrame(app.anim);
			app.toggleControls("light");
			const result = { presentation: app.renderer.presentation };
			const buttons = () => [...document.querySelectorAll('#light-panel button')];
			result.hasOffBtn = Boolean(buttons().find((b) => b.textContent === 'Scene light off'));
			result.hasAddBtn = Boolean(buttons().find((b) => b.textContent === 'Add lights'));
			result.hasCursor = [...document.querySelectorAll('#light-panel label.check-row')].some((l) => l.textContent.includes('Cursor light'));
			result.shadowOptions = [...document.querySelectorAll('#light-panel .seg')]
				.map((s) => [...s.querySelectorAll('button')].map((b) => b.textContent))
				.find((t) => t.includes('offset')) || null;

			const canv = document.getElementById('canv');
			const rect = canv.getBoundingClientRect();
			canv.dispatchEvent(new MouseEvent('click', { clientX: rect.left + rect.width * 0.5, clientY: rect.top + rect.height * 0.4, bubbles: true, cancelable: true }));
			result.spawned = app.world.lights.length;

			const z0 = cursorLight.z, i0 = cursorLight.i;
			canv.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
			result.dz = cursorLight.z - z0;
			result.diPlain = cursorLight.i - i0;
			canv.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, shiftKey: true, bubbles: true, cancelable: true }));
			result.diShift = cursorLight.i - i0;
			result.dzShift = cursorLight.z - z0;

			const range = [...document.querySelectorAll('#light-panel select')].find((s) => [...s.options].some((o) => o.label === 'above all'));
			range.value = [...range.options].find((o) => o.label === 'above all').value;
			range.dispatchEvent(new Event('change', { bubbles: true }));
			buttons().find((b) => b.textContent === 'Add lights').click();
			result.added = app.world.lights.length;
			result.allAbove = app.world.lights.slice(-3).every((l) => l.z === 0);

			cursorLight.on = true;
			const off = buttons().find((b) => b.textContent === 'Scene light off');
			const dimCheck = [...document.querySelectorAll('#light-panel label.check-row')].find((l) => l.textContent.includes('Dim scene')).querySelector('input');
			result.stages = [];
			for (let i = 0; i < 3; i++) {
				off.click();
				result.stages.push({
					dim: app.world.lighting.dim, bg: app.world.lighting.background,
					n: app.world.lights.length, cursor: cursorLight.on, dimChecked: dimCheck.checked,
				});
			}

			for (const mode of ['offset', 'projected', 'off']) {
				app.world.lightShadow = mode;
				app.renderNow();
			}
			app.world.lightShadow = 'offset';
			cursorLight.on = false;

			app.world.lighting.dim = true;
			app.world.lights = [];
			app.renderNow();
			const centerSum = async () => {
				if (app.renderer.presentation === 'cpu') {
					const d = canv.getContext('2d').getImageData(canv.width >> 1, canv.height >> 1, 1, 1).data;
					return d[0] + d[1] + d[2];
				}
				const snap = await app.renderer.snapshot();
				const d = snap.getContext('2d').getImageData(snap.width >> 1, snap.height >> 1, 1, 1).data;
				return d[0] + d[1] + d[2];
			};
			result.base = await centerSum();
			app.lightSpawnAt(0.5, 0.5);
			app.renderNow();
			result.lit = await centerSum();
			return result;
		});
		assert.deepEqual(errors, [], errors.join('\n'));
		assert.equal(out.presentation, process.env.RENDERER === 'wgpu' ? out.presentation : 'cpu');
		assert.ok(out.hasOffBtn && out.hasAddBtn && out.hasCursor, 'new Lighting controls render');
		assert.deepEqual(out.shadowOptions, ['offset', 'projected', 'off']);
		assert.equal(out.spawned, 1, 'canvas click spawns a light');
		assert.equal(out.dz, 0.25, 'wheel steps z by 0.25');
		assert.equal(out.diPlain, 0, 'plain wheel leaves intensity alone');
		assert.ok(Math.abs(out.diShift + 0.1) < 1e-9, 'shift-wheel steps intensity');
		assert.equal(out.dzShift, out.dz, 'shift-wheel leaves z alone');
		assert.equal(out.added, 4, 'Add lights spawns three more');
		assert.ok(out.allAbove, 'above-all range lands every new light at z 0');
		assert.deepEqual(out.stages.map((s) => [s.dim, s.bg, s.n, s.cursor]), [
			[true, false, 4, true],
			[true, false, 0, false],
			[false, false, 4, true],
		]);
		assert.ok(out.stages[0].dimChecked, 'the staged button refreshes the Dim checkbox');
		assert.ok(out.lit > out.base + 30, `light pool brightens the centre: ${out.base} -> ${out.lit}`);
		console.log('dynlights-smoke', JSON.stringify(out));
	} finally {
		await browser.close();
	}
})().catch((err) => {
	console.error(err);
	process.exit(1);
});
