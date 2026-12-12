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
	const cpu = createRenderer(canvas);
	app.replaceRenderer(cpu);
	rendererLabel(cpu);
	if (app.mode === "scene3d") app.setMode("playground");
	app.applyViewCamera(app.viewKey());
	app.syncUi();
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
	initViewSwitch($("view-switch"));
	$("btn-match").addEventListener("click", () => {
		app.setMode(app.mode === "match" ? "playground" : "match");
	});
	$("btn-camera").addEventListener("click", () => app.toggleControls("camera"));
	$("btn-hide").addEventListener("click", () => app.toggleUi(false));
	$("hud-show").addEventListener("click", () => app.toggleUi(true));

	const canv = $("canv");
	const drag = { down: false, button: 0, x: 0, y: 0, travel: 0, pointers: new Map() };
	const pointer = { x: NaN, y: NaN };
	const resetPointer = () => { pointer.x = pointer.y = NaN; };
	const norm = (e) => {
		const r = canv.getBoundingClientRect();
		if (!r.width || !r.height) return null;
		return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
	};
	canv.addEventListener("pointerdown", (e) => {
		if (app.mode !== "scene3d") return;
		drag.pointers.set(e.pointerId, [e.clientX, e.clientY]);
		if (drag.pointers.size === 1) {
			drag.down = true; drag.button = e.button; drag.x = e.clientX; drag.y = e.clientY; drag.travel = 0;
			canv.setPointerCapture(e.pointerId);
		}
	});
	canv.addEventListener("pointermove", (e) => {
		const p = norm(e);
		if (!p) return;
		const dx = Number.isFinite(pointer.x) ? e.clientX - pointer.x : 0;
		const dy = Number.isFinite(pointer.y) ? e.clientY - pointer.y : 0;
		pointer.x = e.clientX; pointer.y = e.clientY;
		if (app.mode === "playground" || app.mode === "scene3d") {
			const gesture = !drag.down && (e.shiftKey || e.ctrlKey) ? cursorLightGesture(dx, dy, e.shiftKey, e.ctrlKey, app.world.layers.length) : '';
			if (gesture) {
				if (gesture === 'depth') cursorLight.x = p[0];
				return;
			}
		}
		if (app.mode === "scene3d") {
			app.cameraPointer(p[0], p[1]);
			if (!drag.down || !drag.pointers.has(e.pointerId)) return;
			drag.pointers.set(e.pointerId, [e.clientX, e.clientY]);
			if (drag.pointers.size === 2) {
				const pts = [...drag.pointers.values()];
				const mid = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
				const dist = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
				if (drag.pinch) app.cameraDolly(drag.pinch / Math.max(1, dist));
				drag.pinch = dist; drag.x = mid[0]; drag.y = mid[1];
				return;
			}
			const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
			drag.travel += Math.abs(dx) + Math.abs(dy);
			drag.x = e.clientX; drag.y = e.clientY;
			if (drag.button === 2 || drag.button === 1 || e.shiftKey) app.cameraPan(dx, dy);
			else app.cameraOrbit(dx, dy);
			return;
		}
		if (app.mode !== "playground") return;
		cursorLight.x = p[0];
		cursorLight.y = p[1];
	});
	const endDrag = (e) => {
		if (app.mode !== "scene3d") return;
		const wasSingle = drag.pointers.size === 1 && drag.pointers.has(e.pointerId);
		drag.pointers.delete(e.pointerId);
		if (drag.pointers.size < 2) drag.pinch = 0;
		if (!wasSingle) { drag.down = drag.pointers.size > 0; return; }
		drag.down = false;
		if (drag.travel < 4 && drag.button === 0 && !e.shiftKey) {
			const p = norm(e);
			if (p) app.cameraSpawn(p[0], p[1]);
		}
	};
	canv.addEventListener("pointerup", endDrag);
	canv.addEventListener("pointercancel", endDrag);
	canv.addEventListener("pointerleave", resetPointer);
	window.addEventListener("blur", () => { resetPointer(); rememberKeptLightSettings(app.world); });
	canv.addEventListener("contextmenu", (e) => { if (app.mode === "scene3d" && drag.down) e.preventDefault(); });
	canv.addEventListener("click", (e) => {
		if (app.mode !== "playground") return;
		const p = norm(e);
		if (!p) return;
		app.lightSpawnAt(p[0], p[1]);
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
