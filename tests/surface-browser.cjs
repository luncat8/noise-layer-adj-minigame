// owns: real WebGPU Surface shader validation, linear readback against the CPU reference, emission isolation
// edit for: Surface GPU/CPU parity fixtures and tolerances; optional Playwright/Chromium runner
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const assert = require('node:assert/strict');
const { launch } = require('./chromium-launch.cjs');

(async () => {
	const browser = await launch();
	try {
		const page = await browser.newPage();
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		await page.goto(pathToFileURL(path.resolve('index.html')).href + '?renderer=cpu');
		await page.waitForFunction(() => app.renderer);
		const result = await page.evaluate(async () => {
			cancelAnimationFrame(app.anim);
			const gpuErrors = [], textures = [];
			let device;
			const requestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
			navigator.gpu.requestAdapter = async () => {
				const adapter = await requestAdapter();
				if (!adapter) return null;
				const requestDevice = adapter.requestDevice.bind(adapter);
				adapter.requestDevice = async () => {
					device = await requestDevice();
					device.addEventListener('uncapturederror', (e) => gpuErrors.push(e.error.message));
					const createTexture = device.createTexture.bind(device);
					device.createTexture = (descriptor) => {
						const texture = createTexture({ ...descriptor, usage: descriptor.usage | GPUTextureUsage.COPY_SRC });
						const destroy = texture.destroy.bind(texture);
						texture.destroy = () => { texture.testDestroyed = true; destroy(); };
						textures.push(texture);
						return texture;
					};
					return device;
				};
				return adapter;
			};
			const size = 128;
			const canvas = document.createElement('canvas');
			canvas.style.cssText = `width:${size}px;height:${size}px`;
			document.body.append(canvas);
			const gpu = await createWgpuRenderer(canvas);
			if (!gpu) throw Error('WebGPU required, no silent fallback');
			const half = (v) => (v & 32768 ? -1 : 1) * ((v >> 10 & 31) ? 2 ** ((v >> 10 & 31) - 15) * (1 + (v & 1023) / 1024) : 2 ** -14 * (v & 1023) / 1024);
			const live = () => textures.filter((t) => !t.testDestroyed && t.width === canvas.width && t.height === canvas.height && t.format === 'rgba16float');
			const readLinear = async (texture, x, y) => {
				const buffer = device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
				const encoder = device.createCommandEncoder();
				encoder.copyTextureToBuffer({ texture, origin: [x, y] }, { buffer, bytesPerRow: 256 }, [1, 1]);
				device.queue.submit([encoder.finish()]);
				await buffer.mapAsync(GPUMapMode.READ);
				const v = Array.from(new Uint16Array(buffer.getMappedRange()).slice(0, 3), half);
				buffer.unmap(); buffer.destroy();
				return v;
			};
			const tile = (fill) => {
				const pix = new Uint8ClampedArray(TILE * TILE * 4);
				for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) fill(x / TILE, y / TILE, pix, (y * TILE + x) * 4);
				return pix;
			};
			const solid = (r, g, b) => tile((u, v, p, o) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = 255; });
			// Opaque vertical stripe u in [0.375, 0.625), transparent elsewhere.
			const stripe = (r, g, b, a = 255) => tile((u, v, p, o) => { p[o] = r; p[o + 1] = g; p[o + 2] = b; p[o + 3] = u >= 0.375 && u < 0.625 ? a : 0; });
			const plane = (pix, material) => ({ pix, dirty: true, visible: true, opacity: 1, blend: 'normal', scale: size / SPAN, ox: 0, oy: 0, material: { ...defaultMaterial(), ...material } });
			const front = plane(stripe(230, 230, 230));
			const back = plane(solid(200, 120, 60));
			const scene = { layers: [front, back], bg: '#203040', fade: 0.3, shadow: 0.4, lightShadow: 'projected', lights: [], lighting: { ...defaultLighting(), mode: 'surface' } };
			const frame = createSurfaceFrame();
			const cpuBounce = createSurfaceBounce();
			const lights = new Array(MAX_LIGHTS + 1).fill(null);
			const expected = [0, 0, 0];
			let worst = 0;
			const check = async (label, x, y, tolerance = 0.01) => {
				gpu.render(scene);
				const got = await readLinear(live()[0], x, y);
				buildSurfaceFrame(scene, size, size, lights, gatherLights(scene, lights), frame);
				if (scene.lighting.indirect > 0) {
					resizeSurfaceBounce(cpuBounce, size, size);
					buildSurfaceBounce(frame, cpuBounce);
				}
				shadeSurfaceSample(frame, x + 0.5, y + 0.5, expected, scene.lighting.indirect > 0 ? cpuBounce : null);
				for (let c = 0; c < 3; c++) {
					const err = Math.abs(got[c] - expected[c]) / Math.max(1, expected[c]);
					worst = Math.max(worst, err);
					if (err > tolerance) throw Error(`${label} @${x},${y} ch${c}: gpu ${got[c]} cpu ${expected[c]}`);
				}
				return expected.slice();
			};
			const light = { x: 0.5, y: 0.5, z: 0, i: 1, color: [1, 1, 1], radius: 0.05 };
			const out = {};
			scene.lights = [];
			out.dark = await check('all off is black', 8, 64);
			if (Math.max(...out.dark) > 1e-6) throw Error('lights and ambient off must leave covered receivers black');
			scene.lighting.ambient = 0.1;
			out.ambient = await check('ambient', 8, 64);
			scene.lighting.ambient = 0;
			scene.lights = [light];
			out.front = await check('front stripe lit', 64, 64);
			out.lit = await check('back lit beside shadow', 8, 64);
			out.shadow = await check('back shadowed by stripe', 30, 64);
			if (out.shadow[0] > 1e-6 || out.lit[0] < 0.05) throw Error('stripe must block only its own segment');
			out.offAxis = await check('back lit far side', 120, 100);
			front.opacity = 0.5;
			out.halfShadow = await check('half-opacity caster', 30, 64);
			front.opacity = 1;
			front.pix = stripe(230, 230, 230, 128); front.dirty = true;
			out.alphaShadow = await check('fractional alpha caster', 30, 64);
			front.pix = stripe(230, 230, 230); front.dirty = true;
			front.visible = false;
			out.hidden = await check('hidden caster', 30, 64);
			front.visible = true;
			scene.lights = [light, { ...light, x: 0.05, i: 0.5 }];
			out.second = await check('second light unblocked', 30, 64);
			back.material.emissive = '#406080'; back.material.emissiveStrength = 0.5;
			out.emissive = await check('emissive not shadowed', 30, 64);
			back.material.emissiveStrength = 0;
			back.material.roughness = 0.15; back.material.metallic = 0.6;
			out.specular = await check('rough/metal highlight', 8, 64);
			back.material.roughness = 0.5; back.material.metallic = 0;
			scene.lights = [{ ...light, z: 1.8 }];
			out.behind = await check('source behind receiver', 8, 64);
			back.material.transmission = 0.7;
			out.backlight = await check('thin-sheet backlight', 8, 64);
			back.material.transmission = 0;
			scene.layers = [back];
			back.pix = stripe(200, 120, 60); back.dirty = true;
			back.material.rim = 1;
			scene.lights = [{ ...light, x: 0.1, z: 1.8 }];
			out.rimEdge = await check('opaque material-side rim edge', 48, 64, 0.3);
			out.rimInterior = await check('rim leaves opaque interior dark', 64, 64);
			out.rimHole = await check('rim leaves hole unlit', 20, 64);
			back.material.rim = 0;
			out.rimEdgeFlat = await check('opaque edge without rim', 48, 64);
			out.rimInteriorFlat = await check('opaque interior without rim', 64, 64);
			out.rimHoleFlat = await check('hole without rim', 20, 64);
			if (!(out.rimEdge[0] > out.rimEdgeFlat[0] + 0.02) || Math.max(...out.rimInterior.map((v, c) => Math.abs(v - out.rimInteriorFlat[c]))) > 1e-6 || Math.max(...out.rimHole.map((v, c) => Math.abs(v - out.rimHoleFlat[c]))) > 1e-6) throw Error(`rim must isolate a covered alpha edge without translucence: ${JSON.stringify({ edge: out.rimEdge, flat: out.rimEdgeFlat, interior: out.rimInterior, hole: out.rimHole })}`);
			back.pix = solid(200, 120, 60); back.dirty = true;
			scene.layers = [front, back];
			scene.lights = [{ ...light, x: 0.5, y: 0.2, z: 1, radius: 0.6 }];
			out.spriteCovered = await check('sprite behind front stripe', 64, 26);
			scene.lights[0].x = 0.25;
			out.spriteOpen = await check('sprite in front of back', 32, 26);
			scene.lights = [];
			scene.lighting.background = true;
			back.pix = stripe(200, 120, 60); back.dirty = true;
			out.backgroundGlow = await check('background emitter through holes', 20, 64);
			front.visible = false;
			out.opaqueBack = await check('one-sided sheet ignores the background source', 64, 64);
			back.material.transmission = 0.5;
			out.backgroundBacklight = await check('background backlights a thin sheet', 64, 64);
			back.material.transmission = 0;
			scene.lighting.background = false;
			scene.lighting.deep = true;
			out.carrierGlow = await check('carrier emitter', 64, 64);
			front.visible = true;
			out.carrierLight = await check('carrier lights the background', 20, 64);
			scene.lighting.deep = false;
			scene.lighting.depthScale = 0.05;
			scene.lights = [light];
			out.shallow = await check('depth approaching a plane', 64, 64);
			scene.lighting.depthScale = 1;
			// Soft-shadow diffusion: CPU reference and GPU shade the same disk samples.
			scene.lighting.background = false; scene.lighting.deep = false;
			back.pix = solid(200, 120, 60); back.dirty = true;
			scene.lighting.softness = 0;
			scene.lights = [{ x: 0.625, y: 0.5, z: 0, i: 1, color: [1, 1, 1], radius: 0.3 }];
			const hardPenumbra = await check('hard shadow at the penumbra point', 44, 64);
			scene.lighting.softness = 1;
			for (const [q, key] of [['low', 'softLow'], ['medium', 'softMedium'], ['high', 'softHigh']]) {
				scene.lighting.quality = q;
				out[key] = await check('soft penumbra ' + q, 44, 64);
			}
			if (hardPenumbra[0] !== 0) throw Error('the direct ray must be blocked at the penumbra point');
			if (!(out.softMedium[0] > hardPenumbra[0] && out.softHigh[0] > hardPenumbra[0])) throw Error('diffusion must lift the hard shadow');
			front.visible = false;
			const softOpen = await check('soft unshadowed same receiver', 44, 64);
			front.visible = true;
			if (!(out.softHigh[0] < softOpen[0])) throw Error('diffused penumbra must stay below the unshadowed value');
			// One-bounce diffuse: a dark top receiver picks up red light from the plane below.
			front.pix = solid(60, 60, 60); front.dirty = true;
			back.pix = solid(220, 40, 20); back.dirty = true;
			front.material.roughness = 1; back.material.roughness = 1;
			scene.lighting.softness = 0; scene.lighting.indirect = 0;
			scene.lights = [{ x: 0.5, y: 0.5, z: 0, i: 1, color: [1, 1, 1], radius: 0.05 }, { x: 0.5, y: 0.5, z: 1, i: 1, color: [1, 1, 1], radius: 0.05 }];
			out.bounceDirect = await check('bounce off direct receiver', 8, 64);
			scene.lighting.indirect = 1;
			out.bounceOn = await check('one-bounce coloured receiver', 8, 64);
			if (!(out.bounceOn[0] > out.bounceDirect[0] && out.bounceOn[0] > out.bounceOn[1] * 1.05)) throw Error('bounce must add the lower plane colour');
			if (out.bounceOn.some((v, c) => v > out.bounceDirect[c] * 2.01)) throw Error('bounce exceeded the direct diffuse energy budget');
			front.pix = stripe(60, 60, 60); front.dirty = true;
			back.pix = solid(0, 0, 0); back.dirty = true;
			scene.lights = [scene.lights[0]];
			scene.lighting.indirect = 0;
			out.holeDirect = await check('transparent receiver direct', 8, 64);
			scene.lighting.indirect = 1;
			out.holeBounce = await check('transparent receiver has no bounce leak', 8, 64);
			for (let c = 0; c < 3; c++) if (Math.abs(out.holeBounce[c] - out.holeDirect[c]) > 0.002) throw Error('bounce leaked through an empty receiver texel');
			scene.layers = [back];
			await check('bounce after layer delete', 8, 64);
			scene.layers = [back, front];
			await check('bounce after layer reorder', 8, 64);
			front.visible = false;
			await check('bounce after layer hide', 8, 64);
			front.visible = true;
			scene.lighting.background = true; scene.lighting.deep = true;
			gpu.render(scene);
			const emission = live().slice(2, 4);
			for (const t of emission) for (const [x, y] of [[20, 64], [64, 64], [100, 30]]) {
				const e = await readLinear(t, x, y);
				if (Math.max(...e) !== 0) throw Error('Surface mode must leave the emission accumulators untouched');
			}
			const picture = await gpu.snapshot();
			const centre = picture.getContext('2d').getImageData(64, 64, 1, 1).data;
			gpu.dispose();
			canvas.remove();
			if (gpuErrors.length) throw Error(gpuErrors.join('\n'));
			return { worst, centre: Array.from(centre), out };
		});
		assert.deepEqual(errors, []);
		console.log(JSON.stringify({ worst_rel_err: result.worst, snapshot_centre: result.centre }));
		for (const [k, v] of Object.entries(result.out)) console.log(`fixture=${k} r=${v[0].toFixed(5)} g=${v[1].toFixed(5)} b=${v[2].toFixed(5)}`);
	} finally {
		await browser.close();
	}
})().catch((error) => { console.error(error); process.exitCode = 1; });
