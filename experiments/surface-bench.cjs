// owns: Surface frame-time measurement on WebGPU and the CPU reference, including one-bounce
// edit for: benchmark sizes, layer/light counts, frame counts, sampling and bounce sweeps
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { launch } = require('../tests/chromium-launch.cjs');

(async () => {
	const browser = await launch();
	try {
		const page = await browser.newPage();
		await page.goto(pathToFileURL(path.resolve('index.html')).href + '?renderer=cpu');
		await page.waitForFunction(() => app.renderer);
		await page.evaluate(async () => {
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
			// Force the overrides to run so the adapter info and device are captured.
			const probe = await navigator.gpu.requestAdapter();
			if (probe) await probe.requestDevice();
			window.benchSurface = { get device() { return device; }, adapterInfo };
		});
		for (const [w, h] of [[800, 400], [1920, 1080]]) {
			const lines = await page.evaluate(async ([sizeW, sizeH]) => {
				const { adapterInfo } = window.benchSurface;
				const [w, h] = [sizeW, sizeH];
				const out = [];
				const canvas = document.createElement('canvas');
				const dpr = Math.min(devicePixelRatio || 1, 2);
				const sizeCanvas = (canvas) => {
					canvas.style.cssText = `width:${w / dpr}px;height:${h / dpr}px;position:fixed;left:0;top:0`;
					Object.defineProperties(canvas, { clientWidth: { value: w / dpr }, clientHeight: { value: h / dpr } });
				};
				sizeCanvas(canvas);
				document.body.append(canvas);
				const gpu = await createWgpuRenderer(canvas);
				const device = window.benchSurface.device;
				for (const layers of [2, 4]) for (const lights of [1, 6]) for (const moving of [false, true]) {
					const world = newScene();
					world.layers.length = layers;
					world.lighting = { ...defaultLighting(), mode: 'surface', ambient: 0.05 };
					world.lights = Array.from({ length: lights }, (_, i) => ({ x: (i + 0.5) / lights, y: 0.4, z: (i % layers) + 0.25, i: 1, color: [1, 0.9, 0.7], radius: 0.3 }));
					const frame = () => { if (moving) step(world, 1 / 60); };
					const cpuCanvas = document.createElement('canvas');
					sizeCanvas(cpuCanvas);
					document.body.append(cpuCanvas);
					const cpu = createRenderer(cpuCanvas);
					const head = `w=${w} h=${h} layers=${layers} lights=${lights} moving=${moving ? 1 : 0} dpr=${devicePixelRatio} adapter=${adapterInfo.replace(/\s+/g, '_')}`;
					// Hard shadows keep the baseline frame count; the soft sweep uses three.
					for (const indirect of [0, 1]) for (const soft of [0, 1]) for (const quality of (soft ? ['low', 'medium', 'high'] : ['medium'])) {
						const n = soft ? 3 : 6;
						world.lighting.indirect = indirect;
						world.lighting.softness = soft;
						world.lighting.quality = quality;
						frame(); gpu.render(world); await device.queue.onSubmittedWorkDone();
						let t0 = performance.now();
						for (let k = 0; k < n; k++) { frame(); gpu.render(world); await device.queue.onSubmittedWorkDone(); }
						const gpuMs = (performance.now() - t0) / n;
						cpu.render(world);
						t0 = performance.now();
						for (let k = 0; k < 2; k++) { frame(); cpu.render(world); }
						const cpuMs = (performance.now() - t0) / 2;
						out.push(`${head} bounce=${indirect} soft=${soft} q=${quality} n=${n} gpu_ms=${gpuMs.toFixed(1)} cpu_ms=${cpuMs.toFixed(1)}`);
					}
					cpu.dispose();
					cpuCanvas.remove();
				}
				gpu.dispose();
				canvas.remove();
				return out;
			}, [w, h]);
			for (const line of lines) console.log(line + ' plan=lighting.5-gate4');
		}
	} finally {
		await browser.close();
	}
})().catch((error) => { console.error(error); process.exitCode = 1; });
