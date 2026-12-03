// owns: texture editor modal — brush painting, undo, noise generation, A/B drafts
// edit for: editor behaviour, brush, generator bindings

const editor = {
	host: null,
	act: null, // { apply(id, a, b, noise), closed() }
	open: false,
	layer: null,
	slot: "a",
	drafts: null,
	history: { a: [], b: [] },
	settings: null,
	tool: "paint",
	color: "#a7d8ce",
	brushSize: 34,
	softness: 0.45,
	flow: 0.72,
	revision: 0,
	drawing: false,
	last: null,
	stamp: null,
	rng: {}, // bound static ranges
};

const KIND_INFO = {
	white: "Equal energy at every frequency",
	pink: "Soft, balanced octave falloff",
	brown: "Deep low-frequency drift",
	blue: "High-frequency, airy grain",
	violet: "Sharp differentiated grain",
	value: "Smooth periodic cloudy noise",
	ridged: "Folded, topographic contours",
};

function initEditor(act) {
	editor.act = act;
	editor.host = $("ed-modal");

	$("ed-close").addEventListener("click", requestEditorClose);
	$("ed-cancel").addEventListener("click", requestEditorClose);
	editor.host.addEventListener("mousedown", (e) => {
		if (e.target === e.currentTarget) requestEditorClose();
	});
	$("ed-apply").addEventListener("click", () => {
		edSaveCurrent();
		if (!editor.drafts) return;
		editor.act.apply(editor.layer.id, copyCanvas(editor.drafts.a), copyCanvas(editor.drafts.b), editor.settings);
	});

	$("ed-slot-a").addEventListener("click", () => edSwitchSlot("a"));
	$("ed-slot-b").addEventListener("click", () => edSwitchSlot("b"));
	$("ed-undo").addEventListener("click", edUndo);
	$("ed-clear").addEventListener("click", () => {
		edPushHistory();
		$("ed-canvas").getContext("2d").clearRect(0, 0, TILE_SIZE, TILE_SIZE);
		edSaveCurrent();
		edDrawMini();
	});

	$("ed-tool-paint").addEventListener("click", () => edSetTool("paint"));
	$("ed-tool-hole").addEventListener("click", () => edSetTool("hole"));
	$("ed-color").addEventListener("input", () => (editor.color = $("ed-color").value));

	editor.rng.flow = bindEdRange("ed-flow", "ed-flow-v", (v) => Math.round(v * 100) + "%", (v) => (editor.flow = v));
	editor.rng.size = bindEdRange("ed-size", "ed-size-v", (v) => v + "px", (v) => (editor.brushSize = v));
	editor.rng.soft = bindEdRange("ed-soft", "ed-soft-v", (v) => Math.round(v * 100) + "%", (v) => (editor.softness = v));
	editor.rng.scale = bindEdRange("ed-scale", "ed-scale-v", (v) => v.toFixed(1), (v) => (editor.settings.scale = v));
	editor.rng.detail = bindEdRange("ed-detail", "ed-detail-v", (v) => String(v), (v) => (editor.settings.detail = v));
	editor.rng.contrast = bindEdRange("ed-contrast", "ed-contrast-v", (v) => Math.round(v * 100) + "%", (v) => (editor.settings.contrast = v));
	editor.rng.holes = bindEdRange("ed-holes", "ed-holes-v", (v) => Math.round(v * 100) + "%", (v) => (editor.settings.holes = v));
	editor.rng.hsoft = bindEdRange("ed-hsoft", "ed-hsoft-v", (v) => v.toFixed(3), (v) => (editor.settings.softness = v));

	$("ed-kind").addEventListener("change", () => {
		editor.settings.kind = $("ed-kind").value;
		$("ed-kind-info").textContent = KIND_INFO[editor.settings.kind];
	});
	$("ed-mode-mono").addEventListener("click", () => edSetColorMode("mono"));
	$("ed-mode-rgb").addEventListener("click", () => edSetColorMode("rgb"));
	$("ed-generate").addEventListener("click", edGenerate);

	bindEditorCanvas();
	window.addEventListener("keydown", (e) => {
		if (!editor.open) return;
		if (e.key === "Escape") requestEditorClose();
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
			e.preventDefault();
			edUndo();
		}
	});
}

function bindEditorCanvas() {
	const canvas = $("ed-canvas");
	canvas.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		canvas.setPointerCapture(e.pointerId);
		edPushHistory();
		editor.drawing = true;
		editor.last = null;
		edStrokeTo(edPointFromEvent(e));
	});
	canvas.addEventListener("pointermove", (e) => {
		if (editor.drawing) edStrokeTo(edPointFromEvent(e));
	});
	const up = (e) => {
		if (!editor.drawing) return;
		editor.drawing = false;
		editor.last = null;
		try {
			canvas.releasePointerCapture(e.pointerId);
		} catch {
			// pointer already released
		}
		edSaveCurrent();
		edDrawMini();
	};
	canvas.addEventListener("pointerup", up);
	canvas.addEventListener("pointercancel", up);
}

// Binds one static range + readout pair. Returns { set(v) } for refreshes.
function bindEdRange(id, valId, fmt, onInput) {
	const input = $(id);
	const val = $(valId);
	const f = () => (val.textContent = fmt(+input.value));
	f();
	input.addEventListener("input", () => {
		f();
		onInput(+input.value);
	});
	return {
		set: (v) => {
			input.value = v;
			f();
		},
	};
}

function openEditor(layer, slot) {
	editor.layer = layer;
	editor.drafts = { a: copyCanvas(layer.a), b: copyCanvas(layer.b) };
	editor.history = { a: [], b: [] };
	editor.slot = slot;
	editor.settings = Object.assign({}, layer.noise);
	editor.color = layer.color;
	editor.revision++;
	editor.open = true;
	editor.host.hidden = false;
	edRefreshAll();
}

function closeEditor() {
	editor.open = false;
	editor.host.hidden = true;
}

function requestEditorClose() {
	if (!editor.open) return;
	closeEditor();
	editor.act.closed();
}

function edSetTool(tool) {
	editor.tool = tool;
	$("ed-tool-paint").classList.toggle("active", tool === "paint");
	$("ed-tool-hole").classList.toggle("active", tool === "hole");
}

function edSetColorMode(mode) {
	editor.settings.colorMode = mode;
	$("ed-mode-mono").classList.toggle("on", mode === "mono");
	$("ed-mode-rgb").classList.toggle("on", mode === "rgb");
}

function edRefreshAll() {
	$("ed-name").textContent = editor.layer.name;
	$("ed-slot").textContent = "texture " + editor.slot.toUpperCase();
	$("ed-slot-a").classList.toggle("on", editor.slot === "a");
	$("ed-slot-b").classList.toggle("on", editor.slot === "b");
	edSetTool(editor.tool);
	$("ed-color").value = editor.color;
	editor.rng.flow.set(editor.flow);
	editor.rng.size.set(editor.brushSize);
	editor.rng.soft.set(editor.softness);
	$("ed-kind").value = editor.settings.kind;
	$("ed-kind-info").textContent = KIND_INFO[editor.settings.kind];
	edSetColorMode(editor.settings.colorMode);
	editor.rng.scale.set(editor.settings.scale);
	editor.rng.detail.set(editor.settings.detail);
	editor.rng.contrast.set(editor.settings.contrast);
	editor.rng.holes.set(editor.settings.holes);
	editor.rng.hsoft.set(editor.settings.softness);
	$("ed-gen-label").textContent = "Generate into " + editor.slot.toUpperCase();
	$("ed-rev").textContent = "rev " + String(editor.revision).padStart(2, "0");
	edDrawDraft(editor.slot);
}

function edSaveCurrent() {
	const draft = editor.drafts && editor.drafts[editor.slot];
	if (!draft) return;
	const ctx = draft.getContext("2d");
	ctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
	ctx.drawImage($("ed-canvas"), 0, 0);
}

function edPushHistory() {
	const stack = editor.history[editor.slot];
	stack.push($("ed-canvas").getContext("2d").getImageData(0, 0, TILE_SIZE, TILE_SIZE));
	if (stack.length > 14) stack.shift();
}

function edUndo() {
	const stack = editor.history[editor.slot];
	if (!stack.length) return;
	$("ed-canvas").getContext("2d").putImageData(stack.pop(), 0, 0);
	edSaveCurrent();
	edDrawMini();
}

function edSwitchSlot(next) {
	if (next === editor.slot) return;
	edSaveCurrent();
	editor.slot = next;
	edRefreshAll();
}

function edDrawDraft(which) {
	const canvas = $("ed-canvas");
	const ctx = canvas.getContext("2d");
	ctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
	ctx.drawImage(editor.drafts[which], 0, 0);
	edDrawMini();
}

function edDrawMini() {
	const mini = $("ed-mini").getContext("2d");
	mini.clearRect(0, 0, 144, 144);
	for (let y = 0; y < 3; y++) {
		for (let x = 0; x < 3; x++) mini.drawImage(editor.drafts[editor.slot], x * 48, y * 48, 48, 48);
	}
}

function edPointFromEvent(e) {
	const r = $("ed-canvas").getBoundingClientRect();
	return {
		x: ((e.clientX - r.left) * TILE_SIZE) / r.width,
		y: ((e.clientY - r.top) * TILE_SIZE) / r.height,
	};
}

function edStamp(x, y) {
	const c = $("ed-canvas").getContext("2d");
	const diameter = Math.max(2, editor.brushSize);
	const s = Math.ceil(diameter + 2);
	// One reusable stamp canvas; rebuilt only when the brush size changes.
	if (!editor.stamp || editor.stamp.width !== s) {
		editor.stamp = document.createElement("canvas");
		editor.stamp.width = editor.stamp.height = s;
	}
	const sc = editor.stamp;
	const sctx = sc.getContext("2d");
	const center = s / 2;
	const hardStop = Math.max(0, Math.min(0.98, 1 - editor.softness));
	sctx.clearRect(0, 0, s, s);
	const gradient = sctx.createRadialGradient(center, center, 0, center, center, center);
	if (editor.tool === "paint") {
		const n = parseInt(editor.color.slice(1), 16) || 0;
		const rgb = ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255);
		gradient.addColorStop(0, `rgba(${rgb},${editor.flow})`);
		gradient.addColorStop(hardStop, `rgba(${rgb},${editor.flow})`);
		gradient.addColorStop(1, `rgba(${rgb},0)`);
	} else {
		gradient.addColorStop(0, `rgba(0,0,0,${editor.flow})`);
		gradient.addColorStop(hardStop, `rgba(0,0,0,${editor.flow})`);
		gradient.addColorStop(1, "rgba(0,0,0,0)");
	}
	sctx.fillStyle = gradient;
	sctx.fillRect(0, 0, s, s);
	c.globalCompositeOperation = editor.tool === "paint" ? "source-over" : "destination-out";
	const px = x - center;
	const py = y - center;
	for (const oy of [-TILE_SIZE, 0, TILE_SIZE]) {
		for (const ox of [-TILE_SIZE, 0, TILE_SIZE]) c.drawImage(sc, px + ox, py + oy);
	}
	c.globalCompositeOperation = "source-over";
}

function edStrokeTo(p) {
	const last = editor.last;
	if (!last) edStamp(p.x, p.y);
	else {
		const distance = Math.hypot(p.x - last.x, p.y - last.y);
		const steps = Math.max(1, Math.ceil(distance / Math.max(2, editor.brushSize * 0.16)));
		for (let i = 1; i <= steps; i++) edStamp(last.x + ((p.x - last.x) * i) / steps, last.y + ((p.y - last.y) * i) / steps);
	}
	editor.last = p;
}

function edGenerate() {
	edPushHistory();
	generateTexture(editor.settings, editor.color, Math.floor(Math.random() * 1e9), editor.drafts[editor.slot]);
	edDrawDraft(editor.slot);
	edSaveCurrent();
	editor.revision++;
	$("ed-rev").textContent = "rev " + String(editor.revision).padStart(2, "0");
}

if (typeof module !== "undefined")
	module.exports = { initEditor, openEditor, closeEditor };
