// owns: panel widget builders — slider, pick, seg, swatch, button, check, group
// edit for: widget markup and behaviour

function elt(tag, cls, text) {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text !== undefined) n.textContent = text;
	return n;
}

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
	const setDisabled = (off) => {
		input.disabled = Boolean(off);
		wrap.classList.toggle("is-disabled", Boolean(off));
	};
	wrap.append(input, val);
	return { el: wrap, input, fmt, setDisabled };
}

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

function setPickOptions(pick, options) {
	pick.select.innerHTML = "";
	for (const opt of options) {
		const item = document.createElement("option");
		item.value = typeof opt === "object" ? opt.value : opt;
		item.textContent = typeof opt === "object" ? opt.label : opt;
		pick.select.append(item);
	}
}

function makePick(o) {
	const wrap = elt("label", "row");
	wrap.append(elt("span", "row-label", o.label));
	const select = document.createElement("select");
	select.className = "pick";
	const pick = { el: wrap, select };
	setPickOptions(pick, o.options);
	select.value = o.value;
	select.addEventListener("change", () => o.onChange(select.value));
	wrap.append(select);
	return pick;
}

function makeSeg(o) {
	const box = elt("div", "seg");
	const btns = new Map();
	for (const opt of o.options) {
		const val = typeof opt === "object" ? opt.value : opt;
		const txt = typeof opt === "object" ? opt.label : opt;
		const b = elt("button", null, txt);
		b.type = "button";
		if (typeof opt === "object" && opt.title) b.title = opt.title;
		b.addEventListener("click", () => o.onChange(val));
		box.append(b);
		btns.set(val, b);
	}
	const refresh = () => {
		const cur = o.get();
		for (const [val, b] of btns) b.classList.toggle("on", val === cur);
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
	if (o.title) b.title = o.title;
	b.addEventListener("click", o.onClick);
	return b;
}

function makeCheck(o) {
	const wrap = elt("label", "check-row");
	if (o.title) wrap.title = o.title;
	const input = document.createElement("input");
	input.type = "checkbox";
	input.checked = Boolean(o.checked);
	input.addEventListener("change", () => o.onChange(input.checked));
	wrap.append(input, elt("span", null, o.label));
	return { el: wrap, input };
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
	module.exports = { elt, makeSlider, makeRange, makePick, setPickOptions, makeSeg, makeSwatch, makeBtn, makeCheck, makeGroup };
