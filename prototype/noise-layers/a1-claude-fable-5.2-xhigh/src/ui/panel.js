// owns: editor panel — layer list, brush painting on tiles, generator + scene controls
// edit for: panel sections, brush behaviour, generator params

const panel = {
	host: null,
	act: null, // { select(i) }
	world: null,
	sel: 0,
	brush: { tool: "paint", color: "#ffffff", alpha: 0.6, size: 56, soft: 0.5 },
	rowsBox: null,
	rowRefs: [],
	paintBox: null,
	brushLabel: null,
	toolSeg: null,
	duoBox: null,
	holeRows: [],
	slopeRow: null,
	genJob: 0,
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
	panel.host.hidden = true;
}

// Selection-only update: highlight + tile swap, no rebuild (keeps drags alive).
function panelSelect(i) {
	if (panel.host.hidden || !panel.world) return;
	panel.sel = i;
	for (let k = 0; k < panel.rowRefs.length; k++) panel.rowRefs[k].el.classList.toggle("sel", k === panel.sel);
	panel.brushLabel.textContent = `Brush · layer ${i + 1}`;
	swapTile();
}

const panelLayer = () => panel.world.layers[Math.min(panel.sel, panel.world.layers.length - 1)];

function panelBuild() {
	const h = panel.host;
	h.innerHTML = "";
	panel.rowRefs = [];

	const head = elt("div", "panel-head");
	head.append(elt("span", "up", "Editor"));
	const x = elt("button", "x-btn", "×");
	x.type = "button";
	x.title = "Close";
	x.addEventListener("click", () => app.toggleEditor());
	head.append(x);
	h.append(head);

	h.append(layersGroup());
	h.append(brushGroup());
	h.append(generatorGroup());
	h.append(sceneGroup());
	swapTile();
}

function layersGroup() {
	const grp = makeGroup("Layers · top to deep");
	const cols = elt("div", "col-labels");
	cols.append(elt("span", "col-label", "opacity"), elt("span", "col-label", "scale"));
	grp.body.append(cols);
	panel.rowsBox = elt("div");
	grp.body.append(panel.rowsBox);
	buildRows();
	if (panel.world.layers.length < MAX_LAYERS) {
		const add = elt("button", "add-btn", "+ add layer");
		add.type = "button";
		add.addEventListener("click", () => {
			addLayer(panel.world);
			buildRows();
			panel.act.select(panel.world.layers.length - 1);
		});
		grp.body.append(add);
	}
	return grp.el;
}

function buildRows() {
	panel.rowsBox.innerHTML = "";
	panel.rowRefs = [];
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
		row.append(lid, vis, op, sc, up, rm);
		panel.rowsBox.append(row);
		panel.rowRefs.push({ el: row });
	}
}

function brushGroup() {
	const grp = makeGroup(`Brush · layer ${panel.sel + 1}`);
	panel.brushLabel = grp.label;

	panel.paintBox = elt("div", "checker paint-box");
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
			modeSeg.refresh();
			paint();
		},
	});
	modeRow.append(modeSeg.el);
	panel.duoBox = elt("span", "duo-box");
	panel.duoBox.hidden = g().mode !== "duo";
	panel.duoBox.append(
		makeSwatch({ title: "Colour A", value: g().a, onChange: (v) => { g().a = v; paint(); } }),
		makeSwatch({ title: "Colour B", value: g().b, onChange: (v) => { g().b = v; paint(); } }),
	);
	modeRow.append(panel.duoBox);
	modeRow.append(makeBtn({ text: "Reseed", title: "New random seed", onClick: () => { g().seed = (Math.random() * 1e9) | 0; paint(); } }));
	grp.body.append(modeRow);

	const NOISE = { white: 0, pink: 1, brown: 2, blue: -1, violet: -2 };
	const noiseName = Object.keys(NOISE).find((k) => NOISE[k] === g().slope) ?? "custom";
	grp.body.append(
		makePick({
			label: "Noise",
			options: [...Object.keys(NOISE), "custom"],
			value: noiseName,
			onChange: (k) => {
				if (k !== "custom") {
					g().slope = NOISE[k];
					paint();
				}
			},
		}).el,
	);
	grp.body.append(makeSlider({ label: "Slope", min: -2, max: 4, step: 0.05, value: g().slope, onInput: (v) => { g().slope = v; paint(); } }).el);
	grp.body.append(makeSlider({ label: "Smooth", value: g().smooth, onInput: (v) => { g().smooth = v; paint(); } }).el);
	grp.body.append(
		makePick({
			label: "Distribution",
			options: ["gauss", "uniform", "bimodal", "ridged", "terrace"],
			value: g().dist,
			onChange: (v) => { g().dist = v; paint(); },
		}).el,
	);
	grp.body.append(makeSlider({ label: "Contrast", max: 2.5, value: g().contrast, onInput: (v) => { g().contrast = v; paint(); } }).el);
	grp.body.append(elt("div", "gap"));

	grp.body.append(
		makePick({
			label: "Holes",
			options: ["none", "blobs", "veins", "bands", "cells", "dots"],
			value: g().holes,
			onChange: (v) => {
				g().holes = v;
				refreshHoles();
				paint();
			},
		}).el,
	);
	const amount = makeSlider({ label: "Hole amount", value: g().amount, onInput: (v) => { g().amount = v; paint(); } });
	const size = makeSlider({ label: "Hole size", value: g().hsize, onInput: (v) => { g().hsize = v; paint(); } });
	const slope = makeSlider({ label: "Hole slope", max: 4, step: 0.05, value: g().hslope, onInput: (v) => { g().hslope = v; paint(); } });
	const feather = makeSlider({ label: "Feather", max: 24, step: 0.5, value: g().edge, show: (v) => v.toFixed(1), onInput: (v) => { g().edge = v; paint(); } });
	const rim = makeSlider({ label: "Edge shade", min: -1, value: g().rim, onInput: (v) => { g().rim = v; paint(); } });
	panel.holeRows = [amount, size, slope, feather, rim];
	panel.slopeRow = slope;
	refreshHoles();
	for (const r of panel.holeRows) grp.body.append(r.el);
	return grp.el;
}

function refreshHoles() {
	const g = panelLayer().gen;
	const off = g.holes === "none";
	for (const r of panel.holeRows) r.el.hidden = off;
	panel.slopeRow.el.hidden = off || (g.holes !== "blobs" && g.holes !== "veins" && g.holes !== "bands");
}

function sceneGroup() {
	const grp = makeGroup("Scene");
	const w = () => panel.world;
	grp.body.append(makeSlider({ label: "Depth fade", value: w().fade, onInput: (v) => (w().fade = v) }).el);
	grp.body.append(makeSlider({ label: "Shadow", max: 0.9, value: w().shadow, onInput: (v) => (w().shadow = v) }).el);
	grp.body.append(makeSlider({ label: "Flow", max: 3, value: w().rate, onInput: (v) => (w().rate = v) }).el);

	const colours = elt("label", "row");
	colours.append(elt("span", "row-label", "Colours"));
	colours.append(
		makeSwatch({ title: "Background / fade colour", value: w().bg, onChange: (v) => (w().bg = v) }),
		elt("span", "dim", "back"),
		makeSwatch({ title: "Text colour", value: w().ink, onChange: (v) => (w().ink = v) }),
		elt("span", "dim", "text"),
	);
	grp.body.append(colours);

	const textRow = elt("label", "row");
	textRow.append(elt("span", "row-label", "Hidden text"));
	const inp = document.createElement("input");
	inp.type = "text";
	inp.maxLength = 22;
	inp.placeholder = "random — type your own";
	inp.className = "text-inp";
	inp.value = w().custom ? w().text : "";
	inp.addEventListener("input", () => {
		if (inp.value.trim()) {
			w().text = inp.value;
			w().custom = true;
		} else {
			w().text = randomWord();
			w().custom = false;
		}
	});
	textRow.append(inp);
	grp.body.append(textRow);

	grp.body.append(makeSlider({ label: "Tolerance", min: 2, max: 25, step: 1, value: w().tol, show: (v) => v + "°", onInput: (v) => (w().tol = v) }).el);
	return grp.el;
}

// Coalesce tile regeneration to one per frame while a slider is being dragged.
function schedulePaint() {
	cancelAnimationFrame(panel.genJob);
	panel.genJob = requestAnimationFrame(() => paintLayer(panelLayer()));
}

function drawOn(fn) {
	const l = panelLayer();
	const c = l.canvas.getContext("2d");
	c.save();
	fn(c);
	c.restore();
	l.dirty = true;
}

function swapTile() {
	panel.paintBox.innerHTML = "";
	const c = panelLayer().canvas;
	c.className = "tile-canvas";
	panel.paintBox.append(c);
}

function panelScratch(which) {
	if (!panel[which]) {
		panel[which] = document.createElement("canvas");
		panel[which].width = panel[which].height = TILE;
	}
	return panel[which];
}

// A stroke is built in a scratch buffer and laid over a snapshot at the brush
// opacity, so overlapping dabs never stack past the chosen transparency. Dabs
// repeat across the tile edges, which keeps anything drawn here seamless.
function bindPaint() {
	const at = (e) => {
		const c = panelLayer().canvas;
		const r = c.getBoundingClientRect();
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
		const c = l.canvas.getContext("2d");
		c.globalAlpha = 1;
		c.globalCompositeOperation = "copy";
		c.drawImage(panelScratch("base"), 0, 0);
		c.globalAlpha = b.alpha;
		c.globalCompositeOperation = b.tool === "erase" ? "destination-out" : "source-over";
		c.drawImage(panelScratch("ink"), 0, 0);
		c.globalAlpha = 1;
		c.globalCompositeOperation = "source-over";
		l.dirty = true;
	};

	panel.paintBox.addEventListener("pointerdown", (e) => {
		panelLayer().canvas.setPointerCapture(e.pointerId);
		panel.down = true;
		const bx = panelScratch("base").getContext("2d");
		bx.globalCompositeOperation = "copy";
		bx.drawImage(panelLayer().canvas, 0, 0);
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
		panel.down = false;
	};
	panel.paintBox.addEventListener("pointerup", up);
	panel.paintBox.addEventListener("pointercancel", up);
}

if (typeof module !== "undefined")
	module.exports = { initPanelHost, openPanel, closePanel, panelSelect };
