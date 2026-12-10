// owns: versioned v7 scene schema (accepts v3-v6), lossless tile paint codec, validation and atomic preparation
// edit for: serialized scene fields, bounds checks, tile encoding
const SCENE_FORMAT = 'noise-field/scene';
const SCENE_VERSION = 7;
const GEN_MODES = ['grey', 'rgb', 'duo'];
const GEN_DISTS = ['gauss', 'uniform', 'bimodal', 'ridged', 'terrace'];
const GEN_HOLES = ['none', 'blobs', 'veins', 'bands', 'cells', 'dots', 'squares', 'tone'];

function sceneObject(value) {
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid scene object.');
	return value;
}

function sceneNumber(value, min, max) {
	if (!Number.isFinite(value) || value < min || value > max) throw Error('Invalid scene number.');
	return value;
}

function sceneInt(value, min, max) {
	if (!Number.isInteger(value) || value < min || value > max) throw Error('Invalid scene integer.');
	return value;
}

function sceneChoice(value, choices) {
	if (!choices.includes(value)) throw Error('Unsupported scene setting.');
	return value;
}

function sceneBoolean(value) { return sceneChoice(value, [true, false]); }

function sceneHex(value) {
	if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) throw Error('Invalid scene colour.');
	return value.toLowerCase();
}

function encodeSceneBytes(bytes) {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
	return btoa(binary);
}

function decodeBase64(text, maxBytes) {
	if (typeof text !== 'string' || !text.length || text.length % 4 !== 0 || text.length > 4 * Math.ceil(maxBytes / 3)) {
		throw Error('Invalid scene pixel data.');
	}
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) {
		throw Error('Invalid scene pixel data.');
	}
	const binary = atob(text);
	if (binary.length > maxBytes) throw Error('Invalid scene pixel count.');
	const bytes = new Uint8ClampedArray(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

function decodeSceneBytes(text, length) {
	if (typeof text !== 'string' || text.length !== 4 * Math.ceil(length / 3)) throw Error('Invalid scene pixel data.');
	const bytes = decodeBase64(text, length);
	if (bytes.length !== length) throw Error('Invalid scene pixel count.');
	return bytes;
}

// Lossless run/index/diff RGBA stream so 4-6 painted 1024x1024 layers fit inside the 16 MiB PNG limit.
function qoiPack(src, mode) {
	const out = new Uint8Array(1 + (src.length >> 2) * 5);
	out[0] = mode;
	let p = 1, pr = 0, pg = 0, pb = 0, pa = 0, run = 0;
	const seen = new Uint32Array(64);
	const used = new Uint8Array(64);
	const last = src.length - 4;
	for (let i = 0; i < src.length; i += 4) {
		const r = src[i], g = src[i + 1], b = src[i + 2], a = src[i + 3];
		if (r === pr && g === pg && b === pb && a === pa) {
			run++;
			if (run === 62 || i === last) { out[p++] = 0xc0 | (run - 1); run = 0; }
			continue;
		}
		if (run > 0) { out[p++] = 0xc0 | (run - 1); run = 0; }
		const h = (r * 3 + g * 5 + b * 7 + a * 11) & 63;
		const px = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
		if (used[h] && seen[h] === px) {
			out[p++] = h;
			pr = r; pg = g; pb = b; pa = a;
			continue;
		}
		used[h] = 1;
		seen[h] = px;
		if (a === pa) {
			const dr = ((r - pr) << 24) >> 24;
			const dg = ((g - pg) << 24) >> 24;
			const db = ((b - pb) << 24) >> 24;
			const drg = ((dr - dg) << 24) >> 24;
			const dbg = ((db - dg) << 24) >> 24;
			if (dr >= -2 && dr <= 1 && dg >= -2 && dg <= 1 && db >= -2 && db <= 1) {
				out[p++] = 0x40 | ((dr + 2) << 4) | ((dg + 2) << 2) | (db + 2);
			} else if (dg >= -32 && dg <= 31 && drg >= -8 && drg <= 7 && dbg >= -8 && dbg <= 7) {
				out[p++] = 0x80 | (dg + 32);
				out[p++] = ((drg + 8) << 4) | (dbg + 8);
			} else {
				out[p++] = 0xfe; out[p++] = r; out[p++] = g; out[p++] = b;
			}
		} else {
			out[p++] = 0xff; out[p++] = r; out[p++] = g; out[p++] = b; out[p++] = a;
		}
		pr = r; pg = g; pb = b; pa = a;
	}
	return out.subarray(0, p);
}

function qoiUnpack(bytes, pixelCount) {
	const out = new Uint8ClampedArray(pixelCount * 4);
	const seen = new Uint32Array(64);
	const used = new Uint8Array(64);
	let p = 1, o = 0, pr = 0, pg = 0, pb = 0, pa = 0;
	while (o < out.length && p < bytes.length) {
		const b0 = bytes[p++];
		if (b0 !== 0xfe && b0 !== 0xff && (b0 & 0xc0) === 0xc0) {
			const count = ((b0 & 0x3f) + 1) * 4;
			if (o + count > out.length) throw Error('Invalid scene pixel data.');
			for (let k = 0; k < count; k += 4) {
				out[o + k] = pr; out[o + k + 1] = pg; out[o + k + 2] = pb; out[o + k + 3] = pa;
			}
			o += count;
			continue;
		}
		if (b0 === 0xfe) {
			if (p + 3 > bytes.length) throw Error('Invalid scene pixel data.');
			pr = bytes[p++]; pg = bytes[p++]; pb = bytes[p++];
		} else if (b0 === 0xff) {
			if (p + 4 > bytes.length) throw Error('Invalid scene pixel data.');
			pr = bytes[p++]; pg = bytes[p++]; pb = bytes[p++]; pa = bytes[p++];
		} else if ((b0 & 0xc0) === 0x00) {
			if (!used[b0]) throw Error('Invalid scene pixel data.');
			const px = seen[b0];
			pr = (px >>> 24) & 255; pg = (px >>> 16) & 255; pb = (px >>> 8) & 255; pa = px & 255;
			out[o] = pr; out[o + 1] = pg; out[o + 2] = pb; out[o + 3] = pa;
			o += 4;
			continue;
		} else if ((b0 & 0xc0) === 0x40) {
			pr = (pr + ((b0 >> 4) & 3) - 2) & 255;
			pg = (pg + ((b0 >> 2) & 3) - 2) & 255;
			pb = (pb + (b0 & 3) - 2) & 255;
		} else {
			if (p >= bytes.length) throw Error('Invalid scene pixel data.');
			const b1 = bytes[p++];
			const dg = (b0 & 0x3f) - 32;
			pr = (pr + dg + ((b1 >> 4) - 8)) & 255;
			pg = (pg + dg) & 255;
			pb = (pb + dg + ((b1 & 0x0f) - 8)) & 255;
		}
		const h = (pr * 3 + pg * 5 + pb * 7 + pa * 11) & 63;
		used[h] = 1;
		seen[h] = ((pr << 24) | (pg << 16) | (pb << 8) | pa) >>> 0;
		out[o] = pr; out[o + 1] = pg; out[o + 2] = pb; out[o + 3] = pa;
		o += 4;
	}
	if (o !== out.length || p !== bytes.length) throw Error('Invalid scene pixel data.');
	return out;
}

function encodeLayerPaint(layer, directOnly = false) {
	if (!layer.painted) return null;
	const direct = qoiPack(layer.pix, 0);
	if (directOnly) return encodeSceneBytes(direct);
	const base = generate(layer.gen);
	const diff = new Uint8Array(layer.pix.length);
	for (let i = 0; i < diff.length; i++) diff[i] = (layer.pix[i] - base[i]) & 255;
	const delta = qoiPack(diff, 1);
	return encodeSceneBytes(delta.length < direct.length ? delta : direct);
}

function decodeLayerPaint(paint, gen) {
	if (paint === null) {
		const generated = generateWithSDF(gen);
		return { pix: generated.pix, contourSdf: generated.sdf, painted: false };
	}
	const bytes = decodeBase64(paint, 1 + TILE * TILE * 5);
	if (bytes.length < 2 || (bytes[0] !== 0 && bytes[0] !== 1)) throw Error('Invalid scene pixel data.');
	const pix = qoiUnpack(bytes, TILE * TILE);
	if (bytes[0] === 1) {
		const base = generate(gen);
		for (let i = 0; i < pix.length; i++) pix[i] = (pix[i] + base[i]) & 255;
	}
	return { pix, painted: true };
}

function captureGen(g) {
	return {
		seed: g.seed | 0, mode: g.mode, slope: g.slope, smooth: g.smooth,
		dist: g.dist, contrast: g.contrast, a: g.a, b: g.b, tint: g.tint,
		holes: g.holes, amount: g.amount, hslope: g.hslope, hsize: g.hsize,
		edge: g.edge, rim: g.rim
	};
}

function prepareGen(data) {
	sceneObject(data);
	return {
		seed: sceneInt(data.seed, -0x80000000, 0x7fffffff),
		mode: sceneChoice(data.mode, GEN_MODES),
		slope: sceneNumber(data.slope, -2, 4),
		smooth: sceneNumber(data.smooth, 0, 1),
		dist: sceneChoice(data.dist, GEN_DISTS),
		contrast: sceneNumber(data.contrast, 0, 2.5),
		a: sceneHex(data.a),
		b: sceneHex(data.b),
		tint: data.tint ? sceneHex(data.tint) : undefined,
		holes: sceneChoice(data.holes, GEN_HOLES),
		amount: sceneNumber(data.amount, 0, 1),
		hslope: sceneNumber(data.hslope, 0, 4),
		hsize: sceneNumber(data.hsize, 0, 1),
		edge: sceneNumber(data.edge, 0, 24),
		rim: sceneNumber(data.rim, -1, 1)
	};
}

function captureSceneLayer(l, paint = encodeLayerPaint(l)) {
	const m = l.material || defaultMaterial();
	return {
		id: l.id, gen: captureGen(l.gen),
		lightAnchor: lightAnchorFor(l.pix, TILE, l.lightAnchor),
		angle: l.angle, speed: l.speed, scale: l.scale, secret: l.secret,
		opacity: l.opacity, blend: l.blend, visible: l.visible, ox: l.ox, oy: l.oy,
		material: {
			roughness: m.roughness,
			metallic: m.metallic,
			emissive: m.emissive,
			emissiveStrength: m.emissiveStrength,
			transmission: m.transmission,
			rim: m.rim ?? 0,
			thickness: m.thickness ?? 0,
			edge: m.edge ?? 'flat',
			edgeWidth: m.edgeWidth ?? DEFAULT_EDGE_WIDTH
		},
		paint
	};
}

function prepareSceneLayer(data, seenIds, textures) {
	sceneObject(data);
	const id = sceneInt(data.id, 0, MAX_LAYERS - 1);
	if (seenIds.has(id)) throw Error('Duplicate layer id.');
	seenIds.add(id);
	const gen = prepareGen(data.gen);
	const scale = sceneNumber(data.scale, 0.3, 3);
	const period = SPAN * scale;
	const paint = data.paint === null ? null : textures[sceneInt(data.paint, 0, textures.length - 1)];
	const decoded = decodeLayerPaint(paint, gen);
	let anchor;
	if (data.lightAnchor !== undefined) {
		if (!Array.isArray(data.lightAnchor) || data.lightAnchor.length !== 2) throw Error('Invalid light anchor.');
		anchor = data.lightAnchor.map(v => sceneNumber(v, 0, 1));
	}
	const base = defaultMaterial();
	let material = base;
	if (data.material !== undefined) {
		sceneObject(data.material);
		material = {
			roughness: data.material.roughness === undefined ? base.roughness : sceneNumber(data.material.roughness, 0.08, 1),
			metallic: data.material.metallic === undefined ? base.metallic : sceneNumber(data.material.metallic, 0, 1),
			emissive: data.material.emissive === undefined ? base.emissive : sceneHex(data.material.emissive),
			emissiveStrength: data.material.emissiveStrength === undefined ? base.emissiveStrength : sceneNumber(data.material.emissiveStrength, 0, 4),
			transmission: data.material.transmission === undefined ? base.transmission : sceneNumber(data.material.transmission, 0, 1),
			rim: data.material.rim === undefined ? base.rim : sceneNumber(data.material.rim, 0, 1),
			thickness: data.material.thickness === undefined ? base.thickness : sceneNumber(data.material.thickness, 0, MAX_THICKNESS),
			edge: data.material.edge === undefined ? base.edge : sceneChoice(data.material.edge, EDGE_PROFILES),
			edgeWidth: data.material.edgeWidth === undefined ? base.edgeWidth : sceneNumber(data.material.edgeWidth, 0, MAX_EDGE_WIDTH)
		};
	}
	return {
		id, gen,
		angle: sceneNumber(data.angle, -1e6, 1e6),
		speed: sceneNumber(data.speed, 0, MAX_SPEED),
		scale,
		secret: sceneNumber(data.secret, -1e6, 1e6),
		opacity: sceneNumber(data.opacity, 0, 1),
		// Scenes saved before blend modes existed are all plain source-over.
		blend: data.blend === undefined ? 'normal' : sceneChoice(data.blend, Object.keys(BLENDS)),
		visible: sceneBoolean(data.visible),
		ox: (((sceneNumber(data.ox, -period * 4, period * 4) % period) + period) % period),
		oy: (((sceneNumber(data.oy, -period * 4, period * 4) % period) + period) % period),
		ex: 1, ey: 1, coh: 0, phase: 0,
		material,
		pix: decoded.pix, contourSdf: decoded.contourSdf || null, sdf: null, normalField: null, mesh3d: null, painted: decoded.painted, dirty: true,
		lightAnchor: lightAnchorFor(decoded.pix, TILE, anchor)
	};
}

function scenePixelsEqual(a, b) {
	if (a === b) return true;
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

function captureWorldScene(w) {
	const groups = [];
	const indices = w.layers.map(layer => {
		if (!layer.painted) return null;
		let index = groups.findIndex(group => scenePixelsEqual(group.layer.pix, layer.pix));
		if (index < 0) {
			index = groups.length;
			groups.push({ layer, count: 0 });
		}
		groups[index].count++;
		return index;
	});
	// Shared images use direct pixels: a delta against one layer's generator is not portable to another.
	const textures = groups.map(group => encodeLayerPaint(group.layer, group.count > 1));
	return {
		pal: w.pal, name: w.name, bg: w.bg, ink: w.ink || '#ffffff',
		fade: w.fade, shadow: w.shadow, tol: w.tol, rate: w.rate,
		lighting: { ...w.lighting },
		lights: captureLights(w),
		layers: w.layers.map((layer, i) => captureSceneLayer(layer, indices[i])), textures
	};
}

function prepareWorldScene(data) {
	sceneObject(data);
	if (!Array.isArray(data.layers) || data.layers.length < 1 || data.layers.length > MAX_LAYERS) {
		throw Error('Scene must contain 1 to ' + MAX_LAYERS + ' layers.');
	}
	if (typeof data.name !== 'string' || !data.name.length || data.name.length > 48) throw Error('Invalid scene name.');
	if (!Array.isArray(data.textures) || data.textures.length > MAX_LAYERS ||
		data.textures.some(texture => typeof texture !== 'string')) throw Error('Invalid scene texture table.');
	const seenIds = new Set();
	return {
		pal: sceneInt(data.pal, 0, PALETTES.length - 1),
		name: data.name,
		bg: sceneHex(data.bg),
		ink: data.ink === undefined ? '#ffffff' : sceneHex(data.ink),
		fade: sceneNumber(data.fade, 0, 1),
		shadow: sceneNumber(data.shadow, 0, 0.9),
		tol: sceneNumber(data.tol, 2, 25),
		rate: sceneNumber(data.rate, 0, 3),
		lighting: prepareLighting(data.lighting),
		lights: prepareLights(data.lights),
		solve: null, lock: 0,
		layers: data.layers.map(l => prepareSceneLayer(l, seenIds, data.textures))
	};
}

function captureMatchScene(source = matchScene) {
	return {
		generated: source.generated, size: source.size, hidden: source.hidden,
		word: source.word, seed: source.seed,
		angle: source.angle, speed: source.speed,
		target: [source.target[0], source.target[1]],
		upperVel: [source.upperVel[0], source.upperVel[1]],
		lx: source.lx, ly: source.ly, ux: source.ux, uy: source.uy,
		lower: source.generated ? encodeSceneBytes(source.lower) : null,
		upper: source.generated ? encodeSceneBytes(source.upper) : null,
		mask: source.generated ? encodeSceneBytes(source.mask) : null
	};
}

function prepareMatchScene(data) {
	sceneObject(data);
	const generated = sceneBoolean(data.generated);
	const size = sceneChoice(data.size, [128, 256, 512]);
	const hidden = sceneChoice(data.hidden, ['direction', 'speed']);
	const angle = sceneNumber(data.angle, -Math.PI * 2, Math.PI * 2);
	const speed = sceneNumber(data.speed, MATCH_SPEED.min, MATCH_SPEED.max);
	const seed = sceneInt(data.seed, 0, 0xffffffff);
	if (typeof data.word !== 'string' || data.word.length > 32) throw Error('Invalid match puzzle.');
	const state = {
		generated, size, hidden, angle, speed, seed, word: data.word,
		lx: sceneNumber(data.lx, 0, size), ly: sceneNumber(data.ly, 0, size),
		ux: sceneNumber(data.ux, 0, size), uy: sceneNumber(data.uy, 0, size),
		target: null, upperVel: null, lower: null, upper: null, mask: null
	};
	for (const key of ['target', 'upperVel']) {
		if (!Array.isArray(data[key]) || data[key].length !== 2) throw Error('Invalid match vector.');
		state[key] = [sceneNumber(data[key][0], -70, 70), sceneNumber(data[key][1], -70, 70)];
	}
	if (!generated) {
		if (data.lower !== null || data.upper !== null || data.mask !== null) throw Error('Invalid ungenerated match tiles.');
		return state;
	}
	state.lower = decodeSceneBytes(data.lower, size * size);
	state.upper = decodeSceneBytes(data.upper, size * size);
	const rawMask = decodeSceneBytes(data.mask, size * size);
	state.mask = new Uint8Array(rawMask.length);
	for (let i = 0; i < rawMask.length; i++) {
		if (rawMask[i] > 1) throw Error('Invalid match mask.');
		state.mask[i] = rawMask[i];
	}
	const targetSpeed = Math.hypot(state.target[0], state.target[1]);
	if (targetSpeed < MATCH_SPEED.targetMin - 1e-9 || targetSpeed > MATCH_SPEED.targetMax + 1e-9 ||
		Math.abs(state.upperVel[0] - speed * Math.cos(angle)) > 1e-9 ||
		Math.abs(state.upperVel[1] - speed * Math.sin(angle)) > 1e-9 ||
		(hidden === 'direction' && (Math.abs(targetSpeed - MATCH_SPEED.fixed) > 1e-9 || Math.abs(speed - MATCH_SPEED.fixed) > 1e-9))) {
		throw Error('Inconsistent match velocity.');
	}
	return state;
}

function prepareControlData(data) {
	sceneObject(data);
	return {
		dial: data.dial === undefined ? 'follow' : sceneChoice(data.dial, ['follow', 'polar']),
		assist: sceneChoice(data.assist, ['radar', 'distance']),
		fine: sceneBoolean(data.fine),
		autoPrecision: sceneBoolean(data.autoPrecision),
		adaptiveTime: data.adaptiveTime === undefined ? true : sceneBoolean(data.adaptiveTime)
	};
}

function captureScene(source) {
	const s = source || {
		mode: app.mode, paused: app.paused, world: app.world,
		match: matchScene, controls: captureMatchControls(), camera: app.camera
	};
	const out = {
		format: SCENE_FORMAT, version: SCENE_VERSION,
		mode: s.mode, paused: Boolean(s.paused),
		world: captureWorldScene(s.world),
		match: captureMatchScene(s.match),
		controls: { ...s.controls }
	};
	if (s.camera && typeof captureCamera3d === 'function') out.camera = captureCamera3d(s.camera);
	return out;
}

// Validates and allocates everything in pure JS without mutating live state.
function prepareScene(data) {
	sceneObject(data);
	if (data.format !== SCENE_FORMAT || (data.version !== 3 && data.version !== 4 && data.version !== 5 && data.version !== 6 && data.version !== SCENE_VERSION)) {
		throw Error('Unsupported Noise Field scene version.');
	}
	const mode = sceneChoice(data.mode, ['playground', 'match', 'scene3d']);
	const paused = sceneBoolean(data.paused);
	const world = prepareWorldScene(data.world);
	const match = prepareMatchScene(data.match);
	const controls = prepareControlData(data.controls);
	if (mode === 'match' && !match.generated) throw Error('Missing match puzzle.');
	let camera = null;
	if (data.camera !== undefined) {
		if (typeof validateCamera3d !== 'function') throw Error('Invalid camera.');
		camera = validateCamera3d(data.camera);
	} else if (mode === 'scene3d') {
		camera = typeof defaultCamera === 'function'
			? defaultCamera(world)
			: { yaw: 0.42, pitch: 0.48, distance: 1.85, target: [0, 0, world.layers.length * 0.5 * (world.lighting.depthScale ?? 0.2)], fov: 45, meshQuality: 'medium', fog: 0.35 };
	}
	return { mode, paused, world, match, controls, camera };
}

function prepareImageTextures(world, pixels) {
	if (!(pixels instanceof Uint8ClampedArray) || pixels.length !== TILE * TILE * 4) {
		throw Error('Invalid image texture pixels.');
	}
	return {
		...world, solve: null, lock: 0,
		layers: world.layers.map(layer => ({
			...layer, pix: new Uint8ClampedArray(pixels), contourSdf: null, sdf: null, normalField: null, mesh3d: null, painted: true, dirty: true
		}))
	};
}

function restoreScene(data) {
	const prepared = prepareScene(data);
	app.applyPreparedScene(prepared);
	return prepared;
}

if (typeof module !== 'undefined') module.exports = {
	SCENE_FORMAT, SCENE_VERSION, encodeSceneBytes, decodeSceneBytes,
	qoiPack, qoiUnpack, encodeLayerPaint, decodeLayerPaint,
	captureSceneLayer, captureWorldScene, prepareWorldScene,
	captureMatchScene, prepareMatchScene, prepareControlData,
	captureScene, prepareScene, prepareImageTextures, restoreScene
};
