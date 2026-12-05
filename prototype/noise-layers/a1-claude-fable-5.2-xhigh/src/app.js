// owns: session state and actions, frame loop
// edit for: action flows, loop order, visibility toggles

const app = {};
const state = {
	world: null,
	sel: 0,
	edit: false,
	ui: true,
	anim: 0,
	compassClock: 0,
};

const selLayer = () => Math.min(state.sel, state.world.layers.length - 1);

app.newScene = function () {
	state.world = newScene(state.world);
	state.sel = 0;
	$("scene-name").textContent = "· " + state.world.name;
	updateCompass(state.world, 0);
	if (state.edit && state.ui) openPanel(state.world, 0);
};

app.solve = function () {
	solve(state.world);
};

app.selectLayer = function (i) {
	state.sel = i;
	updateCompass(state.world, selLayer());
	panelSelect(selLayer());
};

app.toggleEditor = function () {
	state.edit = !state.edit;
	$("btn-editor").classList.toggle("on", state.edit);
	app.syncUi();
	if (state.edit) openPanel(state.world, selLayer());
};

app.toggleUi = function (force) {
	state.ui = force === undefined ? !state.ui : force;
	app.syncUi();
};

app.syncUi = function () {
	$("hud").hidden = !state.ui;
	$("compass-box").hidden = !state.ui;
	$("hud-show").hidden = state.ui;
	$("panel-box").hidden = !(state.ui && state.edit);
	if (!state.ui) closePanel();
};

app.startLoop = function (renderer) {
	let last = performance.now();
	const frame = (now) => {
		const dt = Math.min(0.1, (now - last) / 1000);
		last = now;
		step(state.world, dt);
		if (renderer) renderer.render(state.world);
		// The compass also moves on its own while solving, so repaint it on a slow clock.
		if (state.ui && now - state.compassClock > 66) {
			state.compassClock = now;
			updateCompass(state.world, selLayer());
		}
		state.anim = requestAnimationFrame(frame);
	};
	state.anim = requestAnimationFrame(frame);
};

if (typeof module !== "undefined") module.exports = { app };
