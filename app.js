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
};

const selLayer = () => Math.min(app.sel, app.world.layers.length - 1);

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
app.runBusy = function (label, work) {
	const el = $("hud-status");
	if (!el || typeof setTimeout !== "function") {
		work();
		return;
	}
	if (app.statusTimer && typeof clearTimeout === "function") clearTimeout(app.statusTimer);
	el.textContent = label;
	el.dataset.error = "false";
	el.dataset.busy = "true";
	el.hidden = false;
	requestAnimationFrame(() => {
		setTimeout(() => {
			el.dataset.busy = "false";
			el.hidden = true;
			el.textContent = "";
			work();
		}, 0);
	});
};

app.newScene = function () {
	resetLightPreset();
	app.world = newScene(app.world);
	applyKeptLightSettings(app.world);
	app.sel = 0;
	resetLightOff();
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

app.setMode = function (mode) {
	app.mode = mode;
	document.body.dataset.mode = mode;
	if (mode === "match" && !matchScene.generated) app.matchGenerate();
	app.syncUi();
	if (mode === "playground" && app.edit && app.ui) openPanel(app.world, selLayer());
};

app.syncUi = function () {
	const match = app.mode === "match";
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
	const quickLight = $("btn-quick-light");
	quickLight.hidden = match;
	quickLight.classList.toggle("on", lightDockState.open);
	quickLight.setAttribute("aria-expanded", String(app.ui && !match && lightDockState.open));
	syncLightDock(app.world, app.ui && !match);
	syncSceneControls(app.world, app.ui && !match ? app.controls : null);
	$("light-preset-select").hidden = match;
	$("btn-realign").hidden = !match;
	$("btn-new").textContent = match ? "Generate" : "New scene";
	$("btn-new").title = match ? "New word, seed and hidden target" : "Generate a new scene";
	$("mode-play").classList.toggle("on", !match);
	$("mode-match").classList.toggle("on", match);
	$("scene-name").textContent = match ? "· match" : (app.world ? "· " + app.world.name : "");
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
	if (app.mode === "playground") app.renderer.render(app.world);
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
		if (app.mode === "playground") {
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

if (typeof module !== "undefined") module.exports = { app };
