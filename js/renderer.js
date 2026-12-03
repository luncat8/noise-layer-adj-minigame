// owns: canvas compositing, moving tile patterns and global depth dimming
// edit for: rendering, resolution limits, animation timing
const Renderer = {
	shadePixels(pixels, dimming) {
		const brightness = 1 - dimming;
		for (let i = 0; i < pixels.length; i += 4) {
			pixels[i] = Math.round(pixels[i] * brightness);
			pixels[i + 1] = Math.round(pixels[i + 1] * brightness);
			pixels[i + 2] = Math.round(pixels[i + 2] * brightness);
		}
	},
	create(canvas, scene) {
		const context = canvas.getContext('2d', { alpha: false });
		const cache = scene.layers.map(() => ({ revision: -1, dimming: -1, pattern: null,
			shaded: document.createElement('canvas') }));
		let lastTime = 0;
		let width = 0;
		let height = 0;
		function resize() {
			const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
			width = window.innerWidth;
			height = window.innerHeight;
			canvas.width = Math.round(width * ratio);
			canvas.height = Math.round(height * ratio);
			context.setTransform(ratio, 0, 0, ratio, 0, 0);
		}
		function refresh(layer, item, depth) {
			const dimming = Math.min(1, depth * scene.depthFade);
			if (item.revision === layer.revision && item.dimming === dimming) return;
			item.shaded.width = item.shaded.height = layer.tile.width;
			const shadedContext = item.shaded.getContext('2d');
			const image = layer.tile.getContext('2d').getImageData(0, 0, layer.tile.width, layer.tile.height);
			// Shade straight RGB, leaving every alpha byte and the editable source untouched.
			Renderer.shadePixels(image.data, dimming);
			shadedContext.putImageData(image, 0, 0);
			item.pattern = context.createPattern(item.shaded, 'repeat');
			item.revision = layer.revision;
			item.dimming = dimming;
		}
		function draw() {
			context.fillStyle = '#101f25';
			context.fillRect(0, 0, width, height);
			for (let i = scene.layers.length - 1; i >= 0; i--) {
				const layer = scene.layers[i];
				refresh(layer, cache[i], i);
				context.globalAlpha = layer.opacity;
				context.translate(layer.x, layer.y);
				context.fillStyle = cache[i].pattern;
				context.fillRect(-layer.x, -layer.y, width, height);
				context.translate(-layer.x, -layer.y);
			}
			context.globalAlpha = 1;
		}
		function frame(time) {
			const seconds = lastTime ? Math.min((time - lastTime) / 1000, .05) : 0;
			lastTime = time;
			scene.step(seconds);
			draw();
			requestAnimationFrame(frame);
		}
		window.addEventListener('resize', resize);
		document.addEventListener('visibilitychange', () => { lastTime = 0; });
		resize();
		return { start() { requestAnimationFrame(frame); }, draw };
	}
};
if (typeof module !== 'undefined') module.exports = Renderer;
