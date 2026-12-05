// owns: compass card — one arrow per layer, drag to steer, lock readout
// edit for: compass layout, drag behaviour, readouts

const COMPASS_R = 82;

const compass = {
	host: null,
	act: null,
	world: null,
	sel: 0,
	drag: -1,
	svg: null,
	marks: null,
	arrows: [],
	lockFill: null,
	signalText: null,
	layerText: null,
};

const SVG_NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs) => {
	const n = document.createElementNS(SVG_NS, tag);
	for (const k in attrs) n.setAttribute(k, attrs[k]);
	return n;
};

function initCompass(host, act) {
	compass.host = host;
	compass.act = act;
	compassShell();
}

function compassShell() {
	const h = compass.host;
	h.innerHTML = "";
	compass.svg = svgEl("svg", { viewBox: "0 0 200 200" });
	compass.svg.classList.add("wheel");

	const ring = svgEl("circle", { cx: 100, cy: 100, r: COMPASS_R, fill: "rgba(0,0,0,.25)", stroke: "rgba(255,255,255,.2)" });
	compassBindDrag(ring, () => compass.sel);
	compass.svg.append(ring);

	const deco = svgEl("g", { "pointer-events": "none", fill: "none" });
	deco.append(
		svgEl("circle", { cx: 100, cy: 100, r: COMPASS_R / 2, stroke: "rgba(255,255,255,.1)", "stroke-dasharray": "2 4" }),
		svgEl("path", { d: "M100 18v7M100 175v7M18 100h7M175 100h7", stroke: "rgba(255,255,255,.3)" }),
	);
	compass.svg.append(deco);

	compass.marks = svgEl("g");
	compass.svg.append(compass.marks);
	h.append(compass.svg);

	const foot = elt("div", "compass-foot");
	const bar = elt("div", "lock-bar");
	compass.lockFill = elt("div", "lock-fill");
	bar.append(compass.lockFill);
	const row = elt("div", "compass-row");
	compass.signalText = elt("span", null, "signal 0%");
	compass.layerText = elt("span", "dim", "");
	row.append(compass.signalText, compass.layerText);
	foot.append(bar, row, elt("p", "compass-note", "Drag the arrows. Each layer hides a heading — align them all to lock the layers into phase."));
	h.append(foot);
}

function compassBindDrag(node, getI) {
	node.addEventListener("pointerdown", (e) => {
		node.setPointerCapture(e.pointerId);
		compass.drag = getI();
		if (compass.drag >= 0) compass.act.select(compass.drag);
		compassAim(compass.drag, e);
	});
	node.addEventListener("pointermove", (e) => {
		const i = getI();
		if (compass.drag === i) compassAim(i, e);
	});
	const up = () => {
		compass.drag = -1;
	};
	node.addEventListener("pointerup", up);
	node.addEventListener("pointercancel", up);
}

function compassAim(i, e) {
	const l = compass.world && compass.world.layers[i];
	if (!l) return;
	const r = compass.svg.getBoundingClientRect();
	if (!r.width) return;
	const k = 200 / r.width;
	const x = (e.clientX - r.left) * k - 100;
	const y = (e.clientY - r.top) * k - 100;
	const d = Math.hypot(x, y);
	if (d > 2) l.angle = Math.atan2(y, x);
	l.speed = Math.min(1, d / COMPASS_R) * MAX_SPEED;
	compass.world.solve = null;
	compassRefresh();
}

// Arrows move on their own while solving, so the app refreshes on a slow clock.
function updateCompass(world, sel) {
	compass.world = world;
	compass.sel = sel;
	if (!world) return;
	if (compass.arrows.length !== world.layers.length) compassBuildArrows();
	compassRefresh();
}

function compassBuildArrows() {
	compass.marks.innerHTML = "";
	compass.arrows = [];
	for (let i = compass.world.layers.length - 1; i >= 0; i--) {
		const l = compass.world.layers[i];
		const c = HUES[l.id];
		const inner = svgEl("g", { "pointer-events": "none" });
		const line = svgEl("line", { x1: 100, y1: 100, stroke: c });
		const halo = svgEl("circle", { fill: c });
		const head = svgEl("path", { d: "M7 0L-5 -5.5L-2 0L-5 5.5Z", fill: c });
		const num = svgEl("text", { "font-size": 10, fill: "#fff", "text-anchor": "middle", "dominant-baseline": "central" });
		num.textContent = String(i + 1);
		inner.append(line, halo, head, num);
		const hit = svgEl("circle", { r: 14, fill: "transparent" });
		hit.classList.add("grab");
		compassBindDrag(hit, () => i);
		const g = svgEl("g", { class: "arrow" });
		g.append(inner, hit);
		compass.marks.append(g);
		compass.arrows[i] = { g, line, halo, head, num, hit };
	}
}

function compassRefresh() {
	const w = compass.world;
	for (let i = 0; i < w.layers.length; i++) {
		const l = w.layers[i];
		const a = compass.arrows[i];
		if (!a) continue;
		const c = HUES[l.id];
		const len = (l.speed / MAX_SPEED) * COMPASS_R;
		const dx = Math.cos(l.angle);
		const dy = Math.sin(l.angle);
		const x = 100 + dx * len;
		const y = 100 + dy * len;
		a.g.setAttribute("opacity", l.visible ? 1 : 0.3);
		a.line.setAttribute("stroke", c);
		a.line.setAttribute("x2", x);
		a.line.setAttribute("y2", y);
		a.line.setAttribute("stroke-width", i === compass.sel ? 2.5 : 1.25);
		a.halo.setAttribute("fill", c);
		a.halo.setAttribute("cx", x);
		a.halo.setAttribute("cy", y);
		a.halo.setAttribute("r", 6 + 10 * l.coh);
		a.halo.setAttribute("opacity", l.coh * 0.45);
		a.head.setAttribute("fill", c);
		a.head.setAttribute("transform", `translate(${x} ${y}) rotate(${(l.angle * 180) / Math.PI})`);
		a.num.setAttribute("x", 100 + dx * (len + 16));
		a.num.setAttribute("y", 100 + dy * (len + 16));
		a.num.setAttribute("opacity", i === compass.sel ? 1 : 0.6);
		a.hit.setAttribute("cx", x);
		a.hit.setAttribute("cy", y);
	}
	compass.lockFill.style.width = w.lock * 100 + "%";
	compass.signalText.textContent = w.lock > 0.9 ? "phase-locked" : `signal ${Math.round(w.lock * 100)}%`;
	const cur = w.layers[compass.sel];
	compass.layerText.textContent = cur
		? `L${compass.sel + 1} · ${Math.round((((cur.angle * 180) / Math.PI) % 360 + 360) % 360)}° · ${Math.round(cur.speed)} px/s`
		: "";
}

if (typeof module !== "undefined") module.exports = { initCompass, updateCompass };
