// owns: layer controls, motion-vector gestures, playback and focus mode
// edit for: settings binding, selection, motion UI and studio visibility
const StudioControls = {
	create(scene, byId, onMaterialChange, onSelect) {
		const buttons = [];
		const previews = [];
		const vector = byId('vector-pad');
		const vectorContext = vector.getContext('2d');
		let vectorPointer = null;
		function refreshPreviews() {
			for (let i = 0; i < previews.length; i++) {
				const context = previews[i].getContext('2d');
				context.clearRect(0, 0, 96, 60);
				context.drawImage(scene.layers[i].tile, 0, 0, 96, 60);
			}
		}
		function drawVector() {
			const layer = scene.current();
			const x = 70 + layer.vx * .75;
			const y = 50 + layer.vy * .75;
			vectorContext.clearRect(0, 0, 140, 100);
			vectorContext.strokeStyle = '#ffffff12';
			vectorContext.lineWidth = 1;
			vectorContext.beginPath();
			vectorContext.moveTo(70, 8); vectorContext.lineTo(70, 92);
			vectorContext.moveTo(10, 50); vectorContext.lineTo(130, 50);
			vectorContext.stroke();
			vectorContext.strokeStyle = '#d4e7a5';
			vectorContext.lineWidth = 1.5;
			vectorContext.beginPath();
			vectorContext.moveTo(70, 50); vectorContext.lineTo(x, y);
			const angle = Math.atan2(y - 50, x - 70);
			if (layer.vx || layer.vy) {
				vectorContext.moveTo(x - 7 * Math.cos(angle - .5), y - 7 * Math.sin(angle - .5));
				vectorContext.lineTo(x, y);
				vectorContext.lineTo(x - 7 * Math.cos(angle + .5), y - 7 * Math.sin(angle + .5));
			}
			vectorContext.stroke();
			vectorContext.fillStyle = '#d4e7a5';
			vectorContext.beginPath(); vectorContext.arc(70, 50, 2.5, 0, Math.PI * 2); vectorContext.fill();
			const speed = Math.hypot(layer.vx, layer.vy).toFixed(1);
			const degrees = (Math.round(Math.atan2(layer.vy, layer.vx) * 180 / Math.PI) + 360) % 360;
			byId('vector-value').textContent = speed + ' PX/S · ' + degrees + '°';
			vector.setAttribute('aria-valuenow', speed);
			vector.setAttribute('aria-valuetext', speed + ' pixels per second, ' + degrees + ' degrees clockwise from right');
		}
		function refresh() {
			const layer = scene.current();
			for (let i = 0; i < buttons.length; i++) buttons[i].setAttribute('aria-pressed', String(i === layer.index));
			byId('selected-name').textContent = 'LAYER 0' + (layer.index + 1);
			byId('noise-kind').value = layer.kind;
			byId('color-mode').value = layer.color;
			byId('hole-amount').value = Math.round(layer.holes * 100);
			byId('layer-opacity').value = Math.round(layer.opacity * 100);
			byId('depth-fade').value = Math.round(scene.depthFade * 100);
			byId('hole-value').value = Math.round(layer.holes * 100) + '%';
			byId('opacity-value').value = Math.round(layer.opacity * 100) + '%';
			byId('fade-value').value = Math.round(scene.depthFade * 100) + '% / layer';
			drawVector();
			refreshPreviews();
		}
		function materialChanged() {
			scene.regenerate(false);
			onMaterialChange();
			refresh();
		}
		for (let i = 0; i < scene.layers.length; i++) {
			const button = document.createElement('button');
			button.type = 'button';
			button.className = 'layer-button';
			button.setAttribute('aria-label', 'Edit layer ' + (i + 1) + (i === 0 ? ', front' : ''));
			const preview = document.createElement('canvas');
			preview.width = 96; preview.height = 60;
			const label = document.createElement('span');
			label.textContent = '0' + (i + 1) + (i === 0 ? ' / top' : '');
			button.append(preview, label);
			button.addEventListener('click', () => { scene.select(i); refresh(); onSelect(); });
			byId('layer-list').append(button);
			buttons.push(button); previews.push(preview);
		}
		byId('noise-kind').addEventListener('change', event => { scene.current().kind = event.target.value; materialChanged(); });
		byId('color-mode').addEventListener('change', event => { scene.current().color = event.target.value; materialChanged(); });
		byId('hole-amount').addEventListener('input', event => { scene.current().holes = Number(event.target.value) / 100; materialChanged(); });
		byId('layer-opacity').addEventListener('input', event => { scene.current().opacity = Number(event.target.value) / 100; refresh(); });
		byId('depth-fade').addEventListener('input', event => { scene.depthFade = Number(event.target.value) / 100; refresh(); });
		byId('regenerate').addEventListener('click', () => { scene.regenerate(); onMaterialChange(); refresh(); });
		byId('tile-size').addEventListener('change', event => {
			scene.resize(Number(event.target.value)); onMaterialChange(); refresh();
		});
		function playback() {
			byId('play-toggle').textContent = scene.isPlaying() ? 'Pause motion' : 'Resume motion';
			byId('motion-status').textContent = scene.isPlaying() ? '4 layers · seamless motion' : 'Motion paused · take your time';
		}
		byId('play-toggle').addEventListener('click', () => { scene.toggle(); playback(); });
		function focus(enabled) {
			document.body.classList.toggle('focus-mode', enabled);
			byId('focus-return').hidden = !enabled;
			byId(enabled ? 'focus-return' : 'focus-toggle').focus();
		}
		byId('focus-toggle').addEventListener('click', () => { focus(true); });
		byId('focus-return').addEventListener('click', () => { focus(false); });
		document.addEventListener('keydown', event => { if (event.key === 'Escape') focus(false); });
		function setVector(event) {
			const bounds = vector.getBoundingClientRect();
			const layer = scene.current();
			layer.vx = Math.round(Math.max(-60, Math.min(60, (event.clientX - bounds.left) * 140 / bounds.width - 70)) / .75);
			layer.vy = Math.round(Math.max(-40, Math.min(40, (event.clientY - bounds.top) * 100 / bounds.height - 50)) / .75);
			drawVector();
		}
		vector.addEventListener('pointerdown', event => {
			if (vectorPointer !== null || event.button !== 0) return;
			vectorPointer = event.pointerId; vector.setPointerCapture(vectorPointer); setVector(event);
		});
		vector.addEventListener('pointermove', event => { if (event.pointerId === vectorPointer) setVector(event); });
		function endVector(event) { if (event.pointerId === vectorPointer) vectorPointer = null; }
		vector.addEventListener('pointerup', endVector);
		vector.addEventListener('pointercancel', endVector);
		vector.addEventListener('lostpointercapture', endVector);
		vector.addEventListener('keydown', event => {
			const layer = scene.current();
			const step = event.shiftKey ? 10 : 1;
			if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(event.key)) return;
			event.preventDefault();
			if (event.key === 'Home') { layer.vx = 0; layer.vy = 0; }
			if (event.key === 'ArrowLeft') layer.vx = Math.max(-80, layer.vx - step);
			if (event.key === 'ArrowRight') layer.vx = Math.min(80, layer.vx + step);
			if (event.key === 'ArrowUp') layer.vy = Math.max(-53, layer.vy - step);
			if (event.key === 'ArrowDown') layer.vy = Math.min(53, layer.vy + step);
			drawVector();
		});
		byId('stop-layer').addEventListener('click', () => { scene.current().vx = 0; scene.current().vy = 0; drawVector(); });
		playback(); refresh();
		return { refreshPreviews };
	}
};
