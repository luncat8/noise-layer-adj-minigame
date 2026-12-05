// owns: session state, actions, frame loop
// edit for: action flows, loop order, mode switching
const app = {
	world: null, renderer: null, mode: 'playground', ui: true, anim: 0, lastTime: 0
};

app.newScene = function () {
	app.world = newScene(app.world);
	$('scene-name').textContent = '· ' + app.world.name;
};

app.solve = function () {
	solve(app.world);
};

app.toggleUi = function (force) {
	app.ui = force === undefined ? !app.ui : force;
	$('hud').hidden = !app.ui;
	$('hud-show').hidden = app.ui;
	app.syncMode();
};

app.setMode = function (mode) {
	app.mode = mode;
	document.body.dataset.mode = mode;
	if (mode === 'match' && !matchScene.generated) app.matchGenerate();
	app.syncMode();
};

app.syncMode = function () {
	const match = app.mode === 'match';
	$('btn-new').hidden = match;
	$('btn-solve').hidden = match;
	$('btn-mode').textContent = match ? 'Playground' : 'Match';
	$('match-box').hidden = !match || !app.ui;
};

app.matchGenerate = function () {
	generateMatch(matchScene, seededRandom(Math.floor(Math.random() * 1e9)));
	const mask = app.renderer.wordMask(matchScene.size, matchScene.word);
	buildSceneTiles(matchScene, i => mask[i]);
	app.renderer.refreshMatch();
};

app.matchSolve = function () {
	applySolve(matchScene);
};

app.matchRealign = function () {
	applyRealign(matchScene);
};

app.startLoop = function (renderer) {
	app.renderer = renderer;
	const frame = (now) => {
		const dt = Math.min(0.1, (now - app.lastTime) / 1000);
		app.lastTime = now;
		if (app.mode === 'playground') {
			step(app.world, dt);
			renderer.render(app.world);
		} else {
			advanceMatch(matchScene, dt, false);
			renderer.renderMatch(matchScene);
		}
		app.anim = requestAnimationFrame(frame);
	};
	app.anim = requestAnimationFrame(frame);
};

if (typeof module !== 'undefined') module.exports = { app };
