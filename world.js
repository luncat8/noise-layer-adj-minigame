// owns: playground layer model, palettes, per-frame sim, solve sweep
// edit for: layer behaviour, palettes, tuning, secret headings

const MAX_LAYERS = 6;
const DEFAULT_RIM_WIDTH = 4;
const MAX_THICKNESS = 0.8;
const DEFAULT_SOLID_THICKNESS = 0.06;
const MAX_EDGE_WIDTH = 24;
const DEFAULT_EDGE_WIDTH = 8;
const DEFAULT_LIGHT_SOFTNESS = 0.02;
const MAX_LIGHT_SOFTNESS = 0.04;
const LEGACY_MAX_LIGHT_SOFTNESS = 0.45;
const EDGE_PROFILES = ["flat", "chamfer", "rounded"];

// Existing scenes keep their appearance until a light is explicitly enabled.
function defaultLighting() {
	return { dim: false, background: false, deep: false, mode: "emission", ambient: 0, depthScale: 1, softness: DEFAULT_LIGHT_SOFTNESS, quality: "medium", indirect: 0, rimWidth: DEFAULT_RIM_WIDTH };
}

// Dielectric defaults: no metal, no emission, thin one-sided sheet (thickness 0), no rim.
function defaultMaterial() {
	return { roughness: 0.5, metallic: 0, emissive: "#000000", emissiveStrength: 0, transmission: 0, rim: 0, thickness: 0, edge: "flat", edgeWidth: DEFAULT_EDGE_WIDTH };
}
const MAX_SPEED = 64;
// Arrow colour per layer id.
const HUES = ["#ff9b6a", "#ffd66b", "#5fe0c3", "#72b0ff", "#c79bff", "#ff86c2"];
// Layer blend name -> canvas composite op. Screen/add glow over dark grounds.
const BLENDS = { normal: "source-over", screen: "screen", add: "lighter" };

const PALETTES = [
	{
		name: "Abyss",
		bg: "#03111c",
		ink: "#ff8552",
		cols: [["#bdeff2", "#6fd3d8"], ["#2aa5b8", "#1c7c99"], ["#15607f", "#0f4466"], ["#0c3350", "#082338"]],
	},
	{
		name: "Ember",
		bg: "#140705",
		ink: "#2ec4b6",
		cols: [["#ffd08a", "#ff9d4d"], ["#f2643a", "#c9402a"], ["#8f2a20", "#5e1a17"], ["#3d1512", "#2a0e0c"]],
	},
	{
		name: "Moss",
		bg: "#07130c",
		ink: "#ff6f91",
		cols: [["#d9f0a3", "#a8d672"], ["#5fae57", "#3d8b4a"], ["#266b45", "#1a4d38"], ["#123a2c", "#0c261e"]],
	},
	{
		name: "Paper",
		bg: "#f3ecdf",
		ink: "#22335c",
		light: true,
		cols: [["#ffffff", "#f1e6d3"], ["#e9c9a0", "#dba878"], ["#c9805a", "#b5654a"], ["#7d8f8a", "#5f7772"]],
	},
	{
		name: "Dusk",
		bg: "#120a24",
		ink: "#2bd4c2",
		cols: [["#ffc7a8", "#ff8fa3"], ["#d65f9c", "#a843a0"], ["#6d3aa0", "#4a2c85"], ["#2c1f5c", "#1d1442"]],
	},
	{
		name: "Glacier",
		bg: "#e6eef2",
		ink: "#ff6b3d",
		light: true,
		cols: [["#ffffff", "#e3f1f7"], ["#b4d8e8", "#8cc0d8"], ["#5f9fc0", "#3f7fa6"], ["#2f5f85", "#234a6b"]],
	},
	{
		name: "Dune",
		bg: "#1c1410",
		ink: "#22b8a7",
		cols: [["#f2ddb6", "#e0bf8a"], ["#c99a62", "#b07f4c"], ["#7f5a3a", "#62442d"], ["#3d2b1f", "#2b1e16"]],
	},
	{
		name: "Ash",
		bg: "#0b0b0d",
		ink: "#ff5a36",
		cols: [["#f2f2f2", "#bdbdbd"], ["#9a9a9a", "#747474"], ["#5a5a5e", "#434347"], ["#2e2e32", "#1f1f23"]],
	},
	{
		name: "Prism",
		bg: "#06060a",
		ink: "#ffffff",
		mode: "rgb",
		cols: [["#ffffff", "#cccccc"], ["#bbbbbb", "#888888"], ["#777777", "#555555"], ["#444444", "#222222"]],
	},
	// Glow palettes: each depth runs from a deep shade of one tint up to its bright crest.
	{
		name: "Tide",
		bg: "#0b2529",
		ink: "#d2fff3",
		cols: [["#25202d", "#b298d9"], ["#352d23", "#ffd9a6"], ["#122023", "#5598a8"], ["#1e342f", "#91fae3"]],
	},
	{
		name: "Kiln",
		bg: "#2b1716",
		ink: "#ffe6c7",
		cols: [["#1a2324", "#7aa9ae"], ["#393225", "#fff0af"], ["#291916", "#c5776a"], ["#39291d", "#ffc28a"]],
	},
	{
		name: "Iris",
		bg: "#19152e",
		ink: "#e5ddff",
		cols: [["#352731", "#fcb9e9"], ["#203234", "#9aeff8"], ["#1a1929", "#7d76c6"], ["#2b273b", "#ccbaff"]],
	},
	{
		name: "Lichen",
		bg: "#182419",
		ink: "#eff5cf",
		cols: [["#202826", "#9abeb8"], ["#342e1f", "#fade95"], ["#19221a", "#76a17d"], ["#2a2f1f", "#cadf94"]],
	},
];

// Regenerate a layer's tile bytes from its generator settings. The core never
// touches canvases: the renderer uploads pix when it sees dirty.
function regen(l) {
	const generated = generateWithSDF(l.gen);
	l.pix = generated.pix;
	l.contourSdf = generated.sdf;
	l.sdf = null;
	l.normalField = null;
	l.mesh3d = null;
	l.lightAnchor = null;
	l.painted = false;
	l.dirty = true;
}

// Generator settings that look good at depth k of n (0 = top).
function recipe(r, pal, k, n) {
	const f = n > 1 ? k / (n - 1) : 0;
	const pick = (a) => a[(r() * a.length) | 0];
	const col = pal.cols[Math.min(pal.cols.length - 1, Math.round(f * (pal.cols.length - 1)))];
	// Open, lacy shapes on top; calmer, fuller ones underneath.
	const holes =
		f < 0.2
			? pick(["cells", "veins", "bands", "blobs"])
			: f < 0.8
				? pick(["blobs", "blobs", "dots", "cells", "bands"])
				: pick(["blobs", "dots", "blobs"]);
	const base = { cells: 0.66, veins: 0.76, bands: 0.52, blobs: 0.58, dots: 0.5, none: 0 }[holes];
	return {
		seed: (r() * 1e9) | 0,
		mode: pal.mode ?? "duo",
		slope: pal.mode === "rgb" ? 2 + r() * 0.8 : 1.2 + r() * 1.4,
		smooth: r() * 0.25,
		dist: pal.mode === "rgb" ? "uniform" : pick(["uniform", "uniform", "ridged", "gauss", "terrace"]),
		contrast: 0.9 + r() * 0.3,
		a: col[0],
		b: col[1],
		holes,
		amount: base - f * 0.14 + (r() - 0.5) * 0.08,
		hslope: holes === "blobs" ? r() * 1.6 : 0.6 + r() * 1.2,
		hsize: 0.5 + r() * 0.3,
		edge: 0,
		rim: pal.light ? 0.2 : 0.4,
	};
}

function makeLayer(id, gen, angle, speed, scale, secret) {
	const l = {
		id, gen, angle, speed, scale, secret,
		pix: null, painted: false,
		opacity: 1, blend: "normal", visible: true, ox: 0, oy: 0, ex: 1, ey: 1, coh: 0, phase: 0, dirty: true,
		material: defaultMaterial(),
	};
	regen(l);
	return l;
}

// A fresh, good-looking scene with a new palette and new secret headings.
function newScene(prev) {
	const r = rng((Math.random() * 2 ** 31) | 0);
	let pi = (r() * PALETTES.length) | 0;
	if (prev && pi === prev.pal) pi = (pi + 1) % PALETTES.length;
	const pal = PALETTES[pi];
	const n = 4;
	const heading = r() * 6.2832;
	const layers = [];
	for (let k = 0; k < n; k++) {
		const f = k / (n - 1);
		const angle = heading + (r() - 0.5) * 2.4;
		layers.push(
			makeLayer(
				k,
				recipe(r, pal, k, n),
				angle,
				(38 - 28 * f) * (0.8 + r() * 0.45),
				(1.7 - 0.9 * f) * (0.9 + r() * 0.25),
				angle + 0.9 + r() * 4.4, // always starts well away from the answer
			),
		);
	}
	return {
		layers,
		pal: pi,
		name: pal.name,
		bg: pal.bg,
		ink: pal.ink,
		fade: 0.3,
		shadow: pal.light ? 0.22 : 0.4,
		tol: prev ? prev.tol : 8,
		rate: prev ? prev.rate || 1 : 1,
		solve: null,
		lock: 0,
		lighting: defaultLighting(),
		lights: [],
	};
}

function addLayer(w) {
	if (w.layers.length >= MAX_LAYERS) return;
	const r = rng((Math.random() * 2 ** 31) | 0);
	let id = 0;
	while (w.layers.some((l) => l.id === id)) id++;
	const k = w.layers.length;
	const angle = r() * 6.2832;
	w.layers.push(makeLayer(id, recipe(r, PALETTES[w.pal], k, k + 1), angle, 8 + r() * 14, 0.6 + r() * 0.3, angle + 0.9 + r() * 4.4));
}

// Sweep every arrow round to its secret heading, one layer after another.
function solve(w) {
	w.solve = { t: 0, from: w.layers.map((l) => l.angle) };
}

function step(w, dt) {
	if (w.solve) {
		const s = w.solve;
		s.t += dt;
		let done = true;
		for (let i = 0; i < w.layers.length; i++) {
			const l = w.layers[i];
			const u = clamp01((s.t - i * 0.3) / 1.6);
			if (u < 1) done = false;
			const e = u * u * (3 - 2 * u);
			const from = s.from[i] ?? l.angle;
			l.angle = from + Math.atan2(Math.sin(l.secret - from), Math.cos(l.secret - from)) * e;
			l.speed = Math.max(l.speed, 14 * e);
		}
		if (done) w.solve = null;
	}

	const tol = (w.tol * Math.PI) / 180;
	const k = 1 - Math.exp(-dt / 0.25);
	let sum = 0;
	let count = 0;
	for (let i = 0; i < w.layers.length; i++) {
		const l = w.layers[i];
		const period = SPAN * l.scale;
		const v = l.speed * w.rate * dt;
		l.ox = (((l.ox + Math.cos(l.angle) * v) % period) + period) % period;
		l.oy = (((l.oy + Math.sin(l.angle) * v) % period) + period) % period;

		// Phase-locked loop, loosely: the error settles on a value proportional to
		// the heading mismatch and only drains away once the layer is on course.
		l.ex += (Math.cos(l.angle) - Math.cos(l.secret) - l.ex) * k;
		l.ey += (Math.sin(l.angle) - Math.sin(l.secret) - l.ey) * k;
		const e = Math.hypot(l.ex, l.ey); // ~ mismatch in radians when small
		l.coh = Math.exp(-(e / tol) * (e / tol)) * clamp01((l.speed - 2) / 8);
		l.phase = (l.phase + e * 40 * dt) % 6.2831853;
		if (l.visible) {
			sum += l.coh;
			count++;
		}
	}
	w.lock = count ? sum / count : 0;
}

if (typeof module !== "undefined")
	module.exports = { MAX_LAYERS, MAX_SPEED, DEFAULT_RIM_WIDTH, MAX_THICKNESS, DEFAULT_SOLID_THICKNESS, MAX_EDGE_WIDTH, DEFAULT_EDGE_WIDTH, DEFAULT_LIGHT_SOFTNESS, MAX_LIGHT_SOFTNESS, LEGACY_MAX_LIGHT_SOFTNESS, EDGE_PROFILES, HUES, BLENDS, PALETTES, defaultLighting, defaultMaterial, recipe, regen, makeLayer, newScene, addLayer, solve, step };
