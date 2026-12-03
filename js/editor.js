// owns: tile preview, wrapped brush strokes and brush controls
// edit for: painting gestures, brush settings and editor refresh
const TextureEditor = {
	create(canvas, scene, byId, onPaint) {
		const context = canvas.getContext('2d');
		const color = byId('brush-color');
		const mode = byId('brush-mode');
		const size = byId('brush-size');
		const alpha = byId('brush-alpha');
		let pointer = null;
		let lastX = 0;
		let lastY = 0;
		function refresh() {
			canvas.width = canvas.height = scene.size();
			context.clearRect(0, 0, canvas.width, canvas.height);
			context.drawImage(scene.current().tile, 0, 0);
		}
		function paint(event, first) {
			const bounds = canvas.getBoundingClientRect();
			const x = Math.max(0, Math.min(scene.size(), (event.clientX - bounds.left) * scene.size() / bounds.width));
			const y = Math.max(0, Math.min(scene.size(), (event.clientY - bounds.top) * scene.size() / bounds.height));
			const radius = Number(size.value) / 2;
			const dx = x - lastX;
			const dy = y - lastY;
			const steps = first ? 1 : Math.max(1, Math.ceil(Math.hypot(dx, dy) / Math.max(1, radius * .35)));
			for (let step = 1; step <= steps; step++) {
				const px = first ? x : lastX + dx * step / steps;
				const py = first ? y : lastY + dy * step / steps;
				TextureEngine.stamp(scene.current(), px, py, radius, color.value, Number(alpha.value) / 100, mode.value === 'erase');
			}
			lastX = x;
			lastY = y;
			refresh();
			onPaint();
		}
		canvas.addEventListener('pointerdown', event => {
			if (pointer !== null || event.button !== 0) return;
			pointer = event.pointerId;
			canvas.setPointerCapture(pointer);
			paint(event, true);
		});
		canvas.addEventListener('pointermove', event => {
			if (event.pointerId === pointer) paint(event, false);
		});
		function end(event) {
			if (event.pointerId === pointer) pointer = null;
		}
		canvas.addEventListener('pointerup', end);
		canvas.addEventListener('pointercancel', end);
		canvas.addEventListener('lostpointercapture', end);
		size.addEventListener('input', () => { byId('brush-size-value').textContent = size.value + ' px'; });
		alpha.addEventListener('input', () => { byId('brush-alpha-value').textContent = alpha.value + '%'; });
		return { refresh };
	}
};
