// owns: shared application state and boot wiring
// edit for: initialization and feature wiring
const $ = id => document.getElementById(id);
const app = {
	canvas: $('artCanvas'), context: $('artCanvas').getContext('2d'),
	layers: [], depth: 0.1, ratio: 1, lastTime: 0, paused: false, editing: null, erasing: false, mode: 'playground'
};

function resetComposition() {
	const vectors = [[12, 5], [-8, 13], [10, -10], [-12, -6]];
	app.depth = 0.1;
	$('depthInput').value = 10;
	$('depthValue').textContent = '10%';
	app.layers = vectors.map((vector, index) => {
		const canvas = document.createElement('canvas');
		const renderCanvas = document.createElement('canvas');
		canvas.width = canvas.height = renderCanvas.width = renderCanvas.height = 256;
		const layer = { index, canvas, renderCanvas, pattern: null, distribution: 'white', color: 'gray', holeSize: 32, visible: true, x: 0, y: 0, vx: vector[0], vy: vector[1] };
		generateTile(layer);
		refreshLayer(layer);
		return layer;
	});
	populateLayers();
}

function setMode(mode) {
	app.mode = mode;
	$('playgroundPanel').hidden = mode !== 'playground';
	$('matchPanel').hidden = mode !== 'match';
	document.querySelectorAll('.mode-switch button').forEach(button => button.classList.toggle('active', button.dataset.mode === mode));
	if (mode === 'match' && !matchScene.generated) generateMatch();
}

function initControls() {
	$('depthInput').addEventListener('input', event => {
		app.depth = Number(event.target.value) / 100;
		$('depthValue').textContent = event.target.value + '%';
		for (const layer of app.layers) refreshLayer(layer);
	});
	$('pauseButton').addEventListener('click', event => {
		app.paused = !app.paused;
		event.currentTarget.textContent = app.paused ? '▶' : 'Ⅱ';
		event.currentTarget.setAttribute('aria-label', app.paused ? 'Play animation' : 'Pause animation');
	});
	$('resetButton').addEventListener('click', resetComposition);
}

initControls();
initEditor();
initMatchUI();
resetComposition();
resizeArtwork();
new ResizeObserver(resizeArtwork).observe(app.canvas);
document.querySelectorAll('.mode-switch button').forEach(button => button.addEventListener('click', () => setMode(button.dataset.mode)));
setMode('playground');
requestAnimationFrame(renderFrame);
