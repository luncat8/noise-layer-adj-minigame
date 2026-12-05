// owns: root refs, event wiring, boot tail
// edit for: wiring, boot order
const $ = (id) => document.getElementById(id);

$('btn-new').addEventListener('click', () => app.newScene());
$('btn-solve').addEventListener('click', () => app.solve());
$('btn-mode').addEventListener('click', () => app.setMode(app.mode === 'playground' ? 'match' : 'playground'));
$('btn-hide').addEventListener('click', () => app.toggleUi(false));
$('hud-show').addEventListener('click', () => app.toggleUi(true));
$('matchGenerate').addEventListener('click', () => app.matchGenerate());
$('matchSolve').addEventListener('click', () => app.matchSolve());
$('matchRealign').addEventListener('click', () => app.matchRealign());

window.addEventListener('keydown', (e) => {
	const t = e.target;
	if (t && t.tagName === 'INPUT' && t.type === 'text') return;
	if (e.key === 'h' || e.key === 'H') app.toggleUi();
});

app.startLoop(createRenderer($('canv')));
app.newScene();
app.toggleUi(true);
