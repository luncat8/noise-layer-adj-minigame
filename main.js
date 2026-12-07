// owns: root refs, renderer selection, event and host wiring, boot tail
// edit for: wiring, boot order, keyboard shortcuts

const $ = (id) => document.getElementById(id);

function rendererLabel(renderer) {
	const el = $("renderer-status");
	if (renderer.presentation === "cpu") el.textContent = "CPU · SDR";
	else el.textContent = (renderer.presentation === "hdr" ? "WebGPU · extended" : "WebGPU · SDR") + (renderer.displayHint ? " · HDR display hint" : " · no HDR display hint");
	el.title = "HDR display capability is only a hint. Use ?headroom=3&exposure=1 to set presentation.";
	refreshSceneFiles();
}

function rendererFallback(renderer) {
	if (app.renderer !== renderer) return;
	renderer.dispose();
	const previous = $("canv");
	const canvas = previous.cloneNode(false);
	previous.replaceWith(canvas);
	const cpu = createRenderer(canvas);
	app.replaceRenderer(cpu);
	rendererLabel(cpu);
	app.setStatus("WebGPU device lost; switched to CPU.", true);
}

function wireAndStart(renderer, fallback) {
	$("btn-new").addEventListener("click", () => {
		if (app.mode === "match") app.matchGenerate();
		else app.runBusy("Generating…", () => app.newScene());
	});
	$("btn-solve").addEventListener("click", () => app.solve());
	$("btn-realign").addEventListener("click", () => app.matchRealign());
	$("btn-pause").addEventListener("click", () => app.togglePause());
	$("btn-editor").addEventListener("click", () => app.toggleEditor());
	$("btn-scene").addEventListener("click", () => app.toggleControls("scene"));
	$("btn-light").addEventListener("click", () => app.toggleControls("light"));
	$("btn-quick-light").addEventListener("click", () => app.toggleQuickLight());
	$("btn-solid").addEventListener("click", () => {
		if (isWorldSolid(app.world)) { app.toggleSolid(false); return; }
		app.runBusy("Building solids…", () => app.toggleSolid(true));
	});
	$("mode-play").addEventListener("click", () => app.setMode("playground"));
	$("mode-match").addEventListener("click", () => app.setMode("match"));
	$("btn-hide").addEventListener("click", () => app.toggleUi(false));
	$("hud-show").addEventListener("click", () => app.toggleUi(true));

	const canv = $("canv");
	canv.addEventListener("click", (e) => {
		if (app.mode !== "playground") return;
		const r = canv.getBoundingClientRect();
		if (!r.width || !r.height) return;
		app.lightSpawnAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
	});
	canv.addEventListener("pointermove", (e) => {
		const r = canv.getBoundingClientRect();
		if (!r.width || !r.height) return;
		cursorLight.x = (e.clientX - r.left) / r.width;
		cursorLight.y = (e.clientY - r.top) / r.height;
	});
	canv.addEventListener("wheel", (e) => {
		e.preventDefault();
		if (app.mode !== "playground") return;
		const unit = e.deltaMode === 1 ? 3 : e.deltaMode === 2 ? 16 : 100;
		app.lightWheel(e.deltaY / unit, e.shiftKey);
	}, { passive: false });

	window.addEventListener("keydown", (e) => {
		const t = e.target;
		if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
		if (e.key === "h" || e.key === "H") app.toggleUi();
		else if (e.key === " " && (!t || t === document.body || t.id === "canv")) {
			e.preventDefault();
			app.togglePause();
		}
	});

	initPanelHost($("panel-box"), {
		select: (i) => app.selectLayer(i),
		close: () => app.toggleEditor(false),
	});
	initSceneControls({ scene: $("scene-panel"), light: $("light-panel") }, () => app.toggleControls(app.controls), (L) => app.renderer.surfaceStatus(L));
	initLightDock($("light-dock"));
	initCompass($("compass-box"), {
		select: (i) => app.selectLayer(i),
	});
	initMatchControls($("match-dial"), $("match-panel"), {
		setHidden: (v) => app.setMatchHidden(v),
		setSize: (n) => app.setMatchSize(n),
		realign: () => app.matchRealign(),
	});
	initLightPresets($("light-preset-select"));
	initPresets($("preset-select"), (msg, err) => app.setStatus(msg, err));
	initSceneFiles({
		saveBtn: $("btn-save"),
		openBtn: $("btn-open"),
		fileInput: $("png-input"),
		getCanvas: () => $("canv"),
		beforeCapture: flushPendingSync,
		onStatus: (msg, err) => app.setStatus(msg, err),
	});
	app.startLoop(renderer);
	app.newScene();
	app.syncPause();
	app.toggleUi(true);
	rendererLabel(renderer);
	if (fallback) app.setStatus("WebGPU unavailable; using CPU.", true);
}

async function bootRenderer() {
	const query = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
	const original = $("canv");
	if (query.get("renderer") === "cpu" || typeof navigator === "undefined" || !navigator.gpu || (typeof isSecureContext !== "undefined" && !isSecureContext)) {
		wireAndStart(createRenderer(original), query.get("renderer") === "wgpu");
		return;
	}
	const candidate = original.cloneNode(false);
	let renderer, lost = false;
	const options = { onDisplayChange: () => { if (renderer && app.renderer === renderer) rendererLabel(renderer); } };
	if (query.has("headroom")) options.headroom = query.get("headroom");
	if (query.has("exposure")) options.exposure = Number(query.get("exposure"));
	renderer = await createWgpuRenderer(candidate, () => {
		lost = true;
		if (renderer) rendererFallback(renderer);
	}, options);
	if (!renderer || lost) {
		if (renderer) renderer.dispose();
		wireAndStart(createRenderer(original), true);
		return;
	}
	original.replaceWith(candidate);
	wireAndStart(renderer, false);
}

bootRenderer();
