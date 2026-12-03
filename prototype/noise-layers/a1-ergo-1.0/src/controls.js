// owns: texture stack panel — layer cards, vector pad, range rows
// edit for: card layout, pad drag, per-layer controls

const controls = {
	list: null,
	act: null, // { onToggle(i), onChange(id, patch), onEdit(id, slot), onNext(id) }
	refs: [],
};

const SVG_NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs) => {
	const n = document.createElementNS(SVG_NS, tag);
	for (const k in attrs) n.setAttribute(k, attrs[k]);
	return n;
};

const elt = (tag, cls, text) => {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text !== undefined) n.textContent = text;
	return n;
};

const pad2 = (v) => String(v).padStart(2, "0");
const pad3 = (v) => String(Math.round(v)).padStart(3, "0");

function initCards(listHost, act) {
	controls.list = listHost;
	controls.act = act;
}

// Structure tier: rebuilt on scene change / expand toggle. Everything inside
// then updates in place on the slow UI clock.
function buildCards(scene, expanded) {
	controls.list.innerHTML = "";
	controls.refs = [];
	for (let i = 0; i < scene.layers.length; i++) {
		const refs = buildCard(scene.layers[i], i, i === expanded);
		controls.refs.push(refs);
		controls.list.append(refs.root);
	}
}

function buildCard(layer, i, expanded) {
	const act = controls.act;
	const root = elt("section", "layer-card" + (expanded ? " is-expanded" : ""));

	const btn = elt("button", "card-btn");
	btn.type = "button";
	btn.addEventListener("click", () => act.onToggle(i));

	const thumbBox = elt("span", "checkerboard thumb-box");
	const thumb = document.createElement("canvas");
	thumb.width = 44;
	thumb.height = 44;
	thumbBox.append(thumb);

	const mid = elt("span", "card-mid");
	const line = elt("span", "card-line");
	line.append(elt("span", "num", pad2(i + 1)), elt("span", "card-name", layer.name));
	const dot = elt("i", "dot");
	dot.style.background = layer.color;
	line.append(dot);
	const meta = elt("span", "num card-meta");
	mid.append(line, meta);

	const chev = elt("span", "chev");
	chev.innerHTML = ICONS.chevron;

	btn.append(thumbBox, mid, chev);
	root.append(btn);

	const refs = { root, dot, meta, thumbCtx: thumb.getContext("2d"), pad: null, fadeVal: null };
	if (expanded) buildCardBody(root, layer, act, refs);
	return refs;
}

function buildCardBody(root, layer, act, refs) {
	const body = elt("div", "card-body");

	const top = elt("div", "card-top");
	refs.pad = buildPad(layer);
	top.append(refs.pad.el);
	const sliders = elt("div", "card-sliders");
	sliders.append(
		rangeRow({
			label: "Opacity",
			min: 0, max: 1, step: 0.01, value: layer.opacity,
			display: (v) => Math.round(v * 100) + "%",
			onChange: (v) => act.onChange(layer.id, { opacity: v }),
		}),
		rangeRow({
			label: "Tile scale",
			min: 0.45, max: 2.2, step: 0.01, value: layer.scale,
			display: (v) => v.toFixed(2) + "×",
			onChange: (v) => act.onChange(layer.id, { scale: v }),
		}),
	);
	top.append(sliders);
	body.append(top);

	const nextBox = elt("div", "next-box");
	const nextHead = elt("div", "next-head");
	nextHead.append(elt("span", "up-label", "Next texture"));
	const newB = elt("button", "ghost-btn");
	newB.type = "button";
	newB.title = "Generate a new B texture";
	newB.innerHTML = ICONS.shuffle + "<span>new B</span>";
	newB.addEventListener("click", () => act.onNext(layer.id));
	nextHead.append(newB);
	nextBox.append(nextHead);

	const fadeRow = elt("div", "fade-row");
	const aBtn = elt("button", "ab", "A");
	aBtn.type = "button";
	aBtn.addEventListener("click", () => act.onEdit(layer.id, "a"));
	const bBtn = elt("button", "ab", "B");
	bBtn.type = "button";
	bBtn.addEventListener("click", () => act.onEdit(layer.id, "b"));
	const fade = document.createElement("input");
	fade.className = "range";
	fade.type = "range";
	fade.min = 0;
	fade.max = 1;
	fade.step = 0.005;
	fade.value = layer.fade;
	refs.fadeVal = elt("span", "num fade-val", String(Math.round(layer.fade * 100)));
	fade.addEventListener("input", () => {
		const v = +fade.value;
		refs.fadeVal.textContent = String(Math.round(v * 100));
		act.onChange(layer.id, { fade: v });
	});
	fadeRow.append(aBtn, fade, bBtn, refs.fadeVal);
	nextBox.append(fadeRow);
	body.append(nextBox);

	const blendRow = elt("div", "blend-row");
	const select = document.createElement("select");
	select.className = "select-control";
	for (const [value, label] of [
		["screen", "Screen blend"],
		["lighter", "Luminous blend"],
		["source-over", "Normal blend"],
		["soft-light", "Soft light"],
		["overlay", "Overlay blend"],
	]) {
		const item = document.createElement("option");
		item.value = value;
		item.textContent = label;
		select.append(item);
	}
	select.value = layer.blend;
	select.addEventListener("change", () => act.onChange(layer.id, { blend: select.value }));
	const editBtn = elt("button", "edit-button");
	editBtn.type = "button";
	editBtn.innerHTML = ICONS.edit + "<span>Edit alpha</span>";
	editBtn.addEventListener("click", () => act.onEdit(layer.id, layer.fade < 0.5 ? "a" : "b"));
	blendRow.append(select, editBtn);
	body.append(blendRow);

	const hint = elt("div", "card-hint");
	hint.innerHTML = ICONS.arrow + "<span>Drag the vector. Distance from center is speed.</span>";
	body.append(hint);

	root.append(body);
}

function rangeRow(o) {
	const wrap = elt("label", "rg");
	const head = elt("span", "rg-head");
	head.append(elt("span", "rg-label", o.label));
	const val = elt("span", "rg-val", o.display(o.value));
	head.append(val);
	const input = document.createElement("input");
	input.className = "range";
	input.type = "range";
	input.min = o.min;
	input.max = o.max;
	input.step = o.step;
	input.value = o.value;
	input.addEventListener("input", () => {
		const v = +input.value;
		val.textContent = o.display(v);
		o.onChange(v);
	});
	wrap.append(head, input);
	return wrap;
}

function buildPad(layer) {
	const box = elt("div", "vector-pad");
	box.title = "Drag to set direction and speed";
	const svg = svgEl("svg", { viewBox: "0 0 82 82" });
	svg.append(
		svgEl("circle", { cx: 41, cy: 41, r: 30, class: "pad-ring", "stroke-dasharray": "2 3" }),
		svgEl("circle", { cx: 41, cy: 41, r: 19, class: "pad-ring inner" }),
		svgEl("path", { d: "M41 7v8M41 67v8M7 41h8M67 41h8", class: "pad-ticks" }),
	);
	const line = svgEl("line", { x1: 41, y1: 41, class: "pad-line" });
	const poly = svgEl("polygon", { class: "pad-head" });
	const tip = svgEl("circle", { r: 1.8, class: "pad-tip" });
	const center = svgEl("circle", { cx: 41, cy: 41, r: 2, class: "pad-center" });
	svg.append(line, poly, tip, center);
	box.append(svg);

	let dragging = false;
	const update = (e) => {
		const r = box.getBoundingClientRect();
		if (!r.width) return;
		const x = e.clientX - r.left - r.width / 2;
		const y = e.clientY - r.top - r.height / 2;
		const radius = r.width * 0.36;
		const distance = Math.min(radius, Math.hypot(x, y));
		const angle = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
		controls.act.onChange(layer.id, { angle, speed: clamp(distance / radius) * MAX_SPEED });
	};
	box.addEventListener("pointerdown", (e) => {
		box.setPointerCapture(e.pointerId);
		dragging = true;
		update(e);
	});
	box.addEventListener("pointermove", (e) => {
		if (dragging) update(e);
	});
	const up = (e) => {
		if (!dragging) return;
		dragging = false;
		try {
			box.releasePointerCapture(e.pointerId);
		} catch {
			// pointer already released
		}
	};
	box.addEventListener("pointerup", up);
	box.addEventListener("pointercancel", () => (dragging = false));

	const refresh = () => {
		const radians = (layer.angle * Math.PI) / 180;
		const length = 9 + (layer.speed / MAX_SPEED) * 22;
		const x2 = 41 + Math.cos(radians) * length;
		const y2 = 41 + Math.sin(radians) * length;
		const backX = x2 - Math.cos(radians) * 6;
		const backY = y2 - Math.sin(radians) * 6;
		const wingX = -Math.sin(radians) * 3;
		const wingY = Math.cos(radians) * 3;
		line.setAttribute("x2", x2);
		line.setAttribute("y2", y2);
		poly.setAttribute("points", `${x2},${y2} ${backX + wingX},${backY + wingY} ${backX - wingX},${backY - wingY}`);
		tip.setAttribute("cx", x2);
		tip.setAttribute("cy", y2);
	};
	refresh();
	return { el: box, refresh };
}

function drawThumb(refs, layer) {
	const c = refs.thumbCtx;
	c.clearRect(0, 0, 44, 44);
	c.globalAlpha = 1;
	c.drawImage(layer.a, 0, 0, 44, 44);
	if (layer.fade > 0) {
		c.globalAlpha = layer.fade;
		c.drawImage(layer.b, 0, 0, 44, 44);
	}
	c.globalAlpha = 1;
}

// In-place tier: numbers, dots, arrows, thumbs — no DOM rebuilds here.
function updateCards(scene, matches) {
	for (let i = 0; i < controls.refs.length; i++) {
		const layer = scene.layers[i];
		const r = controls.refs[i];
		if (!layer || !r) continue;
		const m = matches[i] ?? 0;
		r.dot.style.opacity = 0.3 + m * 0.7;
		r.dot.style.boxShadow = m > 0.5 ? "0 0 8px " + layer.color : "none";
		r.meta.textContent = `${pad3(layer.angle)}° / ${layer.speed.toFixed(2)} flow`;
		drawThumb(r, layer);
		if (r.pad) r.pad.refresh();
		if (r.fadeVal) r.fadeVal.textContent = String(Math.round(layer.fade * 100));
	}
}

if (typeof module !== "undefined")
	module.exports = { initCards, buildCards, updateCards };
