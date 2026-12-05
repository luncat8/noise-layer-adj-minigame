// owns: CPU reference renderer — playground compositing, tile upload, match drawing
// edit for: drawing, depth fade, shadows, match rendering
function createRenderer(canvas) {
	const ctx = canvas.getContext('2d');
	const tiles = new Map(); // layer -> { pattern, shadePattern }
	const matchTiles = { lowerPattern: null, upperPattern: null };
	let vignette = null;
	let vw = 0;
	let vh = 0;

	const layerCanvas = (bytes) => {
		const c = document.createElement('canvas');
		c.width = c.height = TILE;
		c.getContext('2d').putImageData(new ImageData(bytes, TILE, TILE), 0, 0);
		return c;
	};

	const shaded = (source) => {
		const c = document.createElement('canvas');
		c.width = c.height = TILE;
		const cx = c.getContext('2d');
		cx.drawImage(source, 0, 0);
		// source-atop keeps the hole shape: the shadow exists only where the layer has pixels.
		cx.globalCompositeOperation = 'source-atop';
		cx.fillStyle = '#000';
		cx.fillRect(0, 0, TILE, TILE);
		return c;
	};

	const upload = (l) => {
		const tile = layerCanvas(l.pix);
		const entry = { pattern: ctx.createPattern(tile, 'repeat'), shadePattern: ctx.createPattern(shaded(tile), 'repeat') };
		tiles.set(l, entry);
		l.dirty = false;
		return entry;
	};

	// Drop textures of layers that no longer exist; deletion during forEach is safe for Maps.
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

	// One repeating tile pattern covering the viewport: translate by the layer
	// offset, scale texels to screen size, fill the inverse-mapped rect.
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
		for (let i = world.layers.length - 1; i >= 0; i--) {
			const l = world.layers[i];
			if (!l.visible) continue;
			let e = tiles.get(l);
			if (!e || l.dirty) e = upload(l);
			// Everything already drawn fades toward the background before this
			// layer lands, so deeper layers sit closer to it.
			ctx.globalAlpha = world.fade;
			ctx.fillStyle = world.bg;
			ctx.fillRect(0, 0, w, h);
			ctx.globalAlpha = world.shadow * l.opacity;
			drawTiled(e.shadePattern, l, w, h, 7, 11);
			ctx.globalAlpha = l.opacity;
			drawTiled(e.pattern, l, w, h, 0, 0);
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

	// Rebuild match patterns after the scene tiles change (generate, size switch, restore).
	const refreshMatch = () => {
		matchTiles.lowerPattern = ctx.createPattern(greyCanvas(matchScene.lower, matchScene.size), 'repeat');
		matchTiles.upperPattern = ctx.createPattern(greyCanvas(matchScene.upper, matchScene.size), 'repeat');
	};

	// The match is two repeating patterns translated by the layer offsets, upper at 50% alpha.
	const renderMatch = (s) => {
		resize();
		const w = canvas.clientWidth;
		const h = canvas.clientHeight;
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

	return { render, renderMatch, refreshMatch, wordMask };
}

if (typeof module !== 'undefined') module.exports = { createRenderer };
