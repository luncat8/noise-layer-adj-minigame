// owns: real-browser Surface checks, hardware benchmark, smoke UI and evidence submission
// edit for: benchmark matrix, fixture probes, timings, screenshots and log persistence

const surfaceSmoke = { adapterInfo: 'unknown', adapter: null, device: null, textures: [], gpuErrors: [], captureInstalled: false, captureTextures: false, setup3D: null };

function smokeClean(value) {
	return String(value ?? '').replace(/[\r\n\t]+/g, '_').replace(/\s+/g, '_').slice(0, 180);
}

function smokeInstallCapture() {
	if (surfaceSmoke.captureInstalled) return;
	surfaceSmoke.captureInstalled = true;
	if (!navigator.gpu) return;
	const requestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
	navigator.gpu.requestAdapter = async () => {
		const adapter = await requestAdapter();
		if (!adapter) return null;
		surfaceSmoke.adapter = adapter;
		const info = adapter.info || {};
		surfaceSmoke.adapterInfo = smokeClean([info.vendor, info.architecture].filter(Boolean).join('/')) || 'unknown';
		if (adapter.smokeCapture) return adapter;
		adapter.smokeCapture = true;
		const requestDevice = adapter.requestDevice.bind(adapter);
		adapter.requestDevice = async () => {
			const device = await requestDevice();
			surfaceSmoke.device = device;
			surfaceSmoke.textures = [];
			surfaceSmoke.gpuErrors = [];
			device.addEventListener('uncapturederror', (event) => surfaceSmoke.gpuErrors.push(event.error.message));
			if (device.smokeCapture) return device;
			device.smokeCapture = true;
			const createTexture = device.createTexture.bind(device);
			device.createTexture = (descriptor) => {
				if (!surfaceSmoke.captureTextures) return createTexture(descriptor);
				const texture = createTexture({ ...descriptor, usage: descriptor.usage | GPUTextureUsage.COPY_SRC });
				const destroy = texture.destroy.bind(texture);
				texture.destroy = () => { texture.smokeDestroyed = true; destroy(); };
				surfaceSmoke.textures.push(texture);
				return texture;
			};
			return device;
		};
		return adapter;
	};
}

async function smokeProbe() {
	smokeInstallCapture();
	if (!navigator.gpu) throw Error('WebGPU is unavailable. Open this page in Chrome or Edge on http://localhost or https.');
	const adapter = await navigator.gpu.requestAdapter();
	if (!adapter) throw Error('No WebGPU adapter. Enable hardware acceleration and reload.');
}

function smokeSize(canvas, w, h) {
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	canvas.style.width = w / dpr + 'px';
	canvas.style.height = h / dpr + 'px';
	// clientWidth rounds CSS pixels; use fractional logical dimensions to target exact physical pixels.
	Object.defineProperties(canvas, { clientWidth: { configurable: true, value: w / dpr }, clientHeight: { configurable: true, value: h / dpr } });
}

async function smokeGpu(w, h) {
	const canvas = document.createElement('canvas');
	canvas.style.cssText = 'position:fixed;left:-10000px;top:0';
	smokeSize(canvas, w, h);
	document.body.append(canvas);
	let setupError = null;
	surfaceSmoke.setup3D = null;
	try {
		const renderer = await createWgpuRenderer(canvas, null, {
			onSetupError: (error, stage) => {
				if (stage === '3d') surfaceSmoke.setup3D = smokeClean(error.message || error);
				else setupError = error;
			},
		});
		if (!renderer) throw Error('WebGPU Surface renderer setup failed: ' + (setupError?.message || setupError || 'no adapter'));
		return { canvas, renderer, device: surfaceSmoke.device };
	} catch (error) { canvas.remove(); throw error; }
}

function smokeHalf(value) {
	const sign = value & 32768 ? -1 : 1;
	const exponent = value >> 10 & 31;
	const fraction = value & 1023;
	return sign * (exponent ? 2 ** (exponent - 15) * (1 + fraction / 1024) : 2 ** -14 * fraction / 1024);
}

async function smokeReadLinear(gpu, x, y) {
	const texture = surfaceSmoke.textures.find((t) => !t.smokeDestroyed && t.width === gpu.canvas.width && t.height === gpu.canvas.height && t.format === 'rgba16float');
	if (!texture) throw Error('No live linear Surface target for readback.');
	const buffer = gpu.device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
	const encoder = gpu.device.createCommandEncoder();
	encoder.copyTextureToBuffer({ texture, origin: [x, y] }, { buffer, bytesPerRow: 256 }, [1, 1]);
	gpu.device.queue.submit([encoder.finish()]);
	await buffer.mapAsync(GPUMapMode.READ);
	const result = Array.from(new Uint16Array(buffer.getMappedRange()).slice(0, 3), smokeHalf);
	buffer.unmap(); buffer.destroy();
	return result;
}

function smokeExpect(condition, message) {
	if (!condition) throw Error(message);
}

function smokeTile(fill) {
	const pix = new Uint8ClampedArray(TILE * TILE * 4);
	for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) fill(x / TILE, y / TILE, pix, (y * TILE + x) * 4);
	return pix;
}

function smokeSolid(r, g, b, a = 255) {
	return smokeTile((u, v, p, o) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = a; });
}

function smokeStripe(r, g, b) {
	return smokeTile((u, v, p, o) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = u >= 0.375 && u < 0.625 ? 255 : 0; });
}

function smokeDifferencePixels(before, after, output) {
	let sum = 0, max = 0, changed = 0, over5 = 0;
	for (let i = 0; i < before.length; i += 4) {
		let pixelMax = 0;
		for (let c = 0; c < 3; c++) {
			const difference = Math.abs(after[i + c] - before[i + c]);
			sum += difference; max = Math.max(max, difference); pixelMax = Math.max(pixelMax, difference);
			output[i + c] = Math.min(255, difference * 8);
		}
		output[i + 3] = 255;
		if (pixelMax) changed++;
		if (pixelMax >= 5) over5++;
	}
	const pixels = before.length / 4;
	return { mean: sum / (pixels * 3), max, changed, over5, pixels };
}

function smokeDifference(before, after, label, onLine, onFrame) {
	smokeExpect(before.width === after.width && before.height === after.height, 'Comparison dimensions differ');
	const canvas = document.createElement('canvas');
	canvas.width = before.width; canvas.height = before.height;
	const ctx = canvas.getContext('2d');
	const image = ctx.createImageData(canvas.width, canvas.height);
	const first = before.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
	const second = after.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
	const stats = smokeDifferencePixels(first, second, image.data);
	ctx.putImageData(image, 0, 0);
	onLine(`bounce_diff name=${label} mean_abs_rgb8=${stats.mean.toFixed(3)} max_abs_rgb8=${stats.max} changed_pixels=${stats.changed} pixels_ge_5=${stats.over5} pixels=${stats.pixels} image_gain=8`);
	const item = { label: label + '-diff-x8', dataUrl: canvas.toDataURL('image/png') };
	onFrame(item);
	return item;
}

async function smokeChecks(onLine, onProgress, onFrame) {
	onProgress('Surface parity fixtures');
	surfaceSmoke.captureTextures = true;
	const size = 256;
	let gpu;
	try { gpu = await smokeGpu(size, size); } catch (error) { surfaceSmoke.captureTextures = false; throw error; }
	onLine(`renderer 3d=${surfaceSmoke.setup3D ? 'unavailable' : 'ok'}${surfaceSmoke.setup3D ? ' error=' + surfaceSmoke.setup3D : ''}`);
	const frame = createSurfaceFrame();
	const cpuBounce = createSurfaceBounce();
	const lights = new Array(MAX_LIGHTS + 1);
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	const plane = (pix) => ({ pix, dirty: true, visible: true, opacity: 1, blend: 'normal', scale: size / (SPAN * dpr), ox: 0, oy: 0, material: { ...defaultMaterial(), roughness: 1 } });
	const front = plane(smokeSolid(60, 60, 60));
	const back = plane(smokeSolid(220, 40, 20));
	const scene = {
		layers: [front, back], bg: '#000000',
		lights: [{ x: 0.5, y: 0.5, z: 0, i: 1, color: [1, 1, 1], radius: 0.05 }, { x: 0.5, y: 0.5, z: 1, i: 1, color: [1, 1, 1], radius: 0.05 }],
		lighting: { ...defaultLighting(), mode: 'surface', indirect: 0 },
	};
	let passed = 0, total = 0, worst = 0;
	const thumbnails = [];
	const check = async (name, x, y) => {
		total++;
		gpu.renderer.render(scene);
		const got = await smokeReadLinear(gpu, x, y);
		const reference = { ...scene, layers: scene.layers.map((layer) => ({ ...layer, scale: layer.scale * dpr, ox: layer.ox * dpr, oy: layer.oy * dpr })) };
		buildSurfaceFrame(reference, size, size, lights, gatherLights(reference, lights), frame);
		if (scene.lighting.indirect > 0) {
			resizeSurfaceBounce(cpuBounce, size, size);
			buildSurfaceBounce(frame, cpuBounce);
		}
		const expected = shadeSurfaceSample(frame, x + 0.5, y + 0.5, [0, 0, 0], scene.lighting.indirect > 0 ? cpuBounce : null);
		let localWorst = 0;
		for (let c = 0; c < 3; c++) {
			const error = Math.abs(got[c] - expected[c]) / Math.max(1, expected[c]);
			localWorst = Math.max(localWorst, error);
			worst = Math.max(worst, error);
			smokeExpect(error <= 0.01, `${name} channel ${c}: GPU ${got[c]} CPU ${expected[c]}`);
		}
		passed++;
		onLine(`check name=${smokeClean(name)} pass=1 max_rel_err=${localWorst.toFixed(6)} gpu_rgb=${got.map((v) => v.toFixed(5)).join(',')} cpu_rgb=${expected.map((v) => v.toFixed(5)).join(',')}`);
		return { cpu: expected.slice(), gpu: got };
	};
	const capture = async (label) => {
		const canvas = await gpu.renderer.snapshot();
		const item = { label, dataUrl: canvas.toDataURL('image/png') };
		thumbnails.push(item); onFrame(item);
		return canvas;
	};
	try {
		const direct = await check('bounce_direct', 16, 128);
		const offImage = await capture('bounce-off');
		scene.lighting.indirect = 1;
		const bounced = await check('bounce_coloured', 16, 128);
		for (const path of ['cpu', 'gpu']) {
			smokeExpect(bounced[path][0] > direct[path][0] && bounced[path][0] > bounced[path][1] * 1.05, `${path} bounce did not add the lower plane colour.`);
			smokeExpect(bounced[path].every((v, c) => v <= direct[path][c] * 2.01), `${path} bounce exceeded the direct diffuse budget.`);
		}
		onLine(`bounce_probe x=16 y=128 gpu_delta_rgb=${bounced.gpu.map((v, c) => (v - direct.gpu[c]).toFixed(5)).join(',')} cpu_delta_rgb=${bounced.cpu.map((v, c) => (v - direct.cpu[c]).toFixed(5)).join(',')}`);
		passed++; total++;
		onLine('check name=bounce_energy_and_colour pass=1');
		const onImage = await capture('bounce-on');
		thumbnails.push(smokeDifference(offImage, onImage, 'bounce-fixture', onLine, onFrame));
		front.pix = smokeStripe(60, 60, 60); front.contourSdf = null; front.sdf = null; front.normalField = null; front.mesh3d = null; front.dirty = true;
		back.pix = smokeSolid(0, 0, 0); back.contourSdf = null; back.sdf = null; back.normalField = null; back.mesh3d = null; back.dirty = true;
		scene.lights = [scene.lights[0]];
		scene.lighting.indirect = 0;
		const holeDirect = await check('hole_direct', 16, 128);
		scene.lighting.indirect = 1;
		const holeBounce = await check('hole_bounce', 16, 128);
		smokeExpect(holeDirect.cpu.every((v, c) => Math.abs(v - holeBounce.cpu[c]) <= 0.002) && holeDirect.gpu.every((v, c) => Math.abs(v - holeBounce.gpu[c]) <= 0.002), 'Bounce leaked through an empty receiver texel.');
		passed++; total++;
		onLine('check name=bounce_silhouette pass=1');
		await capture('bounce-hole');
		smokeExpect(surfaceSmoke.gpuErrors.length === 0, surfaceSmoke.gpuErrors.join('\n'));
		onLine(`check name=gpu_errors pass=1 count=0 worst_rel_err=${worst.toFixed(6)}`);
		passed++; total++;
		smokeExpect(!surfaceSmoke.setup3D, 'WebGPU 3D pass setup failed: ' + surfaceSmoke.setup3D);
		return { ok: true, passed, total, wallMs: 0, thumbnails };
	} finally {
		gpu.renderer.dispose();
		gpu.canvas.remove();
		surfaceSmoke.captureTextures = false;
	}
}

function smokeWorld(layerCount) {
	const random = Math.random;
	let world;
	try { Math.random = () => 0.314159265; world = newScene(); } finally { Math.random = random; }
	world.layers.length = layerCount;
	world.lighting = { ...defaultLighting(), mode: 'surface', ambient: 0.03, softness: 1, quality: 'medium' };
	return world;
}

function smokeStats(samples) {
	let min = Infinity, max = -Infinity, sum = 0;
	for (let i = 0; i < samples.length; i++) {
		const value = samples[i];
		min = Math.min(min, value); max = Math.max(max, value); sum += value;
	}
	return [sum / samples.length, min, max];
}

async function smokeBenchmark(onLine, onProgress, quick = false, onFrame = () => {}) {
	onProgress('hardware benchmark');
	const gpu = await smokeGpu(800, 400);
	const cpuCanvas = document.createElement('canvas');
	cpuCanvas.style.cssText = 'position:fixed;left:-10000px;top:0';
	smokeSize(cpuCanvas, 800, 400);
	document.body.append(cpuCanvas);
	const cpu = createRenderer(cpuCanvas);
	const worlds = new Map([[2, smokeWorld(2)], [4, smokeWorld(4)]]);
	const motionKeys = ['ox', 'oy', 'ex', 'ey', 'coh', 'phase'];
	const initialMotion = new Map(Array.from(worlds.values(), (world) => [world, world.layers.map((layer) => motionKeys.map((key) => layer[key]))]));
	const resetMotion = (world) => {
		const saved = initialMotion.get(world);
		for (let i = 0; i < world.layers.length; i++) for (let k = 0; k < motionKeys.length; k++) world.layers[i][motionKeys[k]] = saved[i][k];
	};
	const gpuSamples = new Float64Array(8);
	const cpuSamples = new Float64Array(3);
	let configs = 0, direct800 = null;
	const sizes = quick ? [[800, 400]] : [[800, 400], [1920, 1080]];
	const layerCounts = quick ? [2] : [2, 4];
	const lightCounts = quick ? [1] : [1, 6];
	const moves = quick ? [false] : [false, true];
	const bounces = [false, true];
	// Cover every quality tier and both softness endpoints without multiplying the full
	// resolution/layer/light/motion matrix. Medium softness 1 is in the base matrix.
	const samplingSweep = quick ? [] : [['low', 0], ['low', 1], ['medium', 0], ['high', 0], ['high', 1]];
	const total = sizes.length * layerCounts.length * lightCounts.length * moves.length * bounces.length + samplingSweep.length * bounces.length;
	const head = (w, h, world, lights, moving, bounce, sweep = 0) => `bench w=${w} h=${h} layers=${world.layers.length} lights=${lights} moving=${moving ? 1 : 0} bounce=${bounce ? 1 : 0} q=${world.lighting.quality} soft=${world.lighting.softness} sweep=${sweep}`;
	const thumbnails = [];
	let benchmarkOff = null;
	try {
		const status = gpu.renderer.surfaceStatus({ ...defaultLighting(), mode: 'surface', indirect: 1, quality: 'medium', softness: 1 });
		onLine(`renderer status=${smokeClean(status)} 3d=${gpu.renderer.has3D ? 'on' : 'off'}`);
		smokeExpect(!status.includes('bounce unavailable'), 'Bounce is unavailable on this adapter; cannot benchmark bounce-on.');
		for (const [w, h] of sizes) {
			smokeSize(gpu.canvas, w, h);
			smokeSize(cpuCanvas, w, h);
			for (const layers of layerCounts) for (const lightCount of lightCounts) for (const moving of moves) for (const bounce of bounces) {
				const world = worlds.get(layers);
				resetMotion(world);
				world.lighting.indirect = bounce ? 1 : 0;
				world.lights = Array.from({ length: lightCount }, (_, i) => ({ x: (i + 0.5) / lightCount, y: 0.35 + (i % 3) * 0.15, z: i % layers + 0.25, i: 1, color: [1, 0.9, 0.7], radius: 0.3 }));
				const stepFrame = () => { if (moving) step(world, 1 / 60); };
				for (let i = 0; i < 2; i++) { stepFrame(); gpu.renderer.render(world); await gpu.device.queue.onSubmittedWorkDone(); }
				smokeExpect(gpu.canvas.width === w && gpu.canvas.height === h, 'GPU benchmark dimensions do not match');
				let start = performance.now();
				for (let i = 0; i < gpuSamples.length; i++) {
					const tick = performance.now();
					stepFrame(); gpu.renderer.render(world); await gpu.device.queue.onSubmittedWorkDone();
					gpuSamples[i] = performance.now() - tick;
				}
				const gpuWall = performance.now() - start;
				resetMotion(world);
				for (let i = 0; i < 2; i++) { stepFrame(); cpu.render(world); }
				smokeExpect(cpuCanvas.width === w && cpuCanvas.height === h, 'CPU benchmark dimensions do not match');
				for (let i = 0; i < cpuSamples.length; i++) {
					const tick = performance.now();
					stepFrame(); cpu.render(world);
					cpuSamples[i] = performance.now() - tick;
				}
				const [gpuMean, gpuMin, gpuMax] = smokeStats(gpuSamples);
				const [cpuMean, cpuMin, cpuMax] = smokeStats(cpuSamples);
				onLine(`${head(w, h, world, lightCount, moving, bounce)} n=${gpuSamples.length} gpu_mean_ms=${gpuMean.toFixed(2)} gpu_min_ms=${gpuMin.toFixed(2)} gpu_max_ms=${gpuMax.toFixed(2)} gpu_wall_ms=${gpuWall.toFixed(2)} cpu_n=${cpuSamples.length} cpu_mean_ms=${cpuMean.toFixed(2)} cpu_min_ms=${cpuMin.toFixed(2)} cpu_max_ms=${cpuMax.toFixed(2)}`);
				if (w === 800 && layers === 2 && lightCount === 1 && !moving) {
					const picture = await gpu.renderer.snapshot();
					const item = { label: `bench-800x400-2x1-${bounce ? 'bounce-on' : 'bounce-off'}`, dataUrl: picture.toDataURL('image/png') };
					thumbnails.push(item); onFrame(item);
					if (!bounce) benchmarkOff = picture;
					else thumbnails.push(smokeDifference(benchmarkOff, picture, 'bench-800x400-2x1', onLine, onFrame));
				}
				if (w === 800 && !bounce) direct800 = direct800 === null ? gpuMean : Math.max(direct800, gpuMean);
				configs++;
				onProgress(`benchmark ${configs}/${total} · ${w}×${h} · ${layers} layers · ${lightCount} lights`);
			}
		}
		smokeSize(gpu.canvas, 800, 400);
		smokeSize(cpuCanvas, 800, 400);
		for (const [quality, softness] of samplingSweep) for (const bounce of bounces) {
			const world = worlds.get(4);
			resetMotion(world);
			world.lighting.quality = quality; world.lighting.softness = softness; world.lighting.indirect = bounce ? 1 : 0;
			world.lights = [{ x: 0.5, y: 0.35, z: 0.25, i: 1, color: [1, 0.9, 0.7], radius: 0.3 }];
			for (let i = 0; i < 2; i++) { gpu.renderer.render(world); await gpu.device.queue.onSubmittedWorkDone(); }
			smokeExpect(gpu.canvas.width === 800 && gpu.canvas.height === 400, 'GPU sweep dimensions do not match');
			for (let i = 0; i < gpuSamples.length; i++) {
				const tick = performance.now();
				gpu.renderer.render(world); await gpu.device.queue.onSubmittedWorkDone();
				gpuSamples[i] = performance.now() - tick;
			}
			cpu.render(world);
			smokeExpect(cpuCanvas.width === 800 && cpuCanvas.height === 400, 'CPU sweep dimensions do not match');
			for (let i = 0; i < cpuSamples.length; i++) {
				const tick = performance.now();
				cpu.render(world);
				cpuSamples[i] = performance.now() - tick;
			}
			const [gpuMean, gpuMin, gpuMax] = smokeStats(gpuSamples);
			const [cpuMean, cpuMin, cpuMax] = smokeStats(cpuSamples);
			onLine(`${head(800, 400, world, 1, false, bounce, 1)} n=${gpuSamples.length} gpu_mean_ms=${gpuMean.toFixed(2)} gpu_min_ms=${gpuMin.toFixed(2)} gpu_max_ms=${gpuMax.toFixed(2)} cpu_n=${cpuSamples.length} cpu_mean_ms=${cpuMean.toFixed(2)} cpu_min_ms=${cpuMin.toFixed(2)} cpu_max_ms=${cpuMax.toFixed(2)}`);
			configs++;
			onProgress(`benchmark ${configs}/${total} · sampling sweep · ${quality} · soft ${softness} · bounce ${bounce ? 'on' : 'off'}`);
		}
		const budgetPass = direct800 !== null && direct800 <= 16.7;
		onLine(`budget name=direct_800x400_medium_soft target_ms=16.7 worst_mean_ms=${direct800.toFixed(2)} pass=${budgetPass ? 1 : 0}`);
		smokeExpect(surfaceSmoke.gpuErrors.length === 0, surfaceSmoke.gpuErrors.join('\n'));
		return { ok: budgetPass, passed: budgetPass ? 1 : 0, total: 1, wallMs: 0, thumbnails };
	} finally {
		cpu.dispose();
		gpu.renderer.dispose();
		gpu.canvas.remove(); cpuCanvas.remove();
	}
}

function smokeBrowser(userAgent) {
	const patterns = [['Edge', /Edg\/(\d+)/], ['Chrome', /(?:Chrome|Chromium)\/(\d+)/], ['Firefox', /Firefox\/(\d+)/], ['Safari', /Version\/(\d+).*Safari/]];
	for (const [name, pattern] of patterns) {
		const match = userAgent.match(pattern);
		if (match) return name + '/' + match[1];
	}
	return 'unknown';
}

function smokeEnvLine() {
	const info = surfaceSmoke.adapter?.info || {};
	return `env isolated=${globalThis.crossOriginIsolated ? 1 : 0} fallback_adapter=${smokeClean(info.isFallbackAdapter ?? surfaceSmoke.adapter?.isFallbackAdapter ?? 'unknown')} adapter=${smokeClean(surfaceSmoke.adapterInfo)} browser=${smokeBrowser(navigator.userAgent)} dpr=${devicePixelRatio} viewport=${innerWidth}x${innerHeight}`;
}

async function smokeRunSuite(kind, options = {}) {
	const onLine = options.onLine || (() => {});
	const onProgress = options.onProgress || (() => {});
	const onFrame = options.onFrame || (() => {});
	const started = performance.now();
	await smokeProbe();
	onLine(smokeEnvLine());
	if (!globalThis.crossOriginIsolated) onLine('warning name=timer_precision reason=page_not_cross_origin_isolated');
	const reports = [];
	if (kind === 'all' || kind === 'checks') reports.push(await smokeChecks(onLine, onProgress, onFrame));
	if (kind === 'all' || kind === 'benchmark') reports.push(await smokeBenchmark(onLine, onProgress, new URLSearchParams(location.search).get('quick') === '1', onFrame));
	smokeExpect(surfaceSmoke.gpuErrors.length === 0, surfaceSmoke.gpuErrors.join('\n'));
	const passed = reports.reduce((sum, report) => sum + report.passed, 0);
	const total = reports.reduce((sum, report) => sum + report.total, 0);
	const wallMs = performance.now() - started;
	onLine(`result pass=${passed} fail=${total - passed} wall_ms=${wallMs.toFixed(1)}`);
	return { ok: reports.every((report) => report.ok), passed, total, wallMs, thumbnails: reports.flatMap((report) => report.thumbnails) };
}

async function smokeSendEvidence(text, frames) {
	const response = await fetch('/__evidence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'surface-smoke', text, frames }) });
	const result = await response.json();
	if (!response.ok || !result.ok) throw Error(result.error || 'Evidence server rejected the log.');
	return result;
}

function smokeCopyText(text) {
	if (navigator.clipboard) return navigator.clipboard.writeText(text);
	const area = document.createElement('textarea');
	area.value = text;
	document.body.append(area);
	area.select();
	document.execCommand('copy');
	area.remove();
	return Promise.resolve();
}

function smokeDownloadText(text, filename) {
	const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
	const link = document.createElement('a');
	link.href = url;
	link.download = filename || 'surface-smoke.log';
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function smokeRenderThumbnails(host, thumbnails) {
	host.textContent = '';
	for (const item of thumbnails) {
		const card = document.createElement('div');
		card.className = 'thumb-card';
		const image = document.createElement('img');
		image.src = item.dataUrl;
		image.alt = item.label;
		const title = document.createElement('div');
		title.className = 'thumb-title';
		title.textContent = item.label;
		card.append(image, title);
		host.append(card);
	}
}

function smokeInit() {
	const out = document.getElementById('out');
	const status = document.getElementById('status');
	const banner = document.getElementById('summary-banner');
	const filmstrip = document.getElementById('filmstrip');
	const evidenceStatus = document.getElementById('evidence-status');
	const runIds = ['run-all', 'run-checks', 'run-benchmark'];
	let log = [], frames = [], inFlight = false, timer = 0, started = 0, phase = '', savedFile = '';
	const logText = () => log.join('\n') + '\n';
	const showLog = () => { out.textContent = logText(); out.scrollTop = out.scrollHeight; };
	const applySaved = (saved) => { log = saved.text.replace(/\n$/, '').split('\n'); savedFile = saved.file; showLog(); evidenceStatus.textContent = `Saved ${saved.file} · ${saved.frameCount} screenshots`; };
	const pageErrors = [];
	window.addEventListener('error', (event) => pageErrors.push(event.message));
	window.addEventListener('unhandledrejection', (event) => pageErrors.push(String(event.reason)));
	const say = (line) => {
		log.push(line);
		showLog();
		console.log(line);
	};
	const updateStatus = () => {
		if (!inFlight) return;
		status.textContent = `${phase} · ${((performance.now() - started) / 1000).toFixed(1)} s`;
	};
	const run = async (kind) => {
		if (inFlight) return;
		inFlight = true;
		log = []; frames = []; savedFile = ''; evidenceStatus.textContent = ''; pageErrors.length = 0;
		smokeRenderThumbnails(filmstrip, frames);
		for (const id of [...runIds, 'copy', 'save', 'send']) document.getElementById(id).disabled = true;
		status.hidden = false; phase = 'starting'; started = performance.now(); updateStatus();
		timer = setInterval(updateStatus, 100);
		banner.className = ''; banner.textContent = 'Running…';
		const persist = async () => {
			if (location.protocol === 'file:' || new URLSearchParams(location.search).get('save') === '0') return;
			try {
				const saved = await smokeSendEvidence(logText(), frames);
				applySaved(saved);
			} catch (error) {
				evidenceStatus.textContent = 'Evidence save failed: ' + (error.message || error);
			}
		};
		try {
			const report = await smokeRunSuite(kind, { onLine: say, onFrame: (item) => { frames.push(item); smokeRenderThumbnails(filmstrip, frames); }, onProgress: (value) => { phase = value; updateStatus(); } });
			smokeRenderThumbnails(filmstrip, frames);
			for (const error of pageErrors) say('page_error=' + smokeClean(error));
			const ok = report.ok && pageErrors.length === 0;
			banner.className = ok ? 'pass' : 'fail';
			banner.textContent = `${ok ? 'PASS' : 'FAIL'} · ${report.passed}/${report.total} · ${(report.wallMs / 1000).toFixed(1)} s`;
			say(`result page_errors=${pageErrors.length} pass=${ok ? 1 : 0}`);
			await persist();
		} catch (error) {
			for (const pageError of pageErrors) say('page_error=' + smokeClean(pageError));
			say(`result page_errors=${pageErrors.length} pass=0`);
			say('error=' + smokeClean(error.stack || error));
			banner.className = 'fail'; banner.textContent = 'FAIL · ' + (error.message || error);
			await persist();
		} finally {
			clearInterval(timer); timer = 0; inFlight = false; status.hidden = true;
			for (const id of [...runIds, 'copy', 'save', 'send']) document.getElementById(id).disabled = false;
		}
	};
	document.getElementById('run-all').addEventListener('click', () => run('all'));
	document.getElementById('run-checks').addEventListener('click', () => run('checks'));
	document.getElementById('run-benchmark').addEventListener('click', () => run('benchmark'));
	document.getElementById('copy').addEventListener('click', async () => {
		try { await smokeCopyText(logText()); evidenceStatus.textContent = 'Log copied'; }
		catch (error) { evidenceStatus.textContent = 'Copy failed: ' + (error.message || error); }
	});
	document.getElementById('save').addEventListener('click', () => { smokeDownloadText(logText(), savedFile.split('/').pop()); evidenceStatus.textContent = 'Log downloaded'; });
	document.getElementById('send').addEventListener('click', async () => {
		for (const id of [...runIds, 'copy', 'save', 'send']) document.getElementById(id).disabled = true;
		try { applySaved(await smokeSendEvidence(logText(), frames)); }
		catch (error) { evidenceStatus.textContent = 'Evidence save failed: ' + (error.message || error); }
		finally { for (const id of [...runIds, 'copy', 'save', 'send']) document.getElementById(id).disabled = false; }
	});
	document.getElementById('send').hidden = location.protocol === 'file:';
	window.__surfaceSmokeReady = true;
	say('ready · real-browser Surface checks and hardware benchmark');
	const query = new URLSearchParams(location.search);
	const kind = query.get('run') || (query.get('autorun') === '0' ? '' : 'all');
	if (kind) setTimeout(() => run(kind), 120);
}

surfaceSmoke.init = smokeInit;
surfaceSmoke.runSuite = smokeRunSuite;
if (typeof module !== 'undefined') module.exports = { surfaceSmoke, smokeRunSuite, smokeEnvLine, smokeBrowser, smokeWorld, smokeSize, smokeBenchmark, smokeDifferencePixels };
