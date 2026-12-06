// owns: light-source placement math, carrier selection and emission transmission
// edit for: source geometry, occlusion formula, carrier rules, dynamic point lights
function pickCarrier(world, result) {
	for (let i = world.layers.length - 1; i >= 0; i--) {
		if (!world.layers[i].visible) continue;
		if (!result) result = {};
		result.layer = world.layers[i]; result.index = i;
		return result;
	}
	return null;
}

function transmissionProduct(coverages) {
	let t = 1;
	for (let i = 0; i < coverages.length; i++) {
		const c = coverages[i];
		t *= 1 - (c < 0 ? 0 : c > 1 ? 1 : c);
	}
	return t;
}

function backgroundSource(w, h, result = {}) {
	result.cx = w / 2; result.cy = h / 2; result.radius = 0.55 * Math.min(w, h);
	return result;
}

function carrierSource(layer) {
	const period = SPAN * layer.scale;
	const anchor = layer.lightAnchor;
	return { cx: layer.ox + period * (anchor ? anchor[0] : 0.5), cy: layer.oy + period * (anchor ? anchor[1] : 0.5), radius: period * 0.35 };
}

// Keep an existing solid anchor; otherwise choose the nearest solid texel to the
// tile centre. Deterministic tie order makes procedural and saved scenes agree.
function lightAnchorFor(pix, size, anchor) {
	if (anchor && pix[(Math.min(size - 1, Math.floor(anchor[1] * size)) * size + Math.min(size - 1, Math.floor(anchor[0] * size))) * 4 + 3]) return anchor;
	const center = Math.floor(size / 2);
	if (pix[(center * size + center) * 4 + 3]) return [0.5, 0.5];
	let best = Infinity, bx = center, by = center;
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
		if (!pix[(y * size + x) * 4 + 3]) continue;
		const d = (x - center) ** 2 + (y - center) ** 2;
		if (d >= best) continue;
		best = d; bx = x; by = y;
	}
	return [(bx + 0.5) / size, (by + 0.5) / size];
}

function prepareLighting(data) {
	if (data === undefined || data === null) return defaultLighting();
	if (typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid lighting settings.');
	const lit = (v) => {
		if (v === undefined) return false;
		if (v === true || v === false) return v;
		throw Error('Invalid lighting settings.');
	};
	return { dim: lit(data.dim), background: lit(data.background), deep: lit(data.deep) };
}

// --- Dynamic point lights -------------------------------------------------
// Lights live in world.lights (user-spawned) and the single world.cursorLight
// (follows the pointer). Each light stores a normalised screen position (x,y in
// 0..1), a stack depth z (0 = in front of every layer, 1 = behind all), a hex
// colour, a radius as a fraction of the viewport's short side, and intensity.

const MAX_DYNAMIC_LIGHTS = 16;
// Z bands offered by the panel. 'b1'..'b3' sit between consecutive layer pairs
// counting from the top; 'full' scatters anywhere; 'above'/'under' sit outside.
const LIGHT_BANDS = ['full', 'under', 'b3', 'b2', 'b1', 'above'];
const LIGHT_COLORS = ['#fff0c8', '#ffd6a0', '#bce8ff', '#d8c4ff', '#ffc4d6', '#c8ffd8', '#fff4b0'];

// Normalised stack depth of layer i (0 = top) for n layers. 0 is the viewer side
// (front), 1 is the far side (behind all layers).
function layerDepth(i, n) {
	return (i + 1) / (n + 1);
}

function hexToRgb01(hex) {
	const v = parseInt(hex.slice(1), 16);
	return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

function defaultCursorLight() {
	return { on: false, x: 0.5, y: 0.5, z: 0, color: '#fff0c8', radius: 0.18, intensity: 1.4 };
}

function makeLight(o) {
	return {
		x: clamp01(o.x), y: clamp01(o.y), z: clamp01(o.z),
		color: o.color || '#ffe6b0',
		radius: Math.min(1, Math.max(0.04, o.radius ?? 0.16)),
		intensity: Math.min(4, Math.max(0, o.intensity ?? 1.4)),
	};
}

function randomLightColor() {
	return LIGHT_COLORS[(Math.random() * LIGHT_COLORS.length) | 0];
}

// Depth band for an "add random lights" mode, or null when the band has no layers.
function zBand(mode, n) {
	const front = layerDepth(0, n), back = layerDepth(n - 1, n);
	if (mode === 'above') return Math.random() * front;
	if (mode === 'under') return back + Math.random() * (1 - back);
	if (mode === 'full') return Math.random();
	let a, b;
	if (mode === 'b1') { a = 0; b = 1; }
	else if (mode === 'b2') { a = 1; b = 2; }
	else if (mode === 'b3') { a = 2; b = 3; }
	else return Math.random();
	if (b >= n) return null;
	return layerDepth(a, n) + Math.random() * (layerDepth(b, n) - layerDepth(a, n));
}

function addRandomLights(world, mode, count) {
	const n = world.layers.length;
	const lights = world.lights || (world.lights = []);
	for (let i = 0; i < count; i++) {
		if (lights.length >= MAX_DYNAMIC_LIGHTS) break;
		const z = zBand(mode, n);
		if (z === null) continue;
		lights.push(makeLight({ x: Math.random(), y: Math.random(), z, color: randomLightColor(), radius: 0.1 + Math.random() * 0.18, intensity: 1 + Math.random() * 1.4 }));
	}
	return lights;
}

function spawnLightAt(world, x, y, mode) {
	const n = world.layers.length;
	const lights = world.lights || (world.lights = []);
	if (lights.length >= MAX_DYNAMIC_LIGHTS) return null;
	const z = mode ? zBand(mode, n) : 0;
	if (z === null) return null;
	const lt = makeLight({ x, y, z, color: randomLightColor(), radius: 0.16, intensity: 1.5 });
	lights.push(lt);
	return lt;
}

// First click removes the ambient flags; a second (once ambient is gone) clears
// every spawned source. Returns which action happened so the UI can report it.
function toggleSceneLightOff(world) {
	const L = world.lighting || (world.lighting = defaultLighting());
	if (L.dim || L.background || L.deep) {
		L.dim = L.background = L.deep = false;
		return 'ambient';
	}
	if (world.lights) world.lights.length = 0;
	return 'lights';
}

function setCursorLight(world, on) {
	(world.cursorLight || (world.cursorLight = defaultCursorLight())).on = Boolean(on);
}

// Fill out with every active light (spawned sources plus the cursor light when on).
// Reuses the passed array to avoid per-frame allocation.
function collectLights(world, out) {
	out.length = 0;
	const arr = world.lights;
	if (arr) for (let i = 0; i < arr.length && out.length < MAX_DYNAMIC_LIGHTS; i++) out.push(arr[i]);
	const cur = world.cursorLight;
	if (cur && cur.on) out.push(cur);
	return out;
}

function sceneHexLight(value) {
	if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) throw Error('Invalid light colour.');
	return value.toLowerCase();
}

function numOr(v, fallback) {
	const n = Number(v);
	if (!Number.isFinite(n)) return fallback === undefined ? 0 : fallback;
	return n;
}

function prepareLights(data) {
	if (data === undefined || data === null) return [];
	if (!Array.isArray(data)) throw Error('Invalid light sources.');
	const out = [];
	for (const item of data) {
		if (typeof item !== 'object' || item === null) throw Error('Invalid light source.');
		out.push({
			x: clamp01(numOr(item.x)), y: clamp01(numOr(item.y)), z: clamp01(numOr(item.z)),
			color: sceneHexLight(item.color),
			radius: Math.min(1, Math.max(0.04, numOr(item.radius))),
			intensity: Math.min(4, Math.max(0, numOr(item.intensity))),
		});
	}
	if (out.length > MAX_DYNAMIC_LIGHTS) throw Error('Too many light sources.');
	return out;
}

function prepareCursorLight(data) {
	if (!data) return defaultCursorLight();
	if (typeof data !== 'object') throw Error('Invalid cursor light.');
	const base = defaultCursorLight();
	return {
		on: Boolean(data.on),
		x: clamp01(numOr(data.x, base.x)), y: clamp01(numOr(data.y, base.y)), z: clamp01(numOr(data.z, base.z)),
		color: data.color ? sceneHexLight(data.color) : base.color,
		radius: Math.min(1, Math.max(0.04, numOr(data.radius, base.radius))),
		intensity: Math.min(4, Math.max(0, numOr(data.intensity, base.intensity))),
	};
}

if (typeof module !== 'undefined') module.exports = {
	pickCarrier, transmissionProduct, backgroundSource, carrierSource, lightAnchorFor, prepareLighting,
	MAX_DYNAMIC_LIGHTS, LIGHT_BANDS, layerDepth, hexToRgb01, defaultCursorLight, makeLight,
	randomLightColor, zBand, addRandomLights, spawnLightAt, toggleSceneLightOff, setCursorLight,
	collectLights, prepareLights, prepareCursorLight
};
