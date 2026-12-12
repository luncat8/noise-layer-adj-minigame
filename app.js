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
	cameraOptions: { msaa: false, wireOnly: false },
	pendingWork: null,
};

const selLayer = () => Math.min(app.sel, app.world.layers.length - 1);
const solidLayerMemory = new WeakMap();
const solidWorldMemory = new WeakMap();
const viewFieldMemory = new WeakMap();
// 160 mesh rows per tile read the same as 256 at screen size for about 1/3 of the cold cost.
const VIEW_3D_MESH_QUALITY = "low";
const SURFACE_SHADING = { mode: "surface", ambient: 0.12, depthScale: 0.12, softness: DEFAULT_LIGHT_SOFTNESS };

function isWorldSolid(world) {
	return Boolean(world && world.layers.some((l) => l.visible && (l.material?.thickness ?? 0) > 0));
}

function worldIsDark(w) {
	return !w.lights.length && !w.lighting.background && !w.lighting.deep && !cursorLight.on && !(w.lighting.ambient > 0);
}

function snapshotSolidWorld(w) {
	return { lighting: prepareLighting(w.lighting), lights: captureLights(w), cursorOn: cursorLight.on };
}

// Restores the emission look a look switch put aside; kept light settings win.
function restoreSolidWorld(w) {
	const prev = solidWorldMemory.get(w);
	if (!prev || lightPresetState.selected !== "scene" || lightKeepState.enabled) return;
	const current = snapshotSolidWorld(w);
	w.lighting = prepareLighting(prev.lighting);
	w.lights = prepareLights(prev.lights);
	cursorLight.on = prev.cursorOn;
	solidWorldMemory.set(w, current);
	resetLightOff();
}

function worldSolidThickness(w) {
	let thickness = 0;
	for (const l of w.layers) if (l.visible && (l.material?.thickness ?? 0) > thickness) thickness = l.material.thickness;
	return thickness > 0 ? thickness : DEFAULT_SOLID_THICKNESS;
}

// Camera framing follows the chosen scale; rendering uses that exact saved value in both views.
function syncStackDepth(w) {
	const scale = typeof effectiveDepthScale === 'function' ? effectiveDepthScale(w) : (w.lighting.depthScale ?? 1);
	if (app.camera) app.camera.stackDs = scale;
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

function adoptWorld(world) {
	app.world = world;
	applyKeptLightSettings(world);
	// A shorter stack must not wait until the next size gesture to move the light in depth.
	cursorLight.z = clampLightZ(cursorLight.z, world.layers.length);
}

app.newScene = function () {
	const view = app.viewKey();
	cancelCanvasInput();
	resetLightPreset();
	adoptWorld(newScene(app.world));
	app.sel = 0;
	resetLightOff();
	// A new scene follows the active view, exactly like a view switch would fit it.
	if (view && view !== "flat") app.switchView(view);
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

app.toggleQuickAccess = function () {
	toggleQuickAccess();
	app.syncUi();
};

const VIEW_SWITCH = {
	flat: { render: "playground", solid: false, label: "Flat view" },
	solid: { render: "playground", solid: true, label: "Solid view" },
	"3d": { render: "scene3d", solid: true, three: true, label: "3D view" },
	// Wireframe reuses the 3D camera and extruded mesh but draws only the triangle edges.
	wire: { render: "scene3d", solid: true, three: true, wireOnly: true, label: "Wireframe view" },
};

// The radios are a readout of the world, not a second state: thickness picks Solid,
// mode scene3d picks 3D. Presets and PNG restores therefore land on the right radio.
app.viewKey = function () {
	if (app.mode === "match") return null;
	if (app.mode === "scene3d") return app.cameraOptions.wireOnly ? "wire" : "3d";
	return isWorldSolid(app.world) ? "solid" : "flat";
};

// Solid promotes any lit world to Surface shading (rim presets keep their recipe). A
// world with no light at all gets a default key so slabs are not black.
app.shadeSolid = function (w) {
	if (w.lighting.mode === "surface") return;
	if (!solidWorldMemory.has(w)) solidWorldMemory.set(w, snapshotSolidWorld(w));
	w.lighting.mode = "surface";
};

// Keeps the tile mesh quality out of the saved camera in editing views: extrude once
// at 3D's own detail and give the user's Camera panel choice back on the way into 3D.
app.applyViewCamera = function (key) {
	if (key === "3d" || key === "wire") {
		const cam = app.ensureCamera();
		cam.meshQuality = viewFieldMemory.get(app.world)?.meshQuality ?? cam.meshQuality;
		return;
	}
	const cam = app.camera;
	if (!cam) return;
	if (!viewFieldMemory.has(app.world)) viewFieldMemory.set(app.world, {});
	const m = viewFieldMemory.get(app.world);
	if (cam.meshQuality !== VIEW_3D_MESH_QUALITY) m.meshQuality = cam.meshQuality;
	cam.meshQuality = VIEW_3D_MESH_QUALITY;
};

app.solidPreset = function () {
	return { thickness: DEFAULT_SOLID_THICKNESS, edge: "rounded", edgeWidth: DEFAULT_EDGE_WIDTH };
};

app.makeWorldSolid = function (w) {
	const visible = w.layers.filter((l) => l.visible);
	if (!visible.length) return false;
	const hadSurfaceLighting = w.lighting.mode === "surface";
	if (worldIsDark(w)) {
		if (!solidWorldMemory.has(w)) solidWorldMemory.set(w, snapshotSolidWorld(w));
		w.lighting.mode = "surface";
		Object.assign(w.lighting, { ambient: SURFACE_SHADING.ambient, softness: SURFACE_SHADING.softness });
		spawnLight(w, 0.38, 0.36, 0, 0.75, [1, 0.84, 0.65], 0.35);
	} else {
		app.shadeSolid(w);
	}
	if (!hadSurfaceLighting && w.lighting.depthScale === 1) {
		w.lighting.depthScale = Math.max(SURFACE_SHADING.depthScale, worldSolidThickness(w) * SURFACE_DEPTH_SCALE);
	}
	const preset = app.solidPreset(app.mode === "scene3d" ? "3d" : "solid");
	for (const l of visible) {
		const m = l.material || (l.material = defaultMaterial());
		if ((m.thickness ?? 0) > 0) continue;
		const saved = solidLayerMemory.get(l);
		if (saved && saved.thickness > 0) {
			m.thickness = saved.thickness;
			m.edge = saved.edge;
			m.edgeWidth = saved.edgeWidth;
			continue;
		}
		m.thickness = preset ? preset.thickness : DEFAULT_SOLID_THICKNESS;
		const edge = m.edge ?? "flat";
		if (edge === "flat" && (preset ? preset.edge !== "flat" : app.mode === "scene3d")) m.edge = preset ? preset.edge : "rounded";
		if (!(m.edgeWidth > 0)) m.edgeWidth = preset ? preset.edgeWidth : DEFAULT_EDGE_WIDTH;
	}
	if (typeof syncMaterial === "function") syncMaterial();
	if (typeof refreshQuickAccess === "function") refreshQuickAccess();
	return true;
};

app.makeWorldFlat = function (w) {
	const visible = w.layers.filter((l) => l.visible);
	let changed = false;
	for (const l of visible) {
		const m = l.material || (l.material = defaultMaterial());
		if (!((m.thickness ?? 0) > 0)) continue;
		solidLayerMemory.set(l, { thickness: m.thickness, edge: m.edge ?? "flat", edgeWidth: m.edgeWidth ?? DEFAULT_EDGE_WIDTH });
		m.thickness = 0;
		changed = true;
	}
	restoreSolidWorld(w);
	// Flat is emission by definition, even for a preset that ships its own Surface recipe.
	if (w.lighting.mode !== "emission") {
		w.lighting.mode = "emission";
		changed = true;
	}
	if (typeof syncMaterial === "function") syncMaterial();
	if (typeof refreshQuickAccess === "function") refreshQuickAccess();
	return changed;
};

// Geometry and shading fields are deterministic, so a look switch only re-meshes; SDFs,
// normals and textures stay cached. Hot fields are rebuilt here, inside the busy frame,
// instead of costing the first frame after the switch.
function prepareViewFields(key) {
	if (!app.renderer || !app.world) return;
	const three = key === "3d" || key === "wire";
	for (const l of app.world.layers) {
		if (!l.visible) continue;
		surfaceLayerSdf(l);
		if (!three) continue;
		surfaceLayerNormals(l);
		if (l.material?.thickness > 0) layerMesh3d(l, VIEW_3D_MESH_QUALITY);
	}
}

// Exclude the time spent preparing the view without stopping the animation loop.
function deferViewFrame() {
	app.lastTime = 0;
}

app.switchView = function (key) {
	const spec = VIEW_SWITCH[key];
	if (!spec) return false;
	if (app.mode === "match") app.setMode("playground");
	if (spec.three && !(app.renderer && app.renderer.has3D)) {
		app.setStatus("3D needs WebGPU on this device; staying in the current view.", true);
		app.syncUi();
		return false;
	}
	const w = app.world;
	// Flat is emission by definition, even for a preset that ships its own Surface recipe.
	if (!spec.solid) app.makeWorldFlat(w);
	else if (!app.makeWorldSolid(w)) {
		app.setStatus("No visible layers to extrude.", true);
		app.syncUi();
		return false;
	}
	app.cameraOptions.wireOnly = Boolean(spec.wireOnly);
	syncStackDepth(w);
	app.applyViewCamera(key);
	if (app.mode !== spec.render) app.setMode(spec.render);
	else cancelCanvasInput();
	prepareViewFields(key);
	app.syncUi();
	app.renderNow();
	deferViewFrame();
	return true;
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
	cam.stackDs = typeof effectiveDepthScale === 'function' ? effectiveDepthScale(app.world) : (app.world.lighting?.depthScale ?? 1);
	updateCamera3d(cam, 1);
};

// Depth-scale changes move the stack centre; re-aim target z so framing and the cursor-light plane stay aligned. User z-pans survive until the next depth change.
app.syncCameraStack = function () {
	const cam = app.camera;
	if (!cam) return;
	const ds = typeof effectiveDepthScale === 'function' ? effectiveDepthScale(app.world) : (app.world.lighting?.depthScale ?? 1);
	if (cam.stackDs === ds) return;
	cam.stackDs = ds;
	cam.target[2] = app.world.layers.length * 0.5 * ds;
};

app.setMode = function (mode) {
	if (mode === "scene3d" && !(app.renderer && app.renderer.has3D)) {
		mode = "playground";
		app.setStatus("3D needs WebGPU on this device; staying in the current view.", true);
	}
	cancelCanvasInput();
	// Wireframe is a 3D presentation, not a lasting preference: leave 3D and it is gone.
	if (mode !== "scene3d") app.cameraOptions.wireOnly = false;
	app.mode = mode;
	document.body.dataset.mode = mode;
	if (mode === "match" && !matchScene.generated) app.matchGenerate();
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

app.cameraDolly = function (factor, dx = 0, dy = 0) {
	const cam = app.ensureCamera();
	cam.distance = Math.max(0.25, Math.min(18, cam.distance * factor));
	if (dx || dy) app.cameraPan(dx, dy);
	else app.renderNow();
};

app.cameraReset = function () {
	camera3dPreset(app.ensureCamera(), "hero");
	app.renderNow();
};

app.cameraPointer = function (u, v, previousZ) {
	const cam = app.ensureCamera();
	const hit = cam.hit;
	const canv = $("canv");
	const w = (canv && canv.clientWidth) || window.innerWidth || 800;
	const h = (canv && canv.clientHeight) || window.innerHeight || 400;
	const ds = typeof effectiveDepthScale === 'function' ? effectiveDepthScale(app.world) : (app.world.lighting.depthScale ?? 1);
	const minDim = Math.min(w, h);
	updateCamera3d(cam, w / h);
	// Depth gestures hold the bulb's screen Y (wheel: both axes), not its world coordinates.
	if (previousZ !== undefined) {
		const x = (cursorLight.x - 0.5) * w / minDim, y = (cursorLight.y - 0.5) * h / minDim;
		if (!camera3dProject(cam, x, y, previousZ * ds, hit)) return false;
		u ??= hit[0];
		v = hit[1];
	}
	if (!camera3dPlaneHit(camera3dRay(cam, u, v), cursorLight.z * ds, hit)) return false;
	cursorLight.x = (hit[0] * minDim + w * 0.5) / w;
	cursorLight.y = (hit[1] * minDim + h * 0.5) / h;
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
	const quickAccess = $("btn-quick-access");
	quickAccess.hidden = match;
	quickAccess.classList.toggle("on", quickAccessState.open);
	quickAccess.setAttribute("aria-expanded", String(app.ui && !match && quickAccessState.open));
	syncQuickAccess(app.world, app.ui && !match);
	syncSceneControls(app.world, app.ui && !match ? app.controls : null);
	if (typeof syncCameraControls === "function") syncCameraControls(app.world, app.ui && scene3d ? app.controls : null);
	if (typeof syncViewSwitch === "function") syncViewSwitch(match, scene3d);
	const matchButton = $("btn-match");
	matchButton.classList.toggle("on", match);
	matchButton.setAttribute("aria-pressed", String(match));
	matchButton.title = match ? "Back to the playground views" : "Hidden-word phase-matching puzzle";
	$("light-preset-select").hidden = match;
	$("btn-realign").hidden = !match;
	$("btn-new").textContent = match ? "Generate" : "New scene";
	$("btn-new").title = match ? "New word, seed and hidden target" : "Generate a new scene";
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
	// 3D edits can leave a layer thin; render3D would silently draw a flat sheet for it.
	if (app.mode === "scene3d" && app.renderer.has3D && !isWorldSolid(app.world)) app.makeWorldSolid(app.world);
	if (app.mode === "scene3d" && app.renderer.has3D) app.renderer.render3D(app.world, app.ensureCamera(), app.cameraOptions);
	else if (app.mode === "playground") app.renderer.render(app.world);
	else app.renderer.renderMatch(matchScene);
};

app.applyPreparedScene = function (prepared) {
	// Restored scenes reopen in 3D, never in the wireframe presentation.
	app.cameraOptions.wireOnly = false;
	adoptWorld(prepared.world);
	resetLightOff();
	app.applyViewCamera(app.viewKey());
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
	adoptWorld(prepareImageTextures(app.world, pixels));
	lightPresetState.world = app.world;
	app.lastTime = 0;
	updateCompass(app.world, selLayer());
	app.setMode('playground');
	app.applyViewCamera(app.viewKey());
};

// Wheel delta is in notches: down deepens the cursor light, shift-wheel brightens it.
app.lightWheel = function (delta, shift) {
	const z = cursorLight.z;
	if (shift) adjustCursorLight(0, -delta * 0.1, app.world.layers.length);
	else adjustCursorLight(delta * 0.25, 0, app.world.layers.length);
	if (app.mode === "scene3d" && cursorLight.z !== z) app.cameraPointer(null, null, z);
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
