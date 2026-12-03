// owns: compositing, animation, and depth dimming
// edit for: tile rendering and animation timing
function refreshLayer(layer) {
	const ctx = layer.renderCanvas.getContext('2d');
	ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
	ctx.drawImage(layer.canvas, 0, 0);
	const dim = Math.min(1, app.depth * layer.index);
	if (dim > 0) {
		ctx.globalCompositeOperation = 'source-atop';
		ctx.fillStyle = 'rgba(0,0,0,' + dim + ')';
		ctx.fillRect(0, 0, layer.canvas.width, layer.canvas.height);
		ctx.globalCompositeOperation = 'source-over';
	}
	layer.pattern = app.context.createPattern(layer.renderCanvas, 'repeat');
}

function resizeArtwork() {
	const rect = app.canvas.getBoundingClientRect();
	const ratio = window.devicePixelRatio || 1;
	app.canvas.width = Math.max(1, Math.round(rect.width * ratio));
	app.canvas.height = Math.max(1, Math.round(rect.height * ratio));
	app.ratio = ratio;
}

function renderFrame(time) {
	const elapsed = app.lastTime ? Math.min((time - app.lastTime) / 1000, 0.1) : 0;
	app.lastTime = time;
	const ctx = app.context;
	ctx.setTransform(app.ratio, 0, 0, app.ratio, 0, 0);
	const width = app.canvas.width / app.ratio;
	const height = app.canvas.height / app.ratio;
	ctx.fillStyle = '#080a08';
	ctx.fillRect(0, 0, width, height);
	if (app.mode === 'match') {
		matchUpdate(elapsed);
		matchRender(ctx, width, height);
		matchControlsFrame(elapsed);
	} else {
		for (let i = app.layers.length - 1; i >= 0; i--) {
			const layer = app.layers[i];
			if (!layer.visible) continue;
			if (!app.paused) {
				layer.x = (layer.x + layer.vx * elapsed) % layer.canvas.width;
				layer.y = (layer.y + layer.vy * elapsed) % layer.canvas.height;
			}
			ctx.save();
			ctx.translate(layer.x, layer.y);
			ctx.fillStyle = layer.pattern;
			ctx.fillRect(-layer.x, -layer.y, width, height);
			ctx.restore();
		}
	}
	requestAnimationFrame(renderFrame);
}
