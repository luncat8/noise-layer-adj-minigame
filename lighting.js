// owns: light-source placement math, carrier selection and emission transmission
// edit for: source geometry, occlusion formula, carrier rules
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

if (typeof module !== 'undefined') module.exports = {
	pickCarrier, transmissionProduct, backgroundSource, carrierSource, lightAnchorFor, prepareLighting
};
