// owns: root refs, renderer selection, event and host wiring, boot tail
// edit for: wiring, boot order, keyboard shortcuts

const $ = (id) => document.getElementById(id);

$("btn-new").addEventListener("click", () => {
	if (app.mode === "match") app.matchGenerate();
	else app.runBusy("Generating…", () => app.newScene());
});
$("btn-solve").addEventListener("click", () => app.solve());
$("btn-realign").addEventListener("click", () => app.matchRealign());
$("btn-pause").addEventListener("click", () => app.togglePause());
$("btn-editor").addEventListener("click", () => app.toggleEditor());
$("mode-play").addEventListener("click", () => app.setMode("playground"));
$("mode-match").addEventListener("click", () => app.setMode("match"));
$("btn-hide").addEventListener("click", () => app.toggleUi(false));
$("hud-show").addEventListener("click", () => app.toggleUi(true));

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
initCompass($("compass-box"), {
	select: (i) => app.selectLayer(i),
});
initMatchControls($("match-dial"), $("match-panel"), {
	setHidden: (v) => app.setMatchHidden(v),
	setSize: (n) => app.setMatchSize(n),
	realign: () => app.matchRealign(),
});
initPresets($("preset-select"), (msg, err) => app.setStatus(msg, err));
initSceneFiles({
	saveBtn: $("btn-save"),
	openBtn: $("btn-open"),
	fileInput: $("png-input"),
	canvas: $("canv"),
	onStatus: (msg, err) => app.setStatus(msg, err),
});

function pickRenderer(canvas) {
	const q = typeof location !== "undefined" && location.search ? new URLSearchParams(location.search).get("renderer") : null;
	if (q !== "cpu" && typeof createGlRenderer === "function") {
		const gl = createGlRenderer(canvas);
		if (gl) return gl;
	}
	return createRenderer(canvas);
}

app.startLoop(pickRenderer($("canv")));
app.newScene();
app.syncPause();
app.toggleUi(true);
