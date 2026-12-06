// owns: dynamic light-source state, placement math and shadow geometry
// edit for: source style, random seeding, occlusion ratios

const MAX_LIGHTS = 9;
const LIGHT_ADD = 3;
const LIGHT_TINTS = ["#ffd9a6", "#a8e4ff", "#ffc2b0", "#d7ffb2", "#ffe98f", "#ffb7d9"];
const CURSOR_LIGHT = { color: "#ffe2b8", radius: 0.3 };

function prepareLighting(data) {
	const out = { on: true, cursor: true, points: [], cx: -1, cy: -1 };
	if (data === undefined || data === null) return out;
	if (typeof data !== "object" || Array.isArray(data)) throw Error("Invalid lighting settings.");
	const flag = (v) => {
		if (v === undefined) return undefined;
		if (v === true || v === false) return v;
		throw Error("Invalid lighting settings.");
	};
	const on = flag(data.on);
	if (on !== undefined) out.on = on;
	const cursor = flag(data.cursor);
	if (cursor !== undefined) out.cursor = cursor;
	if (data.points !== undefined) {
		if (!Array.isArray(data.points) || data.points.length > MAX_LIGHTS) throw Error("Invalid lighting settings.");
		out.points = data.points.map((p) => {
			const bad = () => { throw Error("Invalid lighting settings."); };
			if (!p || typeof p !== "object" || Array.isArray(p)) bad();
			if (!Number.isInteger(p.id) || p.id < 0 || p.id >= MAX_LAYERS) bad();
			for (const k of ["x", "y", "r"]) {
				if (typeof p[k] !== "number" || !Number.isFinite(p[k]) || p[k] < 0 || p[k] > 1) bad();
			}
			if (typeof p.color !== "string" || !/^#[0-9a-f]{6}$/i.test(p.color)) bad();
			return { id: p.id, x: p.x, y: p.y, r: p.r, color: p.color };
		});
	}
	return out;
}

// The viewer sits at 0 and layer i at depth i+1; layerIndex -1 puts the source
// one step behind the whole stack (the cursor lamp).
function lightDepth(layerIndex, count) {
	return layerIndex < 0 ? count + 1 : layerIndex + 1;
}

// Fraction of the lamp-to-pixel distance covered when the ray crosses this
// layer: <1 magnifies the occluder's silhouette away from the lamp.
function occluderRatio(depth, layerIndex) {
	return (depth - (layerIndex + 1)) / depth;
}

// Tile coordinates ride the layer's offset and repeat period.
function pointLightPos(layer, point, result) {
	const period = SPAN * layer.scale;
	result.x = layer.ox + point.x * period;
	result.y = layer.oy + point.y * period;
	result.period = period;
	return result;
}

function solidSpot(layer) {
	const pix = layer.pix;
	for (let t = 0; t < 48; t++) {
		const x = Math.random();
		const y = Math.random();
		const i = ((y * TILE) | 0) * TILE + ((x * TILE) | 0);
		if (pix[i * 4 + 3]) return [x, y];
	}
	return [0.5, 0.5];
}

function addRandomLights(world, count) {
	const lights = world.lighting;
	const visible = world.layers.filter((l) => l.visible);
	let added = 0;
	while (visible.length && added < count && lights.points.length < MAX_LIGHTS) {
		const layer = visible[(Math.random() * visible.length) | 0];
		const spot = solidSpot(layer);
		lights.points.push({
			id: layer.id,
			x: spot[0],
			y: spot[1],
			r: 0.07 + Math.random() * 0.09,
			color: LIGHT_TINTS[(Math.random() * LIGHT_TINTS.length) | 0],
		});
		added++;
	}
	return added;
}

function dropLayerLights(world, id) {
	world.lighting.points = world.lighting.points.filter((p) => p.id !== id);
}

if (typeof module !== "undefined") module.exports = {
	MAX_LIGHTS, LIGHT_ADD, LIGHT_TINTS, CURSOR_LIGHT,
	prepareLighting, lightDepth, occluderRatio, pointLightPos, addRandomLights, dropLayerLights
};
