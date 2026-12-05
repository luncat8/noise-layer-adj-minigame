// owns: layer controls and motion-vector interaction
// edit for: control behavior and layer table
function drawVector(layer, canvas, label) {
	const ctx = canvas.getContext('2d');
	ctx.clearRect(0, 0, 58, 58);
	ctx.strokeStyle = '#45503e';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(29, 5); ctx.lineTo(29, 53); ctx.moveTo(5, 29); ctx.lineTo(53, 29); ctx.stroke();
	const x = 29 + layer.vx / 50 * 23;
	const y = 29 + layer.vy / 50 * 23;
	ctx.strokeStyle = '#c6e47b'; ctx.fillStyle = '#c6e47b'; ctx.lineWidth = 2;
	ctx.beginPath(); ctx.moveTo(29, 29); ctx.lineTo(x, y); ctx.stroke();
	ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
	const speed = Math.round(Math.hypot(layer.vx, layer.vy));
	const angle = speed ? (Math.round(Math.atan2(layer.vy, layer.vx) * 180 / Math.PI) + 360) % 360 : 0;
	label.innerHTML = '<strong>' + speed + ' px/s</strong>' + angle + '° direction';
	canvas.setAttribute('aria-label', 'Layer ' + (layer.index + 1) + ' motion vector, ' + speed + ' pixels per second, ' + angle + ' degrees. Drag or use arrow keys.');
}

function bindVector(layer, canvas, label) {
	function setPoint(event) {
		const rect = canvas.getBoundingClientRect();
		let x = ((event.clientX - rect.left) / rect.width * 58 - 29) / 23;
		let y = ((event.clientY - rect.top) / rect.height * 58 - 29) / 23;
		const length = Math.hypot(x, y);
		if (length > 1) { x /= length; y /= length; }
		layer.vx = Math.round(x * 50); layer.vy = Math.round(y * 50);
		drawVector(layer, canvas, label);
	}
	canvas.addEventListener('pointerdown', event => { canvas.setPointerCapture(event.pointerId); setPoint(event); });
	canvas.addEventListener('pointermove', event => { if (canvas.hasPointerCapture(event.pointerId)) setPoint(event); });
	canvas.addEventListener('keydown', event => {
		const delta = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] }[event.key];
		if (!delta) return;
		event.preventDefault();
		layer.vx += delta[0]; layer.vy += delta[1];
		const speed = Math.hypot(layer.vx, layer.vy);
		if (speed > 50) { layer.vx = layer.vx / speed * 50; layer.vy = layer.vy / speed * 50; }
		drawVector(layer, canvas, label);
	});
	drawVector(layer, canvas, label);
}

function buildLayerRow(layer) {
	const row = document.createElement('div');
	row.className = 'layer-row';
	row.innerHTML = '<div class="layer-name"><input class="visibility" type="checkbox" checked aria-label="Show layer ' + (layer.index + 1) + '"><span class="layer-number">' + String(layer.index + 1).padStart(2, '0') + '</span></div><select class="distribution" aria-label="Layer ' + (layer.index + 1) + ' texture"><option value="white">White</option><option value="brown">Brown</option></select><select class="color-mode" aria-label="Layer ' + (layer.index + 1) + ' color"><option value="gray">Grey</option><option value="rgb">RGB</option></select><div class="hole-control"><select aria-label="Layer ' + (layer.index + 1) + ' hole size"><option value="1">1</option><option value="8">8</option><option value="16">16</option><option value="32" selected>32</option><option value="64">64</option><option value="128">128</option></select></div><div class="vector-control"><canvas class="vector-pad" width="58" height="58" tabindex="0" role="img"></canvas><div class="vector-label"></div></div><button class="edit-button" type="button">Edit ↗</button>';
	row.querySelector('.visibility').checked = layer.visible;
	row.classList.toggle('is-hidden', !layer.visible);
	row.querySelector('.distribution').value = layer.distribution;
	row.querySelector('.color-mode').value = layer.color;
	row.querySelector('.hole-control select').value = layer.holeSize;
	row.querySelector('.visibility').addEventListener('change', event => { layer.visible = event.target.checked; row.classList.toggle('is-hidden', !layer.visible); });
	function changeTexture() {
		layer.distribution = row.querySelector('.distribution').value;
		layer.color = row.querySelector('.color-mode').value;
		layer.holeSize = Number(row.querySelector('.hole-control select').value);
		generateTile(layer); refreshLayer(layer);
	}
	row.querySelectorAll('select').forEach(select => select.addEventListener('change', changeTexture));
	row.querySelector('.edit-button').addEventListener('click', () => openEditor(layer));
	bindVector(layer, row.querySelector('.vector-pad'), row.querySelector('.vector-label'));
	return row;
}

function populateLayers() {
	const list = $('layerList');
	list.replaceChildren();
	for (const layer of app.layers) list.appendChild(buildLayerRow(layer));
}

function initControls() {
	$('depthInput').addEventListener('input', event => {
		app.depth = Number(event.target.value) / 100;
		$('depthValue').textContent = event.target.value + '%';
		for (const layer of app.layers) refreshLayer(layer);
	});
	$('pauseButton').addEventListener('click', () => {
		app.paused = !app.paused;
		syncPauseControl();
	});
	$('resetButton').addEventListener('click', resetComposition);
}

function syncPauseControl() {
	$('pauseButton').textContent = app.paused ? '▶' : 'Ⅱ';
	$('pauseButton').setAttribute('aria-label', app.paused ? 'Play animation' : 'Pause animation');
}
