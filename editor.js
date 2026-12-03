// owns: texture editor and wrapped brush strokes
// edit for: paint tools, brush controls, and editor interactions
function openEditor(layer) {
	app.editing = layer;
	$('editorLayerLabel').textContent = 'LAYER ' + String(layer.index + 1).padStart(2, '0');
	updateEditorPreview();
	$('editorDialog').showModal();
}

function updateEditorPreview() {
	const ctx = $('editorCanvas').getContext('2d');
	ctx.clearRect(0, 0, 256, 256);
	ctx.drawImage(app.editing.canvas, 0, 0);
}

function brushPoint(event) {
	const rect = $('editorCanvas').getBoundingClientRect();
	return { x: (event.clientX - rect.left) * 256 / rect.width, y: (event.clientY - rect.top) * 256 / rect.height };
}

function paintStroke(from, to) {
	const ctx = app.editing.canvas.getContext('2d');
	ctx.save();
	ctx.globalCompositeOperation = app.erasing ? 'destination-out' : 'source-over';
	ctx.globalAlpha = Number($('brushOpacity').value) / 100;
	ctx.strokeStyle = $('brushColor').value;
	ctx.lineWidth = Number($('brushSize').value);
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	for (let y = -256; y <= 256; y += 256) {
		for (let x = -256; x <= 256; x += 256) {
			ctx.beginPath();
			ctx.moveTo(from.x + x, from.y + y);
			ctx.lineTo(to.x + x + 0.001, to.y + y);
			ctx.stroke();
		}
	}
	ctx.restore();
	refreshLayer(app.editing);
	updateEditorPreview();
}

function initEditor() {
	const canvas = $('editorCanvas');
	let last = null;
	canvas.addEventListener('pointerdown', event => {
		if (event.button !== 0) return;
		canvas.setPointerCapture(event.pointerId);
		last = brushPoint(event);
		paintStroke(last, last);
	});
	canvas.addEventListener('pointermove', event => {
		if (!last) return;
		const point = brushPoint(event);
		paintStroke(last, point);
		last = point;
	});
	canvas.addEventListener('pointerup', () => { last = null; });
	canvas.addEventListener('pointercancel', () => { last = null; });
	$('closeEditor').addEventListener('click', () => $('editorDialog').close());
	$('doneEditor').addEventListener('click', () => $('editorDialog').close());
	$('paintTool').addEventListener('click', () => setBrushTool(false));
	$('eraseTool').addEventListener('click', () => setBrushTool(true));
	$('brushSize').addEventListener('input', () => { $('brushSizeValue').textContent = $('brushSize').value + ' px'; });
	$('brushOpacity').addEventListener('input', () => { $('brushOpacityValue').textContent = $('brushOpacity').value + '%'; });
	$('regenerateEditor').addEventListener('click', () => {
		generateTile(app.editing);
		refreshLayer(app.editing);
		updateEditorPreview();
	});
}

function setBrushTool(erasing) {
	app.erasing = erasing;
	$('paintTool').classList.toggle('active', !erasing);
	$('eraseTool').classList.toggle('active', erasing);
}
