// owns: light-source placement math, carrier selection and emission transmission
// edit for: source geometry, occlusion formula, carrier rules, dynamic light state
const MAX_LIGHTS = 8;
// Session tool: z lives in stack units (0 = above all, n = under all) and is clamped on use.
const cursorLight = { on: false, x: 0.5, y: 0.5, z: 0, i: 1 };
const lightOff = { stage: 0, snap: null };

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

// Layer k (UI, 1-based) sits at z = k - 0.5, light stops are integers, background at n + 0.5.
function lightStopZ(token, n, rand = Math.random) {
	if (token === "random") return rand() * n;
	if (token === "above") return 0;
	if (token.startsWith("gap:")) {
		const k = Number(token.slice(4));
		return Number.isFinite(k) ? Math.min(k, n) : n;
	}
	return n;
}

function lightRangeOptions(n) {
	const out = [
		{ value: "random", label: "random z" },
		{ value: "under", label: "under all" },
	];
	for (let k = n - 1; k >= 1; k--) out.push({ value: "gap:" + k, label: "between " + k + "-" + (k + 1) });
	out.push({ value: "above", label: "above all" });
	return out;
}

function spawnLight(world, x, y, z, i) {
	if (!world.lights) world.lights = [];
	if (world.lights.length >= MAX_LIGHTS) world.lights.shift();
	const light = { x, y, z, i };
	world.lights.push(light);
	return light;
}

// Deep-first light list for one frame; reuses the caller's preallocated scratch.
function gatherLights(world, out) {
	let n = 0;
	const src = world.lights;
	if (src) for (let i = 0; i < src.length; i++) out[n++] = src[i];
	if (cursorLight.on) out[n++] = cursorLight;
	for (let i = 1; i < n; i++) {
		const light = out[i];
		let j = i - 1;
		while (j >= 0 && out[j].z < light.z) { out[j + 1] = out[j]; j--; }
		out[j + 1] = light;
	}
	return n;
}

function adjustCursorLight(dz, di, maxZ) {
	cursorLight.z = Math.max(0, Math.min(maxZ, cursorLight.z + dz));
	cursorLight.i = Math.max(0.1, Math.min(3, cursorLight.i + di));
}

// Stage 1 removes ambient, stage 2 removes every source, stage 3 restores the snapshot.
function cycleSceneLight(world) {
	if (lightOff.stage === 0) {
		lightOff.snap = {
			dim: world.lighting.dim,
			background: world.lighting.background,
			deep: world.lighting.deep,
			lights: world.lights ? world.lights.slice() : [],
			cursor: cursorLight.on,
		};
		world.lighting.dim = true;
		lightOff.stage = 1;
		return;
	}
	if (lightOff.stage === 1) {
		world.lighting.background = false;
		world.lighting.deep = false;
		world.lights = [];
		cursorLight.on = false;
		lightOff.stage = 2;
		return;
	}
	const snap = lightOff.snap;
	world.lighting.dim = snap.dim;
	world.lighting.background = snap.background;
	world.lighting.deep = snap.deep;
	world.lights = snap.lights;
	cursorLight.on = snap.cursor;
	lightOff.snap = null;
	lightOff.stage = 0;
}

function resetLightOff() {
	lightOff.stage = 0;
	lightOff.snap = null;
}

// Drop-shadow vector for receiver layer i in CSS px; returns 0 when nothing draws.
function lightShadowVec(world, light, i, w, h, out) {
	if (light.z >= i + 0.5) return 0;
	const strength = Math.min(0.9, light.i * 0.6);
	if (strength < 0.02) return 0;
	const f = (world.layers.length + 0.5 - light.z) / (i + 0.5 - light.z);
	let dx = (f - 1) * (w / 2 - light.x * w);
	let dy = (f - 1) * (h / 2 - light.y * h);
	const m = Math.hypot(dx, dy);
	if (m < 0.5) return 0;
	if (m > 80) { dx *= 80 / m; dy *= 80 / m; }
	out.dx = dx;
	out.dy = dy;
	return strength;
}

// Projected-punch scale for caster i; 0 means the caster is in front of the light.
function lightPunchFactor(world, light, i) {
	if (light.z >= i + 0.5) return 0;
	return Math.min(6, (world.layers.length + 0.5 - light.z) / (i + 0.5 - light.z));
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

if (typeof module !== 'undefined') module.exports = {
	MAX_LIGHTS, cursorLight, pickCarrier, transmissionProduct, backgroundSource, carrierSource,
	lightAnchorFor, prepareLighting, lightStopZ, lightRangeOptions, spawnLight, gatherLights,
	adjustCursorLight, cycleSceneLight, resetLightOff, lightShadowVec, lightPunchFactor
};
