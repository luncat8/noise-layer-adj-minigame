// owns: editor panel — layer list, seamless tile brush on layer pix, generator + scene controls
// edit for: panel sections, brush behaviour, generator params

const NOISE_SLOPES = { white: 0, pink: 1, brown: 2, blue: -1, violet: -2 };
const BLEND_GLYPHS = { normal: "▪", screen: "◐", add: "+" };

const panel = {
	host: null,
	act: null,
	world: null,
	sel: 0,
	brush: { tool: "paint", color: "#ffffff", alpha: 0.6, size: 56, soft: 0.5 },
	rowsBox: null,
	addBtn: null,
	rowRefs: [],
	paintBox: null,
	canvas: null,
	ctx: null,
	brushLabel: null,
	toolSeg: null,
	genRefs: null,
	duoBox: null,
	holeRows: [],
	slopeRow: null,
	genJob: 0,
	syncJob: 0,
	lightRefs: null,
	syncTarget: null,
	down: false,
	lx: 0,
	ly: 0,
	base: null,
	ink: null,
};

function initPanelHost(host, act) {
	panel.host = host;
	panel.act = act;
}

function openPanel(world, sel) {
	panel.world = world;
	panel.sel = sel;
	panelBuild();
	panel.host.hidden = false;
}

function closePanel() {
	flushPendingSync();
	panel.host.hidden = true;
}

// Selection-only update: highlight, generator values and tile swap without rebuilding DOM.
function panelSelect(i) {
	if (panel.host.hidden || !panel.world) return;
	flushPendingSync();
	panel.sel = i;
	for (let k = 0; k < panel.rowRefs.length; k++) panel.rowRefs[k].el.classList.toggle("sel", k === panel.sel);
	panel.brushLabel.textContent = `Brush · layer ${i + 1}`;
	syncGenerator();
	swapTile();
}

const panelLayer = () => panel.world.layers[Math.min(panel.sel, panel.world.layers.length - 1)];

function ensurePanelCanvas() {
	if (!panel.canvas) {
		panel.canvas = document.createElement("canvas");
		panel.canvas.width = panel.canvas.height = TILE;
		panel.canvas.className = "tile-canvas";
		panel.ctx = panel.canvas.getContext("2d", { willReadFrequently: true });
	}
	return panel.canvas;
}

function commitPix(layer) {
	if (!layer || !panel.ctx) return;
	layer.pix.set(panel.ctx.getImageData(0, 0, TILE, TILE).data);
	layer.painted = true;
	layer.dirty = true;
}

function flushPendingSync() {
	if (!panel.syncJob) return;
	cancelAnimationFrame(panel.syncJob);
	panel.syncJob = 0;
	const target = panel.syncTarget;
	panel.syncTarget = null;
	commitPix(target);
}

function schedulePixSync(layer) {
	panel.syncTarget = layer;
	if (panel.syncJob) return;
	panel.syncJob = requestAnimationFrame(() => {
		panel.syncJob = 0;
		const target = panel.syncTarget;
		panel.syncTarget = null;
		commitPix(target);
	});
}

function panelBuild() {
	const h = panel.host;
	h.innerHTML = "";
	panel.rowRefs = [];

	const head = elt("div", "panel-head");
	head.append(elt("span", "up", "Editor"));
	const x = elt("button", "x-btn", "×");
	x.type = "button";
	x.title = "Close";
	x.addEventListener("click", () => panel.act.close());
	head.append(x);
	h.append(head);

	h.append(layersGroup());
	h.append(brushGroup());
	h.append(generatorGroup());
	h.append(sceneGroup());
	h.append(lightingGroup());
	swapTile();
}

function layersGroup() {
	const grp = makeGroup("Layers · top to deep");
	const cols = elt("div", "col-labels");
	cols.append(elt("span", "col-label", "opacity"), elt("span", "col-label", "scale"));
	grp.body.append(cols);
	panel.rowsBox = elt("div");
	grp.body.append(panel.rowsBox);
	panel.addBtn = elt("button", "add-btn", "+ add layer");
	panel.addBtn.type = "button";
	panel.addBtn.addEventListener("click", () => {
		addLayer(panel.world);
		buildRows();
		panel.act.select(panel.world.layers.length - 1);
	});
	buildRows();
	grp.body.append(panel.addBtn);
	return grp.el;
}

function buildRows() {
	panel.rowsBox.innerHTML = "";
	panel.rowRefs = [];
	if (panel.addBtn) panel.addBtn.hidden = panel.world.layers.length >= MAX_LAYERS;
	for (let i = 0; i < panel.world.layers.length; i++) {
		const l = panel.world.layers[i];
		const row = elt("div", "layer-row" + (i === panel.sel ? " sel" : ""));
		const lid = elt("span", "lid", String(i + 1));
		lid.style.background = HUES[l.id];

		const vis = elt("button", "mini", l.visible ? "●" : "○");
		vis.type = "button";
		vis.title = "Show / hide";
		vis.addEventListener("click", (e) => {
			e.stopPropagation();
			l.visible = !l.visible;
			vis.textContent = l.visible ? "●" : "○";
		});

		const op = makeRange({ min: 0, max: 1, step: 0.01, value: l.opacity, onInput: (v) => (l.opacity = v) });
		const sc = makeRange({ min: 0.3, max: 3, step: 0.01, value: l.scale, onInput: (v) => (l.scale = v) });

		const blend = elt("button", "mini", BLEND_GLYPHS[l.blend]);
		blend.type = "button";
		blend.title = "Blend: " + l.blend;
		blend.addEventListener("click", (e) => {
			e.stopPropagation();
			const names = Object.keys(BLENDS);
			l.blend = names[(names.indexOf(l.blend) + 1) % names.length];
			blend.textContent = BLEND_GLYPHS[l.blend];
			blend.title = "Blend: " + l.blend;
		});

		const up = elt("button", "mini", "↑");
		up.type = "button";
		up.title = "Move up";
		up.disabled = i === 0;
		up.addEventListener("click", (e) => {
			e.stopPropagation();
			const tmp = panel.world.layers[i - 1];
			panel.world.layers[i - 1] = l;
			panel.world.layers[i] = tmp;
			buildRows();
			panel.act.select(i - 1);
		});

		const rm = elt("button", "mini", "×");
		rm.type = "button";
		rm.title = "Remove";
		rm.disabled = panel.world.layers.length < 2;
		rm.addEventListener("click", (e) => {
			e.stopPropagation();
			panel.world.layers.splice(i, 1);
			buildRows();
			panel.act.select(Math.max(0, Math.min(i < panel.sel ? panel.sel - 1 : panel.sel, panel.world.layers.length - 1)));
		});

		row.addEventListener("click", () => panel.act.select(i));
		row.append(lid, vis, op, sc, blend, up, rm);
		panel.rowsBox.append(row);
		panel.rowRefs.push({ el: row });
	}
	refreshLightRange();
}

function brushGroup() {
	const grp = makeGroup(`Brush · layer ${panel.sel + 1}`);
	panel.brushLabel = grp.label;

	panel.paintBox = elt("div", "checker paint-box");
	ensurePanelCanvas();
	panel.paintBox.append(panel.canvas);
	bindPaint();
	grp.body.append(panel.paintBox);

	const toolRow = elt("div", "tool-row");
	panel.toolSeg = makeSeg({
		options: ["paint", "erase"],
		get: () => panel.brush.tool,
		onChange: (v) => {
			panel.brush.tool = v;
			panel.toolSeg.refresh();
		},
	});
	toolRow.append(panel.toolSeg.el);
	toolRow.append(
		makeSwatch({
			title: "Brush colour",
			value: panel.brush.color,
			onChange: (v) => {
				panel.brush.color = v;
				panel.brush.tool = "paint";
				panel.toolSeg.refresh();
			},
		}),
	);
	toolRow.append(
		makeBtn({
			text: "Clear",
			title: "Make the whole tile transparent",
			onClick: () => drawOn((c) => c.clearRect(0, 0, TILE, TILE)),
		}),
		makeBtn({
			text: "Fill",
			title: "Flood with the brush colour at the brush opacity",
			onClick: () =>
				drawOn((c) => {
					c.globalAlpha = panel.brush.alpha;
					c.fillStyle = panel.brush.color;
					c.fillRect(0, 0, TILE, TILE);
				}),
		}),
	);
	grp.body.append(toolRow);

	grp.body.append(makeSlider({ label: "Opacity", min: 0.02, value: panel.brush.alpha, onInput: (v) => (panel.brush.alpha = v) }).el);
	grp.body.append(makeSlider({ label: "Size", min: 2, max: 240, step: 1, value: panel.brush.size, onInput: (v) => (panel.brush.size = v) }).el);
	grp.body.append(makeSlider({ label: "Softness", value: panel.brush.soft, onInput: (v) => (panel.brush.soft = v) }).el);
	return grp.el;
}

function slopePresetName(slope) {
	return Object.keys(NOISE_SLOPES).find((k) => NOISE_SLOPES[k] === slope) ?? "custom";
}

function generatorGroup() {
	const grp = makeGroup("Generator");
	const g = () => panelLayer().gen;
	const paint = () => schedulePaint();

	const modeRow = elt("div", "tool-row");
	const modeSeg = makeSeg({
		options: ["grey", "rgb", "duo"],
		get: () => g().mode,
		onChange: (v) => {
			g().mode = v;
			panel.duoBox.hidden = v !== "duo";
			panel.rgbBox.hidden = v !== "rgb";
			modeSeg.refresh();
			paint();
		},
	});
	modeRow.append(modeSeg.el);
	panel.duoBox = elt("span", "duo-box");
	panel.duoBox.hidden = g().mode !== "duo";
	const swA = makeSwatch({ title: "Colour A", value: g().a, onChange: (v) => { g().a = v; paint(); } });
	const swB = makeSwatch({ title: "Colour B", value: g().b, onChange: (v) => { g().b = v; paint(); } });
	panel.duoBox.append(swA, swB);
	modeRow.append(panel.duoBox);
	panel.rgbBox = elt("span", "duo-box");
	panel.rgbBox.hidden = g().mode !== "rgb";
	const swTint = makeSwatch({ title: "RGB tint", value: g().tint || "#ffffff", onChange: (v) => { g().tint = v; paint(); } });
	panel.rgbBox.append(swTint);
	modeRow.append(panel.rgbBox);
	modeRow.append(makeBtn({ text: "Reseed", title: "New random seed", onClick: () => { g().seed = (Math.random() * 1e9) | 0; paint(); } }));
	grp.body.append(modeRow);

	let slopeSlider = null;
	const noisePick = makePick({
		label: "Noise",
		options: [...Object.keys(NOISE_SLOPES), "custom"],
		value: slopePresetName(g().slope),
		onChange: (k) => {
			if (k === "custom") return;
			g().slope = NOISE_SLOPES[k];
			slopeSlider.input.value = g().slope;
			slopeSlider.fmt();
			paint();
		},
	});
	slopeSlider = makeSlider({
		label: "Slope", min: -2, max: 4, step: 0.05, value: g().slope,
		onInput: (v) => {
			g().slope = v;
			noisePick.select.value = slopePresetName(v);
			paint();
		},
	});
	const smooth = makeSlider({ label: "Smooth", value: g().smooth, onInput: (v) => { g().smooth = v; paint(); } });
	const distPick = makePick({
		label: "Distribution",
		options: ["gauss", "uniform", "bimodal", "ridged", "terrace"],
		value: g().dist,
		onChange: (v) => { g().dist = v; paint(); },
	});
	const contrast = makeSlider({ label: "Contrast", max: 2.5, value: g().contrast, onInput: (v) => { g().contrast = v; paint(); } });
	grp.body.append(noisePick.el, slopeSlider.el, smooth.el, distPick.el, contrast.el, elt("div", "gap"));

	const holesPick = makePick({
		label: "Holes",
		options: ["none", "blobs", "veins", "bands", "cells", "dots", "squares", "tone"],
		value: g().holes,
		onChange: (v) => {
			g().holes = v;
			refreshHoles();
			paint();
		},
	});
	grp.body.append(holesPick.el);
	const amount = makeSlider({ label: "Hole amount", value: g().amount, onInput: (v) => { g().amount = v; paint(); } });
	const size = makeSlider({ label: "Hole size", value: g().hsize, onInput: (v) => { g().hsize = v; paint(); } });
	const hslope = makeSlider({ label: "Hole slope", max: 4, step: 0.05, value: g().hslope, onInput: (v) => { g().hslope = v; paint(); } });
	const feather = makeSlider({ label: "Feather", max: 24, step: 0.5, value: g().edge, show: (v) => v.toFixed(1), onInput: (v) => { g().edge = v; paint(); } });
	const rim = makeSlider({ label: "Edge shade", min: -1, value: g().rim, onInput: (v) => { g().rim = v; paint(); } });
	panel.holeRows = [amount, size, hslope, feather, rim];
	panel.slopeRow = hslope;
	panel.genRefs = { modeSeg, swA, swB, swTint, noisePick, slopeSlider, smooth, distPick, contrast, holesPick, amount, size, hslope, feather, rim };
	refreshHoles();
	for (const r of panel.holeRows) grp.body.append(r.el);
	return grp.el;
}

function syncGenerator() {
	const r = panel.genRefs;
	if (!r) return;
	const g = panelLayer().gen;
	r.modeSeg.refresh();
	panel.duoBox.hidden = g.mode !== "duo";
	panel.rgbBox.hidden = g.mode !== "rgb";
	r.swA.value = g.a;
	r.swB.value = g.b;
	r.swTint.value = g.tint || "#ffffff";
	r.noisePick.select.value = slopePresetName(g.slope);
	r.distPick.select.value = g.dist;
	r.holesPick.select.value = g.holes;
	for (const [s, v] of [[r.slopeSlider, g.slope], [r.smooth, g.smooth], [r.contrast, g.contrast], [r.amount, g.amount], [r.size, g.hsize], [r.hslope, g.hslope], [r.feather, g.edge], [r.rim, g.rim]]) {
		s.input.value = v;
		s.fmt();
	}
	refreshHoles();
}

function refreshHoles() {
	const g = panelLayer().gen;
	const off = g.holes === "none";
	for (const r of panel.holeRows) r.el.hidden = off;
	panel.genRefs.size.el.hidden = off || g.holes === "tone";
	panel.slopeRow.el.hidden = off || (g.holes !== "blobs" && g.holes !== "veins" && g.holes !== "bands");
}

function sceneGroup() {
	const grp = makeGroup("Scene");
	const w = () => panel.world;
	grp.body.append(makeSlider({ label: "Depth fade", value: w().fade, onInput: (v) => (w().fade = v) }).el);
	grp.body.append(makeSlider({ label: "Shadow", max: 0.9, value: w().shadow, onInput: (v) => (w().shadow = v) }).el);
	grp.body.append(makeSlider({ label: "Flow", max: 3, value: w().rate, onInput: (v) => (w().rate = v) }).el);

	const colours = elt("label", "row");
	colours.append(
		elt("span", "row-label", "Background"),
		makeSwatch({ title: "Background / fade colour", value: w().bg, onChange: (v) => (w().bg = v) }),
	);
	grp.body.append(colours);
	grp.body.append(makeSlider({ label: "Tolerance", min: 2, max: 25, step: 1, value: w().tol, show: (v) => v + "°", onInput: (v) => (w().tol = v) }).el);
	return grp.el;
}

// Resolve the live world at interaction time, including after a scene swap.
function lightingGroup() {
	const grp = makeGroup("Lighting");
	const w = () => panel.world;
	const add = (label, key, title) => {
		const c = makeCheck({
			label, title,
			checked: Boolean(w().lighting[key]),
			onChange: (v) => { w().lighting[key] = v; },
		});
		grp.body.append(c.el);
		return c;
	};
	const dim = add("Dim scene light", "dim", "Darken ambient and surface colour so the light reads against it.");
	const background = add("Background light", "background", "Warm emitter behind every layer, seen through the holes.");
	const deep = add("Deepest visible layer light", "deep", "Emitter carried by the deepest visible layer, seen through upper holes.");

	const shadowRow = elt("label", "row");
	shadowRow.title = "Shadows from dynamic lights: layer silhouettes offset away from the light, projected cutouts inside the pool, or none.";
	shadowRow.append(elt("span", "row-label", "Shadows"));
	const shadow = makeSeg({
		options: [
			{ value: "offset", label: "offset" },
			{ value: "projected", label: "projected" },
			{ value: "off", label: "off" },
		],
		get: () => w().lightShadow ?? "offset",
		onChange: (v) => { w().lightShadow = v; },
	});
	shadowRow.append(shadow.el);
	grp.body.append(shadowRow);

	const cursor = makeCheck({
		label: "Cursor light",
		title: "Light following the pointer. Wheel changes its depth, Shift+wheel its intensity; clicks spawn lights with the current values.",
		checked: cursorLight.on,
		onChange: (v) => { cursorLight.on = v; },
	});
	grp.body.append(cursor.el);

	const range = makePick({
		label: "Light z",
		options: lightRangeOptions(w().layers.length),
		value: "random",
		onChange: () => {},
	});
	const addBtn = makeBtn({
		text: "Add lights",
		title: "Spawn a few lights at random positions in the chosen depth range",
		onClick: () => {
			const n = w().layers.length;
			for (let k = 0; k < 3; k++) {
				spawnLight(w(), 0.08 + Math.random() * 0.84, 0.08 + Math.random() * 0.84, lightStopZ(range.select.value, n), cursorLight.i);
			}
		},
	});
	const rangeRow = elt("div", "tool-row");
	rangeRow.append(range.el, addBtn);
	grp.body.append(rangeRow);

	grp.body.append(makeBtn({
		text: "Scene light off",
		title: "1st click: ambient off · 2nd: remove every source · 3rd: restore",
		onClick: () => {
			cycleSceneLight(w());
			refreshLighting();
		},
	}));

	panel.lightRefs = { dim, background, deep, shadow, cursor, range };
	return grp.el;
}

function refreshLighting() {
	const r = panel.lightRefs;
	if (!r) return;
	r.dim.input.checked = panel.world.lighting.dim;
	r.background.input.checked = panel.world.lighting.background;
	r.deep.input.checked = panel.world.lighting.deep;
	r.cursor.input.checked = cursorLight.on;
	r.shadow.refresh();
}

function refreshLightRange() {
	const r = panel.lightRefs;
	if (!r) return;
	const options = lightRangeOptions(panel.world.layers.length);
	setPickOptions(r.range, options);
	if (!options.some((o) => o.value === r.range.select.value)) r.range.select.value = "random";
}

// Coalesce tile regeneration to one per frame while a slider is being dragged.
function schedulePaint() {
	cancelAnimationFrame(panel.genJob);
	panel.genJob = requestAnimationFrame(() => {
		const l = panelLayer();
		regen(l);
		swapTile();
	});
}

function drawOn(fn) {
	flushPendingSync();
	const l = panelLayer();
	const c = panel.ctx;
	c.save();
	fn(c);
	c.restore();
	commitPix(l);
}

function swapTile() {
	ensurePanelCanvas();
	if (panel.canvas.parentNode !== panel.paintBox) panel.paintBox.append(panel.canvas);
	panel.ctx.putImageData(new ImageData(panelLayer().pix, TILE, TILE), 0, 0);
}

function panelScratch(which) {
	if (!panel[which]) {
		panel[which] = document.createElement("canvas");
		panel[which].width = panel[which].height = TILE;
	}
	return panel[which];
}

// Stroke builds in a scratch buffer and composites over a base snapshot so dabs
// never stack past brush opacity; 3x3 wrapped dabs keep edges seamless.
function bindPaint() {
	const at = (e) => {
		const r = panel.canvas.getBoundingClientRect();
		return [((e.clientX - r.left) * TILE) / r.width, ((e.clientY - r.top) * TILE) / r.height];
	};
	const wrap = (v) => ((v % TILE) + TILE) % TILE;

	const dab = (x, y) => {
		const b = panel.brush;
		const r = (b.size / 2) * (TILE / SPAN);
		const ix = panelScratch("ink").getContext("2d");
		for (let oy = -TILE; oy <= TILE; oy += TILE) {
			for (let ox = -TILE; ox <= TILE; ox += TILE) {
				const px = wrap(x) + ox;
				const py = wrap(y) + oy;
				if (px < -r || py < -r || px > TILE + r || py > TILE + r) continue;
				if (b.soft > 0.02) {
					const g = ix.createRadialGradient(px, py, r * (1 - b.soft), px, py, r);
					g.addColorStop(0, b.color);
					g.addColorStop(1, b.color + "00");
					ix.fillStyle = g;
				} else ix.fillStyle = b.color;
				ix.beginPath();
				ix.arc(px, py, r, 0, 6.2832);
				ix.fill();
			}
		}
	};

	const flush = () => {
		const b = panel.brush;
		const l = panelLayer();
		const c = panel.ctx;
		c.globalAlpha = 1;
		c.globalCompositeOperation = "copy";
		c.drawImage(panelScratch("base"), 0, 0);
		c.globalAlpha = b.alpha;
		c.globalCompositeOperation = b.tool === "erase" ? "destination-out" : "source-over";
		c.drawImage(panelScratch("ink"), 0, 0);
		c.globalAlpha = 1;
		c.globalCompositeOperation = "source-over";
		schedulePixSync(l);
	};

	panel.paintBox.addEventListener("pointerdown", (e) => {
		panel.canvas.setPointerCapture(e.pointerId);
		panel.down = true;
		const bx = panelScratch("base").getContext("2d");
		bx.globalCompositeOperation = "copy";
		bx.drawImage(panel.canvas, 0, 0);
		panelScratch("ink").getContext("2d").clearRect(0, 0, TILE, TILE);
		const p = at(e);
		panel.lx = p[0];
		panel.ly = p[1];
		dab(panel.lx, panel.ly);
		flush();
	});
	panel.paintBox.addEventListener("pointermove", (e) => {
		if (!panel.down) return;
		const p = at(e);
		const d = Math.hypot(p[0] - panel.lx, p[1] - panel.ly);
		const gap = Math.max(1, panel.brush.size * 0.12 * (TILE / SPAN));
		if (d < gap) return;
		const n = Math.ceil(d / gap);
		for (let k = 1; k <= n; k++) dab(panel.lx + ((p[0] - panel.lx) * k) / n, panel.ly + ((p[1] - panel.ly) * k) / n);
		panel.lx = p[0];
		panel.ly = p[1];
		flush();
	});
	const up = () => {
		if (!panel.down) return;
		panel.down = false;
		flushPendingSync();
	};
	panel.paintBox.addEventListener("pointerup", up);
	panel.paintBox.addEventListener("pointercancel", up);
}

if (typeof module !== "undefined")
	module.exports = { initPanelHost, openPanel, closePanel, panelSelect };
