// owns: editor panel — layer list, seamless tile brush on layer pix, generator controls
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
	matRefs: null,
	duoBox: null,
	holeRows: [],
	slopeRow: null,
	genJob: 0,
	syncJob: 0,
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
	syncMaterial();
	swapTile();
}

const panelLayer = () => panel.world.layers[Math.min(panel.sel, panel.world.layers.length - 1)];

const panelMaterial = () => {
	const l = panelLayer();
	if (!l.material) l.material = defaultMaterial();
	return l.material;
};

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
	layer.contourSdf = null;
	layer.sdf = null;
	layer.normalField = null;
	layer.mesh3d = null;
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
	h.append(materialGroup());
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
			if (typeof refreshQuickAccess === "function") refreshQuickAccess();
			if (typeof app !== "undefined" && app.syncUi) app.syncUi();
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
			cursorLight.z = clampLightZ(cursorLight.z, panel.world.layers.length);
			buildRows();
			panel.act.select(Math.max(0, Math.min(i < panel.sel ? panel.sel - 1 : panel.sel, panel.world.layers.length - 1)));
		});

		row.addEventListener("click", () => panel.act.select(i));
		row.append(lid, vis, op, sc, blend, up, rm);
		panel.rowsBox.append(row);
		panel.rowRefs.push({ el: row });
	}
	refreshLightRange(panel.world.layers.length);
	if (typeof refreshQuickAccess === "function") refreshQuickAccess();
	if (typeof app !== "undefined" && app.syncUi) app.syncUi();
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

const PANEL_BACKLIGHT_TITLE = "Thin-sheet transmission: light behind the layer shines through as backlight. 0 keeps the sheet one-sided.";
const PANEL_RIM_TITLE = "Rim: source-facing contour highlight in Surface/3D (backlit on sheets, edge-lit on solids); in Flat emission a warm contour glow. Rim width sets the falloff.";
const PANEL_THIN_DISABLED_TITLE = "Backlight is available only for thin sheets (Thickness 0). The saved value is restored when Thickness returns to 0.";

function materialGroup() {
	const grp = makeGroup("Material");
	const m = () => panelMaterial();
	const remember = () => {
		if (typeof rememberKeptLightSettings === "function") rememberKeptLightSettings(panel.world);
		if (typeof refreshQuickAccess === "function") refreshQuickAccess();
	};
	const notifySolid = () => {
		syncMaterial();
		if (typeof refreshQuickAccess === "function") refreshQuickAccess();
		if (typeof app !== "undefined" && app.syncUi) app.syncUi();
	};
	const roughness = makeSlider({ label: "Roughness", min: 0.08, value: m().roughness, onInput: (v) => (m().roughness = v) });
	roughness.el.title = "Highlight width: low roughness gives tight specular highlights, high roughness spreads diffuse scattering.";
	grp.body.append(roughness.el);
	const metallic = makeSlider({ label: "Metallic", value: m().metallic, onInput: (v) => (m().metallic = v) });
	metallic.el.title = "Metal weight: tints highlights with the layer colour and removes diffuse scattering.";
	grp.body.append(metallic.el);
	const emitRow = elt("label", "row");
	emitRow.title = "Emissive colour and strength glow without any light.";
	emitRow.append(elt("span", "row-label", "Emissive"));
	const sw = makeSwatch({ title: "Emissive colour", value: m().emissive, onChange: (v) => (m().emissive = v) });
	emitRow.append(sw);
	grp.body.append(emitRow);
	const emitStrength = makeSlider({ label: "Glow", min: 0, max: 4, step: 0.05, value: m().emissiveStrength, onInput: (v) => (m().emissiveStrength = v) });
	grp.body.append(emitStrength.el);
	const transmission = makeSlider({ label: "Backlight", value: m().transmission, onInput: (v) => { m().transmission = v; remember(); } });
	grp.body.append(transmission.el);
	const rimSlider = makeSlider({ label: "Rim", value: m().rim ?? 0, onInput: (v) => { m().rim = v; remember(); } });
	grp.body.append(rimSlider.el);
	const thinNote = elt("p", "compass-note", "Backlight is thin-sheet only. Rim falloff applies to both thin-sheet contours and solid edges.");
	grp.body.append(thinNote, elt("div", "gap"));

	const thickness = makeSlider({ label: "Thickness", min: 0, max: MAX_THICKNESS, step: 0.01, value: m().thickness ?? 0, onInput: (v) => { m().thickness = v; notifySolid(); } });
	thickness.el.title = "Solid depth normalized to layer spacing (0 = thin sheet; Solid defaults to 0.06). Solid bevels and slab shadows render in Surface mode.";
	grp.body.append(thickness.el);
	const edgeRow = elt("label", "row");
	edgeRow.title = "Solid contour edge: Flat is sharp; < is a straight bevel; Rounded is a smooth quarter-ellipse. Both faces bevel and keep a central wall; tiny features shrink the bevel to fit.";
	edgeRow.append(elt("span", "row-label", "Edge"));
	const edgeSeg = makeSeg({
		options: [
			{ value: "flat", label: "Flat", title: "Sharp vertical wall (shadow-only at this top-down view)" },
			{ value: "chamfer", label: "<", title: "Chamfer: straight bevel from contour to front face" },
			{ value: "rounded", label: "Rounded", title: "Rounded: elliptic quarter-round bevel" },
		],
		get: () => m().edge ?? "flat",
		onChange: (v) => { m().edge = v; notifySolid(); },
	});
	edgeRow.append(edgeSeg.el);
	grp.body.append(edgeRow);
	const edgeWidth = makeSlider({
		label: "Bevel", min: 0, max: MAX_EDGE_WIDTH, step: 0.5, value: m().edgeWidth ?? DEFAULT_EDGE_WIDTH,
		show: (v) => v.toFixed(1) + " px",
		onInput: (v) => { m().edgeWidth = v; notifySolid(); },
	});
	edgeWidth.el.title = "In-plane bevel width in CSS pixels (0–24). Disabled for Flat or zero thickness.";
	grp.body.append(edgeWidth.el);
	const edgeNote = elt("p", "compass-note");
	grp.body.append(edgeNote);

	panel.matRefs = { roughness, metallic, sw, emitStrength, transmission, rim: rimSlider, thinNote, thickness, edgeSeg, edgeWidth, edgeNote };
	syncMaterial();
	return grp.el;
}

function syncMaterial() {
	const r = panel.matRefs;
	if (!r || !panel.world) return;
	const m = panelMaterial();
	const thick = m.thickness ?? 0;
	const edge = m.edge ?? "flat";
	const solid = thick > 0;
	r.sw.value = m.emissive;
	for (const [s, v] of [
		[r.roughness, m.roughness], [r.metallic, m.metallic], [r.emitStrength, m.emissiveStrength],
		[r.transmission, m.transmission], [r.rim, m.rim ?? 0],
		[r.thickness, thick], [r.edgeWidth, m.edgeWidth ?? DEFAULT_EDGE_WIDTH],
	]) {
		s.input.value = v;
		s.fmt();
	}
	r.edgeSeg.refresh();
	r.transmission.setDisabled(solid);
	r.transmission.el.title = solid ? PANEL_THIN_DISABLED_TITLE : PANEL_BACKLIGHT_TITLE;
	r.rim.setDisabled(false);
	r.rim.el.title = PANEL_RIM_TITLE;
	r.thinNote.hidden = !solid;
	r.edgeWidth.setDisabled(!solid || edge === "flat");
	const notes = [];
	if (edge === "flat") notes.push(typeof app !== "undefined" && app.mode === "scene3d" ? "Flat produces sharp vertical extruded walls." : "Flat is a sharp, shadow-only edge at this top-down view.");
	if (solid && panel.world.lighting?.mode !== "surface") notes.push("Solid needs Surface lighting; the top bar turns it on.");
	r.edgeNote.textContent = notes.join(" ");
	r.edgeNote.hidden = !notes.length;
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
	module.exports = { initPanelHost, openPanel, closePanel, panelSelect, syncMaterial };
