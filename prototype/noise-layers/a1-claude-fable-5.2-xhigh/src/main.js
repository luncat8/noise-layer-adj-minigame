// owns: root refs, event wiring, boot tail
// edit for: wiring, boot order

const $ = (id) => document.getElementById(id);

$("btn-new").addEventListener("click", () => app.newScene());
$("btn-solve").addEventListener("click", () => app.solve());
$("btn-editor").addEventListener("click", () => app.toggleEditor());
$("btn-hide").addEventListener("click", () => app.toggleUi(false));
$("hud-show").addEventListener("click", () => app.toggleUi(true));

window.addEventListener("keydown", (e) => {
	const t = e.target;
	if (t && t.tagName === "INPUT" && t.type === "text") return;
	if (e.key === "h" || e.key === "H") app.toggleUi();
});

initPanelHost($("panel-box"), { select: (i) => app.selectLayer(i) });
initCompass($("compass-box"), { select: (i) => app.selectLayer(i) });

const renderer = createRenderer($("canv"));
$("gl-note").hidden = !!renderer;
app.startLoop(renderer);
app.newScene();
app.toggleUi(true);
