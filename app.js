// owns: session state, mode/UI/pause toggles, atomic scene swap, frame loop
// edit for: action flows, loop order, visibility toggles

const app = {
	world: null,
	renderer: null,
	mode: "playground",
	paused: false,
	sel: 0,
	edit: false,
	controls: null,
	ui: true,
	anim: 0,
	lastTime: 0,
	compassClock: 0,
	statusTimer: 0,
	camera: null,
	cameraOptions: { msaa: false, wireframe: false },
	pendingWork: null,
};

const selLayer = () => Math.min(app.sel, app.world.layers.length - 1);
const solidLayerMemory = new WeakMap();
const solidWorldMemory = new WeakMap();
const scene3dWorldMemory = new WeakMap();
const DEFAULT_SOLID_THICKNESS = 0.45;

function isWorldSolid(world) {
	return Boolean(world && world.layers.some((l) => l.visible && (l.material?.thickness ?? 0) > 0));
}

app.setStatus = function (msg, isError) {
	const el = $("hud-status");
	if (!el) return;
	if (app.statusTimer && typeof clearTimeout === "function") clearTimeout(app.statusTimer);
	app.statusTimer = 0;
	el.textContent = msg || "";
	el.dataset.error = String(Boolean(isError));
	el.hidden = !msg;
	if (msg && !isError && typeof setTimeout === "function") {
		app.statusTimer = setTimeout(() => {
			el.hidden = true;
			el.textContent = "";
		}, 4500);
	}
};

// Yields one paint frame so the busy badge renders before heavy CPU tile synthesis runs.
// Only the newest queued job survives: a second request (preset, new scene, solid) must
// not rebuild the model after the user already changed it, or a checkpoint taken in
// between captures stale values and Copy changed reports the wrong delta.
app.runBusy = function (label, work) {
	const el = $("hud-status");
	if (!el || typeof setTimeout !== "function") {
		work();
		return;
	}
	app.pendingWork = work;
	if (app.statusTimer && typeof clearTimeout === "function") clearTimeout(app.statusTimer);
	el.textContent = label;
	el.dataset.error = "false";
	el.dataset.busy = "true";
	el.hidden = false;
	requestAnimationFrame(() => {
		setTimeout(() => {
			const pending = app.pendingWork;
			if (!pending) return;
			app.pendingWork = null;
			el.dataset.busy = "false";
			el.hidden = true;
			el.textContent = "";
			pending();
		}, 0);
	});
};

app.flushPendingWork = function () {
	if (!app.pendingWork) return false;
	const pending = app.pendingWork;
	app.pendingWork = null;
	const el = $("hud-status");
	if (el) {
		el.dataset.busy = "false";
		el.hidden = true;
		el.textContent = "";
	}
	pending();
	return true;
};

app.newScene = function () {
	resetLightPreset();
	app.world = newScene(app.world);
	applyKeptLightSettings(app.world);
	app.sel = 0;
	resetLightOff();
	if (app.camera) app.camera.target[2] = app.world.layers.length * 0.5 * (app.world.lighting.depthScale ?? 0.2);
	$("preset-select").value = "";
	updateCompass(app.world, 0);
	if (app.edit && app.ui && app.mode === "playground") openPanel(app.world, 0);
	app.syncUi();
};

app.solve = function () {
	if (app.mode === "match") app.matchSolve();
	else solve(app.world);
};

app.selectLayer = function (i) {
	app.sel = i;
	updateCompass(app.world, selLayer());
	panelSelect(selLayer());
};

app.toggleEditor = function (force) {
	app.edit = force === undefined ? !app.edit : Boolean(force);
	if (app.edit) app.controls = null;
	app.syncUi();
	if (app.edit && app.mode === "playground") openPanel(app.world, selLayer());
};

app.toggleControls = function (key) {
	app.controls = app.controls === key ? null : key;
	if (app.controls) {
		app.edit = false;
		closePanel();
	}
	app.syncUi();
};

app.toggleQuickLight = function () {
	toggleLightDock();
	app.syncUi();
};

app.syncSolidButton = function () {
	const b = $("btn-solid");
	if (!b) return;
	const match = app.mode === "match";
	const on = !match && isWorldSolid(app.world);
	b.hidden = match;
	b.classList.toggle("on", on);
	b.setAttribute("aria-pressed", String(on));
};

app.toggleSolid = function (force) {
	const w = app.world;
	if (!w || app.mode === "match") return false;
	const visible = w.layers.filter((l) => l.visible);
	const enable = force === undefined ? !isWorldSolid(w) : Boolean(force);
	if (enable) {
		if (!visible.length) {
			app.setStatus("No visible layers to turn solid.", true);
			return false;
		}
		for (const l of visible) {
			const m = l.material || (l.material = defaultMaterial());
			if ((m.thickness ?? 0) > 0) continue;
			const saved = solidLayerMemory.get(l);
			if (saved && saved.thickness > 0) {
				m.thickness = saved.thickness;
				m.edge = saved.edge;
				m.edgeWidth = saved.edgeWidth;
			} else {
				m.thickness = DEFAULT_SOLID_THICKNESS;
				if ((m.edge ?? "flat") === "flat") m.edge = "rounded";
				if (!(m.edgeWidth > 0)) m.edgeWidth = DEFAULT_EDGE_WIDTH;
			}
		}
		const hadSurface = w.lighting.mode === "surface";
		const dark = !w.lights.length && !w.lighting.background && !w.lighting.deep && !cursorLight.on && !(w.lighting.ambient > 0);
		if (!hadSurface || dark) {
			solidWorldMemory.set(w, { lighting: prepareLighting(w.lighting), lights: captureLights(w), cursorOn: cursorLight.on });
			w.lighting.mode = "surface";
			if (dark) {
				w.lighting.ambient = 0.12;
				w.lighting.depthScale = 0.12;
				w.lighting.softness = 0.25;
				spawnLight(w, 0.38, 0.36, 0, 0.75, [1, 0.84, 0.65], 0.35);
			}
			rememberKeptLightSettings(w);
		}
		resetLightOff();
		app.syncUi();
		if (typeof syncMaterial === "function") syncMaterial();
		app.renderNow();
		app.setStatus("Solid layers on. Tune Thickness and Edge in Editor or Quick light.", false);
		return true;
	}
	for (const l of visible) {
		const m = l.material || (l.material = defaultMaterial());
		if (!((m.thickness ?? 0) > 0)) continue;
		solidLayerMemory.set(l, { thickness: m.thickness, edge: m.edge ?? "flat", edgeWidth: m.edgeWidth ?? DEFAULT_EDGE_WIDTH });
		m.thickness = 0;
	}
	const prev = solidWorldMemory.get(w);
	if (prev && lightPresetState.selected === "scene" && !lightKeepState.enabled) {
		w.lighting = prepareLighting(prev.lighting);
		w.lights = prepareLights(prev.lights);
		cursorLight.on = prev.cursorOn;
		solidWorldMemory.delete(w);
	}
	resetLightOff();
	app.syncUi();
	if (typeof syncMaterial === "function") syncMaterial();
	app.renderNow();
	return false;
};

app.togglePause = function (force) {
	app.paused = force === undefined ? !app.paused : Boolean(force);
	app.syncPause();
};

app.syncPause = function () {
	const b = $("btn-pause");
	if (!b) return;
	b.textContent = app.paused ? "▶" : "Ⅱ";
	b.classList.toggle("on", app.paused);
	b.setAttribute("aria-label", app.paused ? "Resume animation" : "Pause animation");
};

app.toggleUi = function (force) {
	app.ui = force === undefined ? !app.ui : Boolean(force);
	app.syncUi();
};

app.ensureCamera = function () {
	if (!app.camera) app.camera = createCamera3d(app.world);
	return app.camera;
};

app.restoreCamera = function (saved) {
	if (!saved) return;
	const cam = app.ensureCamera();
	cam.yaw = saved.yaw; cam.pitch = saved.pitch; cam.distance = saved.distance;
	cam.target = saved.target.slice(); cam.fov = saved.fov;
	cam.meshQuality = saved.meshQuality; cam.fog = saved.fog;
	cam.stackDs = app.world.lighting?.depthScale ?? 0.2;
	updateCamera3d(cam, 1);
};

// Depth-scale changes move the stack centre; re-aim target z so framing and the cursor-light plane stay aligned. User z-pans survive until the next depth change.
app.syncCameraStack = function () {
	const cam = app.camera;
	if (!cam) return;
	const ds = app.world.lighting?.depthScale ?? 0.2;
	if (cam.stackDs === ds) return;
	cam.stackDs = ds;
	cam.target[2] = app.world.layers.length * 0.5 * ds;
};

app.enterScene3d = function () {
	const w = app.world;
	app.ensureCamera();
	const hadSurface = w.lighting.mode === "surface";
	const dark = !w.lights.length && !w.lighting.background && !w.lighting.deep && !cursorLight.on && !(w.lighting.ambient > 0);
	if (!hadSurface || dark) {
		scene3dWorldMemory.set(w, { lighting: prepareLighting(w.lighting), lights: captureLights(w), cursorOn: cursorLight.on });
		w.lighting.mode = "surface";
		if (dark) {
			w.lighting.ambient = 0.14;
			w.lighting.depthScale = 0.2;
			spawnLight(w, 0.38, 0.36, 0, 0.75, [1, 0.84, 0.65], 0.35);
		}
		rememberKeptLightSettings(w);
	}
	if (!cursorLight.on) {
		if (!scene3dWorldMemory.has(w)) {
			scene3dWorldMemory.set(w, { lighting: prepareLighting(w.lighting), lights: captureLights(w), cursorOn: cursorLight.on });
		}
		cursorLight.on = true;
		rememberKeptLightSettings(w);
	}
	resetLightOff();
	app.syncCameraStack();
	if (!isWorldSolid(w)) app.setStatus("3D planes are thin — turn on Solid or raise Thickness to extrude.", false);
};

app.leaveScene3d = function () {
	const w = app.world;
	const prev = scene3dWorldMemory.get(w);
	if (prev && lightPresetState.selected === "scene" && !lightKeepState.enabled) {
		w.lighting = prepareLighting(prev.lighting);
		w.lights = prepareLights(prev.lights);
		cursorLight.on = prev.cursorOn;
		scene3dWorldMemory.delete(w);
	}
	// Solid needs Surface shading in 2D: promote a restored emission state and remember it so un-toggling Solid returns to emission.
	if (isWorldSolid(w) && w.lighting.mode !== "surface") {
		if (!solidWorldMemory.has(w)) solidWorldMemory.set(w, { lighting: prepareLighting(w.lighting), lights: captureLights(w), cursorOn: cursorLight.on });
		w.lighting.mode = "surface";
		const dark = !w.lights.length && !w.lighting.background && !w.lighting.deep && !cursorLight.on && !(w.lighting.ambient > 0);
		if (dark) {
			w.lighting.ambient = 0.12;
			w.lighting.depthScale = 0.12;
			w.lighting.softness = 0.25;
			spawnLight(w, 0.38, 0.36, 0, 0.75, [1, 0.84, 0.65], 0.35);
		}
		rememberKeptLightSettings(w);
	}
	resetLightOff();
};

app.setMode = function (mode) {
	if (mode === "scene3d" && !(app.renderer && app.renderer.has3D)) {
		mode = "playground";
		app.setStatus("3D requires WebGPU.", true);
	}
	if (app.mode === "scene3d" && mode !== "scene3d") app.leaveScene3d();
	app.mode = mode;
	document.body.dataset.mode = mode;
	if (mode === "match" && !matchScene.generated) app.matchGenerate();
	if (mode === "scene3d") app.enterScene3d();
	app.syncUi();
	if ((mode === "playground" || mode === "scene3d") && app.edit && app.ui) openPanel(app.world, selLayer());
};

app.cameraOrbit = function (dx, dy) {
	const cam = app.ensureCamera();
	cam.yaw += dx * 0.008;
	cam.pitch += dy * 0.008;
	cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch));
	app.renderNow();
};

app.cameraPan = function (dx, dy) {
	const cam = app.ensureCamera();
	const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw);
	const sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
	const k = cam.distance * 0.0016;
	cam.target[0] += (-cy * dx + sp * sy * dy) * k;
	cam.target[1] += (-cp * dy) * k;
	cam.target[2] += (-sy * dx - sp * cy * dy) * k;
	app.renderNow();
};

app.cameraDolly = function (factor) {
	const cam = app.ensureCamera();
	cam.distance = Math.max(0.25, Math.min(18, cam.distance * factor));
	app.renderNow();
};

app.cameraReset = function () {
	camera3dPreset(app.ensureCamera(), "hero");
	app.renderNow();
};

app.cameraPointer = function (u, v) {
	const cam = app.ensureCamera();
	const ray = camera3dRay(cam, u, v);
	const hit = [0, 0, 0];
	if (!camera3dPlaneHit(ray, cursorLight.z * (app.world.lighting.depthScale ?? 0.2), hit)) return false;
	const minDim = Math.min(window.innerWidth || 800, window.innerHeight || 400);
	cursorLight.x = (hit[0] * minDim + (window.innerWidth || 800) * 0.5) / (window.innerWidth || 800);
	cursorLight.y = (hit[1] * minDim + (window.innerHeight || 400) * 0.5) / (window.innerHeight || 400);
	return true;
};

app.cameraSpawn = function (u, v) {
	if (app.cameraPointer(u, v)) app.lightSpawnAt(cursorLight.x, cursorLight.y);
};

app.syncUi = function () {
	const match = app.mode === "match";
	const scene3d = app.mode === "scene3d";
	document.body.dataset.ui = app.ui ? "shown" : "hidden";
	$("hud").hidden = !app.ui;
	$("hud-show").hidden = app.ui;
	$("compass-box").hidden = !app.ui || match;
	$("panel-box").hidden = !(app.ui && !match && app.edit);
	$("match-dial").hidden = !(app.ui && match);
	$("match-panel").hidden = !(app.ui && match);
	for (const key of ["editor", "scene", "light"]) {
		const button = $("btn-" + key);
		const active = key === "editor" ? app.edit : app.controls === key;
		button.hidden = match;
		button.classList.toggle("on", active);
		button.setAttribute("aria-expanded", String(app.ui && !match && active));
	}
	const cameraButton = $("btn-camera");
	if (cameraButton) {
		cameraButton.hidden = !app.ui || !scene3d;
		cameraButton.classList.toggle("on", app.controls === "camera");
		cameraButton.setAttribute("aria-expanded", String(app.ui && scene3d && app.controls === "camera"));
	}
	const quickLight = $("btn-quick-light");
	quickLight.hidden = match;
	quickLight.classList.toggle("on", lightDockState.open);
	quickLight.setAttribute("aria-expanded", String(app.ui && !match && lightDockState.open));
	syncLightDock(app.world, app.ui && !match);
	syncSceneControls(app.world, app.ui && !match ? app.controls : null);
	if (typeof syncCameraControls === "function") syncCameraControls(app.world, app.ui && scene3d ? app.controls : null);
	app.syncSolidButton();
	$("light-preset-select").hidden = match;
	$("btn-realign").hidden = !match;
	$("btn-new").textContent = match ? "Generate" : "New scene";
	$("btn-new").title = match ? "New word, seed and hidden target" : "Generate a new scene";
	$("mode-play").classList.toggle("on", app.mode === "playground");
	$("mode-match").classList.toggle("on", match);
	const mode3d = $("mode-3d");
	if (mode3d) {
		mode3d.classList.toggle("on", scene3d);
		mode3d.disabled = !(app.renderer && app.renderer.has3D);
		const disabledHint = app.renderer && app.renderer.presentation !== "cpu" ? "3D pass unavailable on this device" : "Requires WebGPU";
		mode3d.title = mode3d.disabled ? disabledHint : "Perspective 3D view of extruded layers";
	}
	$("scene-name").textContent = match ? "· match" : scene3d ? "· 3d" : (app.world ? "· " + app.world.name : "");
	if (!app.ui || match) closePanel();
};

app.matchGenerate = function () {
	generateMatch(matchScene, seededRandom((Math.random() * 1e9) | 0));
	const mask = app.renderer.wordMask(matchScene.size, matchScene.word);
	buildSceneTiles(matchScene, (i) => mask[i]);
	app.renderer.refreshMatch();
	clearTrail();
	redrawControls();
};

app.setMatchSize = function (size) {
	matchScene.size = size;
	if (!matchScene.generated) return;
	matchScene.lx = wrap(matchScene.lx, size);
	matchScene.ly = wrap(matchScene.ly, size);
	matchScene.ux = wrap(matchScene.ux, size);
	matchScene.uy = wrap(matchScene.uy, size);
	const mask = app.renderer.wordMask(size, matchScene.word);
	buildSceneTiles(matchScene, (i) => mask[i]);
	app.renderer.refreshMatch();
};

app.setMatchHidden = function (hidden) {
	matchScene.hidden = hidden;
	app.matchGenerate();
};

app.matchSolve = function () {
	applySolve(matchScene);
	clearTrail();
	redrawControls();
};

app.matchRealign = function () {
	applyRealign(matchScene);
	clearTrail();
	redrawControls();
};

app.renderNow = function () {
	if (!app.renderer) return;
	if (app.mode === "scene3d" && app.renderer.has3D) app.renderer.render3D(app.world, app.ensureCamera(), app.cameraOptions);
	else if (app.mode === "playground") app.renderer.render(app.world);
	else app.renderer.renderMatch(matchScene);
};

app.applyPreparedScene = function (prepared) {
	app.world = prepared.world;
	applyKeptLightSettings(app.world);
	resetLightOff();
	Object.assign(matchScene, prepared.match);
	restoreMatchControls(prepared.controls);
	app.paused = prepared.paused;
	app.sel = 0;
	app.lastTime = 0;
	if (app.renderer) app.renderer.refreshMatch();
	app.syncPause();
	updateCompass(app.world, 0);
	if (prepared.camera) app.restoreCamera(prepared.camera);
	app.setMode(prepared.mode);
};

app.applyImageTextures = function (pixels) {
	app.world = prepareImageTextures(app.world, pixels);
	applyKeptLightSettings(app.world);
	lightPresetState.world = app.world;
	app.lastTime = 0;
	updateCompass(app.world, selLayer());
	app.setMode('playground');
};

// Wheel delta is in notches: down deepens the cursor light, shift-wheel brightens it.
app.lightWheel = function (delta, shift) {
	if (shift) adjustCursorLight(0, -delta * 0.1, app.world.layers.length);
	else adjustCursorLight(delta * 0.25, 0, app.world.layers.length);
	rememberKeptLightSettings(app.world);
};

app.lightSpawnAt = function (nx, ny) {
	spawnLight(app.world, nx, ny, cursorLight.z, cursorLight.i);
	rememberKeptLightSettings(app.world);
};

app.replaceRenderer = function (renderer) {
	app.renderer = renderer;
	app.lastTime = 0;
	renderer.refreshMatch();
	app.renderNow();
};

app.startLoop = function (renderer) {
	app.renderer = renderer;
	const frame = (now) => {
		const dt = Math.min(0.1, Math.max(0, (now - app.lastTime) / 1000));
		app.lastTime = now;
		if (app.mode === "scene3d") {
			if (!app.paused) step(app.world, dt);
			const canv = $("canv");
			const rect = canv && typeof canv.getBoundingClientRect === "function" ? canv.getBoundingClientRect() : null;
			const aspect = rect && rect.height ? rect.width / rect.height : 1;
			app.syncCameraStack();
			updateCamera3d(app.ensureCamera(), aspect, dt);
			app.renderer.render3D(app.world, app.camera, app.cameraOptions);
			if (app.ui && now - app.compassClock > 66) {
				app.compassClock = now;
				updateCompass(app.world, selLayer());
			}
		} else if (app.mode === "playground") {
			if (!app.paused) step(app.world, dt);
			app.renderer.render(app.world);
			if (app.ui && now - app.compassClock > 66) {
				app.compassClock = now;
				updateCompass(app.world, selLayer());
			}
		} else {
			advanceMatch(matchScene, dt * matchTimeScale(), app.paused);
			matchControlsFrame(dt, app.paused);
			app.renderer.renderMatch(matchScene);
		}
		app.anim = requestAnimationFrame(frame);
	};
	app.anim = requestAnimationFrame(frame);
};

if (typeof module !== "undefined") module.exports = { app, isWorldSolid };
