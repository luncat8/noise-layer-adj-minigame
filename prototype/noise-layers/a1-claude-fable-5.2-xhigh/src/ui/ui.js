// owns: panel widget builders — slider, pick, seg, swatch, button, group
// edit for: widget markup and behaviour

function elt(tag, cls, text) {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text !== undefined) n.textContent = text;
	return n;
}

// o: { label, min, max, step, value, show(v), onInput(v) }
// `show` formats the readout; rows without a readout use makeRange.
function makeSlider(o) {
	const wrap = elt("label", "row");
	wrap.append(elt("span", "row-label", o.label));
	const input = document.createElement("input");
	input.type = "range";
	input.min = o.min ?? 0;
	input.max = o.max ?? 1;
	input.step = o.step ?? 0.01;
	input.value = o.value;
	const val = elt("span", "row-val");
	const fmt = () => {
		val.textContent = o.show ? o.show(+input.value) : (+input.value).toFixed(input.step >= 1 ? 0 : 2);
	};
	fmt();
	input.addEventListener("input", () => {
		fmt();
		o.onInput(+input.value);
	});
	wrap.append(input, val);
	return { el: wrap, input };
}

// Bare range for rows that carry no readout (layer opacity/scale).
function makeRange(o) {
	const input = document.createElement("input");
	input.type = "range";
	input.min = o.min;
	input.max = o.max;
	input.step = o.step;
	input.value = o.value;
	input.addEventListener("input", () => o.onInput(+input.value));
	return input;
}

// o: { label, options, value, onChange(v) }
function makePick(o) {
	const wrap = elt("label", "row");
	wrap.append(elt("span", "row-label", o.label));
	const select = document.createElement("select");
	select.className = "pick";
	for (const opt of o.options) {
		const item = document.createElement("option");
		item.value = opt;
		item.textContent = opt;
		select.append(item);
	}
	select.value = o.value;
	select.addEventListener("change", () => o.onChange(select.value));
	wrap.append(select);
	return { el: wrap, select };
}

// o: { options, get(), onChange(v) } — refresh() re-applies the active class.
function makeSeg(o) {
	const box = elt("div", "seg");
	const btns = new Map();
	for (const opt of o.options) {
		const b = elt("button", null, opt);
		b.type = "button";
		b.addEventListener("click", () => o.onChange(opt));
		box.append(b);
		btns.set(opt, b);
	}
	const refresh = () => {
		const cur = o.get();
		for (const [opt, b] of btns) b.classList.toggle("on", opt === cur);
	};
	refresh();
	return { el: box, refresh };
}

function makeSwatch(o) {
	const input = document.createElement("input");
	input.type = "color";
	input.className = "swatch";
	input.title = o.title;
	input.value = o.value;
	input.addEventListener("input", () => o.onChange(input.value));
	return input;
}

function makeBtn(o) {
	const b = elt("button", "pbtn", o.text);
	b.type = "button";
	b.title = o.title;
	b.addEventListener("click", o.onClick);
	return b;
}

function makeGroup(title) {
	const d = elt("details", "grp");
	d.open = true;
	const summary = elt("summary");
	const label = elt("span", null, title);
	const arrow = elt("span", "grp-arrow", "›");
	summary.append(label, arrow);
	const body = elt("div", "grp-body");
	d.append(summary, body);
	return { el: d, body, label };
}

if (typeof module !== "undefined")
	module.exports = { elt, makeSlider, makeRange, makePick, makeSeg, makeSwatch, makeBtn, makeGroup };
