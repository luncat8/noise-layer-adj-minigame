// owns: CPU reference renderer — playground compositing, tile upload, match drawing
// edit for: drawing, depth fade, shadows, match rendering
function createRenderer(canvas) {
	const ctx = canvas.getContext('2d');
	const tiles = new Map();
	const matchTiles = { lowerPattern: null, upperPattern: null };
	let vignette = null;
	let vw = 0;
	let vh = 0;

	const upload = (l, entry) => {
		if (!entry) {
			const tile = document.createElement('canvas');
			const shade = document.createElement('canvas');
			tile.width = tile.height = shade.width = shade.height = TILE;
			entry = { tile, tileCtx: tile.getContext('2d'), shade, shadeCtx: shade.getContext('2d'), pattern: null, shadePattern: null };
			tiles.set(l, entry);
		}
		entry.tileCtx.putImageData(new ImageData(l.pix, TILE, TILE), 0, 0);
		entry.shadeCtx.globalCompositeOperation = 'copy';
		entry.shadeCtx.drawImage(entry.tile, 0, 0);
		// source-atop keeps the hole shape: the shadow exists only where the layer has pixels.
		entry.shadeCtx.globalCompositeOperation = 'source-atop';
		entry.shadeCtx.fillStyle = '#000';
		entry.shadeCtx.fillRect(0, 0, TILE, TILE);
		entry.pattern = ctx.createPattern(entry.tile, 'repeat');
		entry.shadePattern = ctx.createPattern(entry.shade, 'repeat');
		l.dirty = false;
		return entry;
	};

	let curLayers = null;
	const dropStale = (entry, l) => {
		for (let i = 0; i < curLayers.length; i++) if (curLayers[i] === l) return;
		tiles.delete(l);
	};

	const resize = () => {
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const pw = Math.max(1, Math.round(canvas.clientWidth * dpr));
		const ph = Math.max(1, Math.round(canvas.clientHeight * dpr));
		if (canvas.width !== pw || canvas.height !== ph) {
			canvas.width = pw;
			canvas.height = ph;
			vignette = null;
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	};

	const drawTiled = (pattern, l, width, height, dx, dy) => {
		const k = (SPAN * l.scale) / TILE;
		ctx.save();
		ctx.translate(l.ox + dx, l.oy + dy);
		ctx.scale(k, k);
		ctx.fillStyle = pattern;
		ctx.fillRect((-l.ox - dx) / k, (-l.oy - dy) / k, width / k, height / k);
		ctx.restore();
	};

	const drawVignette = (w, h) => {
		if (!vignette || vw !== w || vh !== h) {
			vw = w;
			vh = h;
			const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
			g.addColorStop(0, 'rgba(0,0,0,0)');
			g.addColorStop(0.3, 'rgba(0,0,0,0)');
			g.addColorStop(0.9, 'rgba(0,0,0,0.3)');
			g.addColorStop(1, 'rgba(0,0,0,0.3)');
			vignette = g;
		}
		ctx.fillStyle = vignette;
		ctx.fillRect(0, 0, w, h);
	};

	const render = (world) => {
		resize();
		curLayers = world.layers;
		tiles.forEach(dropStale);
		const w = canvas.clientWidth;
		const h = canvas.clientHeight;
		ctx.globalAlpha = 1;
		ctx.fillStyle = world.bg;
		ctx.fillRect(0, 0, w, h);
		let drawn = 0;
		for (let i = world.layers.length - 1; i >= 0; i--) {
			const l = world.layers[i];
			if (!l.visible) continue;
			let e = tiles.get(l);
			if (!e || l.dirty) e = upload(l, e);
			// Deeper layers already on canvas fade toward bg before this layer lands.
			if (drawn++ > 0 && world.fade > 0) {
				ctx.globalAlpha = world.fade;
				ctx.fillStyle = world.bg;
				ctx.fillRect(0, 0, w, h);
			}
			// A drop shadow under a glowing layer would only muddy what it lightens.
			if (l.blend === 'normal' && world.shadow > 0) {
				ctx.globalAlpha = world.shadow * l.opacity;
				drawTiled(e.shadePattern, l, w, h, 7, 11);
			}
			ctx.globalAlpha = l.opacity;
			ctx.globalCompositeOperation = BLENDS[l.blend];
			drawTiled(e.pattern, l, w, h, 0, 0);
			ctx.globalCompositeOperation = 'source-over';
		}
		ctx.globalAlpha = 1;
		drawVignette(w, h);
	};

	const greyCanvas = (bytes, size) => {
		const c = document.createElement('canvas');
		c.width = c.height = size;
		const cx = c.getContext('2d');
		const img = new ImageData(size, size);
		for (let i = 0; i < bytes.length; i++) {
			img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = bytes[i];
			img.data[i * 4 + 3] = 255;
		}
		cx.putImageData(img, 0, 0);
		return c;
	};

	const refreshMatch = () => {
		if (!matchScene.generated || !matchScene.lower || !matchScene.upper) return;
		matchTiles.lowerPattern = ctx.createPattern(greyCanvas(matchScene.lower, matchScene.size), 'repeat');
		matchTiles.upperPattern = ctx.createPattern(greyCanvas(matchScene.upper, matchScene.size), 'repeat');
	};

	// Two repeating patterns translated by the layer offsets, upper at 50% alpha.
	const renderMatch = (s) => {
		resize();
		const w = canvas.clientWidth;
		const h = canvas.clientHeight;
		if (!matchTiles.lowerPattern || !matchTiles.upperPattern) return;
		ctx.save();
		ctx.translate(s.lx, s.ly);
		ctx.fillStyle = matchTiles.lowerPattern;
		ctx.fillRect(-s.lx, -s.ly, w, h);
		ctx.restore();
		ctx.save();
		ctx.globalAlpha = 0.5;
		ctx.translate(s.ux, s.uy);
		ctx.fillStyle = matchTiles.upperPattern;
		ctx.fillRect(-s.ux, -s.uy, w, h);
		ctx.restore();
		ctx.globalAlpha = 1;
	};

	// Rasterize the hidden word into a byte mask; the margin keeps glyphs off the tile seam.
	const wordMask = (size, word) => {
		const c = document.createElement('canvas');
		c.width = c.height = size;
		const cx = c.getContext('2d');
		const margin = size * 0.12;
		cx.fillStyle = '#fff';
		cx.textAlign = 'center';
		cx.textBaseline = 'middle';
		cx.letterSpacing = '0.1em';
		let font = Math.floor(size * 0.5);
		cx.font = 'bold ' + font + 'px Arial, Helvetica, sans-serif';
		const width = cx.measureText(word).width;
		if (width > size - 2 * margin) {
			font = Math.floor(font * (size - 2 * margin) / width);
			cx.font = 'bold ' + font + 'px Arial, Helvetica, sans-serif';
		}
		cx.fillText(word, size / 2, size / 2);
		const data = cx.getImageData(0, 0, size, size).data;
		const mask = new Uint8Array(size * size);
		for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 128 ? 1 : 0;
		return mask;
	};

	return { render, renderMatch, refreshMatch, wordMask, dispose: () => tiles.clear(), get presentation() { return "cpu"; } };
}

if (typeof module !== 'undefined') module.exports = { createRenderer };
