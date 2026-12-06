// owns: direct Surface frame-time measurement on WebGPU and the CPU reference
// edit for: benchmark sizes, layer/light counts, frame counts
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { launch } = require('../tests/chromium-launch.cjs');

(async () => {
	const browser = await launch();
	try {
		const page = await browser.newPage();
		await page.goto(pathToFileURL(path.resolve('index.html')).href + '?renderer=cpu');
		await page.waitForFunction(() => app.renderer);
		const lines = await page.evaluate(async () => {
			cancelAnimationFrame(app.anim);
			let device;
			const requestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
			let adapterInfo = 'unknown';
			navigator.gpu.requestAdapter = async () => {
				const adapter = await requestAdapter();
				adapterInfo = (adapter.info?.vendor || '') + '/' + (adapter.info?.architecture || adapter.info?.description || '');
				const requestDevice = adapter.requestDevice.bind(adapter);
				adapter.requestDevice = async () => (device = await requestDevice());
				return adapter;
			};
			const out = [];
			const sizes = [[800, 600], [1920, 1080]];
			for (const [w, h] of sizes) {
				const canvas = document.createElement('canvas');
				canvas.style.cssText = `width:${w}px;height:${h}px;position:fixed;left:0;top:0`;
				document.body.append(canvas);
				const gpu = await createWgpuRenderer(canvas);
				const cpu = createRenderer(document.createElement('canvas'));
				for (const layers of [4, MAX_LAYERS]) for (const lights of [1, MAX_LIGHTS]) for (const moving of [false, true]) {
					const world = newScene();
					while (world.layers.length < layers) addLayer(world);
					world.lighting = { ...defaultLighting(), mode: 'surface', ambient: 0.05 };
					world.lights = Array.from({ length: lights }, (_, i) => ({ x: (i + 0.5) / lights, y: 0.4, z: (i % layers) + 0.25, i: 1, color: [1, 0.9, 0.7], radius: 0.3 }));
					const frame = () => { if (moving) step(world, 1 / 60); };
					frame(); gpu.render(world); await device.queue.onSubmittedWorkDone();
					const n = 6;
					let t0 = performance.now();
					for (let k = 0; k < n; k++) { frame(); gpu.render(world); await device.queue.onSubmittedWorkDone(); }
					const gpuMs = (performance.now() - t0) / n;
					const cpuCanvas = document.createElement('canvas');
					cpuCanvas.style.cssText = `width:${w}px;height:${h}px;position:fixed;left:0;top:0`;
					document.body.append(cpuCanvas);
					const cpuR = createRenderer(cpuCanvas);
					const cpuMs = {};
					for (const quality of ['low', 'medium']) {
						world.lighting.quality = quality;
						cpuR.render(world);
						t0 = performance.now();
						for (let k = 0; k < 2; k++) { frame(); cpuR.render(world); }
						cpuMs[quality] = (performance.now() - t0) / 2;
					}
					cpuCanvas.remove();
					out.push(`w=${w} h=${h} layers=${layers} lights=${lights} moving=${moving ? 1 : 0} dpr=${devicePixelRatio} gpu_ms=${gpuMs.toFixed(1)} cpu_low_ms=${cpuMs.low.toFixed(1)} cpu_medium_ms=${cpuMs.medium.toFixed(1)} adapter=${adapterInfo.replace(/\s+/g, '_')}`);
				}
				cpu.dispose();
				gpu.dispose();
				canvas.remove();
			}
			return out;
		});
		for (const line of lines) console.log(line + ' plan=lighting.5-gate2');
	} finally {
		await browser.close();
	}
})().catch((error) => { console.error(error); process.exitCode = 1; });
