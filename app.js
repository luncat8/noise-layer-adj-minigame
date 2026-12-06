// owns: session state, mode/UI/pause toggles, atomic scene swap, frame loop
// edit for: action flows, loop order, visibility toggles

const app = {
	world: null,
	renderer: null,
	mode: "playground",
	paused: false,
	sel: 0,
	edit: false,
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
	app.world = newScene(app.world);
	app.sel = 0;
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
	$("btn-editor").classList.toggle("on", app.edit);
	app.syncUi();
	if (app.edit && app.mode === "playground") openPanel(app.world, selLayer());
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

app.toggleSceneLight = function (force) {
	const L = app.world.lighting;
	L.on = force === undefined ? !L.on : Boolean(force);
	app.syncLights();
};

app.toggleCursorLight = function (force) {
	const L = app.world.lighting;
	L.cursor = force === undefined ? !L.cursor : Boolean(force);
	app.syncLights();
};

app.addLights = function () {
	const added = addRandomLights(app.world, LIGHT_ADD);
	app.syncLights();
	if (!added) app.setStatus("No visible layers to light.");
};

app.syncLights = function () {
	const L = app.world && app.world.lighting;
	if (!L) return;
	for (const [id, on] of [["btn-lights", L.on], ["btn-cursor", L.cursor]]) {
		const b = $(id);
		b.classList.toggle("on", on);
		b.setAttribute("aria-pressed", String(on));
	}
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
	$("btn-editor").hidden = match;
	$("btn-realign").hidden = !match;
	$("btn-lights").hidden = match;
	$("btn-addlights").hidden = match;
	$("btn-cursor").hidden = match;
	$("btn-new").textContent = match ? "Generate" : "New scene";
	$("btn-new").title = match ? "New word, seed and hidden target" : "Generate a new scene";
	$("mode-play").classList.toggle("on", !match);
	$("mode-match").classList.toggle("on", match);
	$("scene-name").textContent = match ? "· match" : (app.world ? "· " + app.world.name : "");
	app.syncLights();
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
	app.lastTime = 0;
	updateCompass(app.world, selLayer());
	app.setMode('playground');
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
