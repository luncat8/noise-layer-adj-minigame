// owns: root refs, renderer selection, event and host wiring, boot tail
// edit for: wiring, boot order and canvas/keyboard input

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
	wireCanvasInput(canvas);
	const cpu = createRenderer(canvas);
	app.replaceRenderer(cpu);
	rendererLabel(cpu);
	if (app.mode === "scene3d") app.setMode("playground");
	app.applyViewCamera(app.viewKey());
	app.syncUi();
	app.setStatus("WebGPU device lost; switched to CPU.", true);
}

const canvasInput = { x: NaN, y: NaN, pointers: new Map(), tap: false };

function resetCanvasHover() {
	canvasInput.x = canvasInput.y = NaN;
}

function cancelCanvasInput() {
	canvasInput.pointers.clear();
	canvasInput.tap = false;
	resetCanvasHover();
}

function wireCanvasInput(canv) {
	cancelCanvasInput();
	const pointers = canvasInput.pointers;
	let button, travel;
	const norm = (e) => {
		const w = canv.clientWidth, h = canv.clientHeight;
		if (!w || !h) return null;
		// Match the renderer's content area, excluding the mobile stage's bottom border.
		const r = canv.getBoundingClientRect();
		return [(e.clientX - r.left) / w, (e.clientY - r.top) / h];
	};
	canv.addEventListener("pointerdown", (e) => {
		if (app.mode === "match") return;
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		canv.setPointerCapture(e.pointerId);
		canvasInput.tap = pointers.size === 1 && e.button === 0 && !e.shiftKey;
		if (pointers.size === 1) { button = e.button; travel = 0; }
	});
	const moveCamera = (point, dx, dy, shift) => {
		// Per-finger deltas keep the surviving finger anchored when a pinch ends.
		if (pointers.size === 2) {
			const [a, b] = pointers.values();
			const other = point === a ? b : a;
			const x = point.x - other.x, y = point.y - other.y;
			const factor = Math.max(1, Math.hypot(x - dx, y - dy)) / Math.max(1, Math.hypot(x, y));
			app.cameraDolly(factor, dx / 2, dy / 2);
			return;
		}
		if (pointers.size !== 1) return;
		if (button === 2 || button === 1 || shift) app.cameraPan(dx, dy);
		else app.cameraOrbit(dx, dy);
	};
	canv.addEventListener("pointermove", (e) => {
		if (app.mode === "match") return;
		const point = pointers.get(e.pointerId);
		if (!point && (pointers.size || e.buttons)) return;
		const prev = point || canvasInput;
		const dx = Number.isFinite(prev.x) ? e.clientX - prev.x : 0;
		const dy = Number.isFinite(prev.y) ? e.clientY - prev.y : 0;
		canvasInput.x = e.clientX; canvasInput.y = e.clientY;
		if (point) {
			point.x = e.clientX; point.y = e.clientY;
			travel += Math.abs(dx) + Math.abs(dy);
			if ((dx || dy) && (e.ctrlKey || e.shiftKey)) canvasInput.tap = false;
			if (app.mode === "scene3d") return moveCamera(point, dx, dy, e.shiftKey);
			if (pointers.size > 1) return;
		}
		const z = cursorLight.z;
		const gesture = cursorLightGesture(dx, dy, e.shiftKey, e.ctrlKey, app.world.layers.length);
		if (gesture === 'size-brightness') return;
		const p = norm(e);
		if (!p) return;
		if (app.mode === "scene3d") {
			app.cameraPointer(p[0], p[1], gesture === 'depth' ? z : undefined);
			return;
		}
		cursorLight.x = p[0];
		if (gesture !== 'depth') cursorLight.y = p[1];
	});
	const endDrag = (e) => {
		const point = pointers.get(e.pointerId);
		if (!point) return;
		pointers.delete(e.pointerId);
		travel += Math.abs(e.clientX - point.x) + Math.abs(e.clientY - point.y);
		if (e.type !== "pointerup" || travel >= 4 || e.shiftKey) canvasInput.tap = false;
		if (e.type !== "pointerup") resetCanvasHover();
	};
	canv.addEventListener("pointerup", endDrag);
	canv.addEventListener("pointercancel", endDrag);
	canv.addEventListener("lostpointercapture", endDrag);
	canv.addEventListener("pointerleave", resetCanvasHover);
	canv.addEventListener("contextmenu", (e) => { if (app.mode === "scene3d" && pointers.size && button === 2) e.preventDefault(); });
	canv.addEventListener("click", (e) => {
		// A browser can send a click even after a long Ctrl-drag. Non-pointer clicks have no travel.
		if (app.mode === "match" || (e.detail && !canvasInput.tap)) return;
		canvasInput.tap = false;
		const p = norm(e);
		if (!p) return;
		if (app.mode === "scene3d") app.cameraSpawn(p[0], p[1]);
		else app.lightSpawnAt(p[0], p[1]);
	});
	canv.addEventListener("wheel", (e) => {
		e.preventDefault();
		const unit = e.deltaMode === 1 ? 3 : e.deltaMode === 2 ? 16 : 100;
		if (app.mode === "scene3d") {
			if (e.ctrlKey) app.cameraDolly(Math.exp(e.deltaY / unit * 0.14));
			else app.lightWheel(e.deltaY / unit, e.shiftKey);
			return;
		}
		if (app.mode !== "playground") return;
		app.lightWheel(e.deltaY / unit, e.shiftKey);
	}, { passive: false });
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
	$("btn-quick-access").addEventListener("click", () => app.toggleQuickAccess());
	initViewSwitch($("view-switch"));
	$("btn-match").addEventListener("click", () => {
		app.setMode(app.mode === "match" ? "playground" : "match");
	});
	$("btn-camera").addEventListener("click", () => app.toggleControls("camera"));
	$("btn-hide").addEventListener("click", () => app.toggleUi(false));
	$("hud-show").addEventListener("click", () => app.toggleUi(true));

	wireCanvasInput($("canv"));
	window.addEventListener("blur", () => { cancelCanvasInput(); rememberKeptLightSettings(app.world); });
	window.addEventListener("keyup", (e) => {
		if (e.key === 'Shift' || e.key === 'Control') rememberKeptLightSettings(app.world);
	});
	window.addEventListener("keydown", (e) => {
		const t = e.target;
		if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
		if (e.key === "h" || e.key === "H") app.toggleUi();
		else if ((e.key === "r" || e.key === "R") && app.mode === "scene3d") app.cameraReset();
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
	initCameraControls($("camera-panel"), () => app.toggleControls(app.controls));
	initQuickAccess($("quick-access"));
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
	initParameterCopy({
		copyButton: $("btn-copy-params"),
		checkpointButton: $("btn-param-checkpoint"),
		changedButton: $("btn-copy-changed"),
		beforeCapture: () => {
			flushPendingSync();
			app.flushPendingWork();
		},
		capture: () => {
			const world = app.world;
			return buildGuiParameterSnapshot({
				mode: app.mode,
				selectedLayer: app.sel,
				world,
				paletteName: world && PALETTES[world.pal] ? PALETTES[world.pal].name : undefined,
				cursorLight,
				lightPreset: lightPresetState.selected,
				keepLighting: lightKeepState.enabled,
				brush: panel.brush,
				match: matchScene,
				matchControls: captureMatchControls(),
				camera: app.camera,
				cameraOptions: app.cameraOptions,
			});
		},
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
	let renderer, lost = false, setupError = null, setup3D = null;
	const options = {
		onDisplayChange: () => { if (renderer && app.renderer === renderer) rendererLabel(renderer); },
		onSetupError: (error, stage) => {
			if (stage === "3d") { setup3D = error; console.warn("WebGPU 3D setup failed; 3D stays off.", error); return; }
			setupError = error;
		},
	};
	if (query.has("headroom")) options.headroom = query.get("headroom");
	if (query.has("exposure")) options.exposure = Number(query.get("exposure"));
	renderer = await createWgpuRenderer(candidate, () => {
		lost = true;
		if (renderer) rendererFallback(renderer);
	}, options);
	if (!renderer || lost) {
		if (renderer) renderer.dispose();
		wireAndStart(createRenderer(original), true);
		if (setupError) app.setStatus("WebGPU setup failed: " + (setupError.message || setupError) + " — using CPU.", true);
		return;
	}
	original.replaceWith(candidate);
	wireAndStart(renderer, false);
	if (setup3D) app.setStatus("3D unavailable: " + (setup3D.message || setup3D), true);
}

bootRenderer();
