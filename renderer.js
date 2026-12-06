// owns: CPU reference renderer — playground compositing, tile upload, match drawing
// edit for: drawing, depth fade, shadows, match rendering
function createRenderer(canvas) {
	const ctx = canvas.getContext('2d');
	const tiles = new Map();
	const matchTiles = { lowerPattern: null, upperPattern: null };
	let vignette = null;
	let vw = 0;
	let vh = 0;

	let curLayers = null;
	let emi = null;
	let emiCtx = null;
	let backgroundGradient = null, backgroundWidth = 0, backgroundHeight = 0;
	const carrierScratch = {};
	const noLighting = { dim: false, background: false, deep: false };
	const lightScratch = [];
	let emiDyn = null, emiDynCtx = null;
	const glowCache = new Map();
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
		l.lightAnchor = lightAnchorFor(l.pix, TILE, l.lightAnchor);
		entry.emit = null;
		entry.covOpacity = undefined;
		entry.emitMaskOpacity = undefined;
		l.dirty = false;
		return entry;
	};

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

	const drawTiled = (pattern, l, width, height, dx, dy, target = ctx) => {
		const k = (SPAN * l.scale) / TILE;
		target.save();
		target.translate(l.ox + dx, l.oy + dy);
		target.scale(k, k);
		target.fillStyle = pattern;
		target.fillRect((-l.ox - dx) / k, (-l.oy - dy) / k, width / k, height / k);
		target.restore();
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
		const L = world.lighting || noLighting;
		const lights = collectLights(world, lightScratch);
		const active = L.background || L.deep || lights.length > 0;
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
		// Ambient dim scales only the non-emissive surface; emission is added after.
		if (L.dim) {
			ctx.globalAlpha = 0.8;
			ctx.globalCompositeOperation = 'source-over';
			ctx.fillStyle = '#000';
			ctx.fillRect(0, 0, w, h);
			ctx.globalAlpha = 1;
		}
		if (active) compositeEmission(world, L, lights, w, h);
	};

	// Coverage mask whose alpha = tileAlpha * layer opacity, cached per entry/opacity.
	const coverageFor = (entry, opacity) => {
		if (!entry.cov) {
			entry.cov = document.createElement('canvas');
			entry.cov.width = entry.cov.height = TILE;
			entry.covCtx = entry.cov.getContext('2d');
		}
		if (entry.covOpacity !== opacity) {
			entry.covCtx.globalCompositeOperation = 'copy';
			entry.covCtx.globalAlpha = opacity;
			entry.covCtx.drawImage(entry.tile, 0, 0);
			entry.covCtx.globalAlpha = 1;
			entry.covPattern = emiCtx.createPattern(entry.cov, 'repeat');
			entry.covOpacity = opacity;
		}
		return entry.covPattern;
	};

	// Warm radial patch centred on the tile, cached once per entry.
	const emitterPatchFor = (entry, l) => {
		if (!entry.emit) {
			entry.emit = document.createElement('canvas');
			entry.emit.width = entry.emit.height = TILE;
			const c = entry.emit.getContext('2d');
			const ax = l.lightAnchor[0] * TILE, ay = l.lightAnchor[1] * TILE;
			const r = TILE * 0.35;
			for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
				const cx = ax + x * TILE, cy = ay + y * TILE;
				const g = c.createRadialGradient(cx, cy, 0, cx, cy, r);
				g.addColorStop(0, 'rgba(255, 232, 180, 1)');
				g.addColorStop(0.5, 'rgba(255, 200, 130, 0.6)');
				g.addColorStop(1, 'rgba(255, 180, 110, 0)');
				c.fillStyle = g;
				c.fillRect(0, 0, TILE, TILE);
			}
		}
		return entry.emit;
	};

	// Emitter patch clipped to the carrier's solid pixels (alpha * opacity).
	const maskedEmitterFor = (entry, l) => {
		const opacity = l.opacity;
		if (!entry.emitMasked) {
			entry.emitMasked = document.createElement('canvas');
			entry.emitMasked.width = entry.emitMasked.height = TILE;
		}
		if (entry.emitMaskOpacity !== opacity) {
			const mc = entry.emitMasked.getContext('2d');
			mc.globalCompositeOperation = 'copy';
			mc.drawImage(emitterPatchFor(entry, l), 0, 0);
			mc.globalCompositeOperation = 'destination-in';
			mc.drawImage(entry.cov, 0, 0);
			mc.globalCompositeOperation = 'source-over';
			entry.emitPattern = emiCtx.createPattern(entry.emitMasked, 'repeat');
			entry.emitMaskOpacity = opacity;
		}
		return entry.emitPattern;
	};

	const drawBackgroundEmitter = (c, w, h) => {
		if (!backgroundGradient || w !== backgroundWidth || h !== backgroundHeight) {
			backgroundWidth = w; backgroundHeight = h;
			const s = backgroundSource(w, h);
			const g = c.createRadialGradient(s.cx, s.cy, 0, s.cx, s.cy, s.radius);
			g.addColorStop(0, 'rgba(255, 224, 170, 1)');
			g.addColorStop(0.5, 'rgba(255, 196, 124, 0.55)');
			g.addColorStop(1, 'rgba(255, 176, 96, 0)');
			backgroundGradient = g;
		}
		c.fillStyle = backgroundGradient;
		c.fillRect(0, 0, w, h);
	};

	// Attenuate E by (1 - alpha*opacity) using the layer's actual tile transform.
	const attenuateEmission = (c, entry, l, w, h) => {
		c.globalCompositeOperation = 'destination-out';
		c.globalAlpha = 1;
		drawTiled(coverageFor(entry, l.opacity), l, w, h, 0, 0, c);
		c.globalCompositeOperation = 'source-over';
	};

	const addCarrierEmission = (c, entry, l, w, h) => {
		c.globalCompositeOperation = 'lighter';
		c.globalAlpha = 1;
		drawTiled(maskedEmitterFor(entry, l), l, w, h, 0, 0, c);
		c.globalCompositeOperation = 'source-over';
	};

	// Warm radial sprite, tinted per light colour, brightness scaled at draw time.
	const glowSpriteFor = (color) => {
		let c = glowCache.get(color);
		if (c) return c;
		c = document.createElement('canvas');
		c.width = c.height = 128;
		const g = c.getContext('2d');
		const [r, gr, b] = hexToRgb01(color);
		const rr = r * 255 | 0, gg = gr * 255 | 0, bb = b * 255 | 0;
		const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
		grad.addColorStop(0, `rgba(${rr},${gg},${bb},1)`);
		grad.addColorStop(0.5, `rgba(${rr},${gg},${bb},0.45)`);
		grad.addColorStop(1, `rgba(${rr},${gg},${bb},0)`);
		g.fillStyle = grad;
		g.fillRect(0, 0, 128, 128);
		glowCache.set(color, c);
		return c;
	};

	// Keep emission out of the surface fade, shadow, vignette and ambient paths.
	const compositeEmission = (world, L, lights, w, h) => {
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		if (!emi) { emi = document.createElement('canvas'); emiCtx = emi.getContext('2d'); }
		if (emi.width !== canvas.width || emi.height !== canvas.height) {
			emi.width = canvas.width;
			emi.height = canvas.height;
		}
		emiCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
		emiCtx.clearRect(0, 0, w, h);
		emiCtx.globalAlpha = 1;
		emiCtx.globalCompositeOperation = 'source-over';
		if (L.background) drawBackgroundEmitter(emiCtx, w, h);
		const carrier = pickCarrier(world, carrierScratch);
		const carrierIndex = carrier ? carrier.index : -1;
		for (let i = world.layers.length - 1; i >= 0; i--) {
			const l = world.layers[i];
			if (!l.visible) continue;
			const e = tiles.get(l);
			if (!e) continue;
			attenuateEmission(emiCtx, e, l, w, h);
			if (i === carrierIndex && L.deep) addCarrierEmission(emiCtx, e, l, w, h);
		}
		ctx.globalCompositeOperation = 'lighter';
		ctx.drawImage(emi, 0, 0, w, h);
		ctx.globalCompositeOperation = 'source-over';
		if (lights.length) compositeDynamic(world, lights, w, h);
	};

	// Each light is built into its own buffer so the ambient emission above is
	// never carved by its shadows. Layers in front of a light (smaller depth) carve
	// the glow with their coverage shifted away from the light; the glow is added at
	// the deepest front layer so nearer layers cast the shadow, and lights with no
	// front layer (above all) are added untouched at the end.
	const compositeDynamic = (world, lights, w, h) => {
		if (!emiDyn) { emiDyn = document.createElement('canvas'); emiDynCtx = emiDyn.getContext('2d'); }
		if (emiDyn.width !== canvas.width || emiDyn.height !== canvas.height) {
			emiDyn.width = canvas.width; emiDyn.height = canvas.height;
		}
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		emiDynCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
		emiDynCtx.clearRect(0, 0, w, h);
		emiDynCtx.globalAlpha = 1;
		const n = world.layers.length;
		const cx = w / 2, cy = h / 2, minDim = Math.min(w, h);
		const frontDepth = layerDepth(0, n);
		for (let i = n - 1; i >= 0; i--) {
			const l = world.layers[i];
			if (!l.visible) continue;
			const e = tiles.get(l);
			if (!e) continue;
			const d = layerDepth(i, n);
			const nd = i < n - 1 ? layerDepth(i + 1, n) : 2;
			const cov = coverageFor(e, l.opacity);
			for (const lt of lights) {
				if (d >= lt.z) continue;
				const dirx = cx - lt.x * w, diry = cy - lt.y * h;
				const dl = Math.hypot(dirx, diry) || 1;
				const sh = (lt.z - d) * 0.5 * minDim;
				emiDynCtx.globalCompositeOperation = 'destination-out';
				drawTiled(cov, l, w, h, dirx / dl * sh, diry / dl * sh, emiDynCtx);
				if (i === n - 1 || nd >= lt.z) stampGlow(lt, w, h, minDim);
			}
		}
		for (const lt of lights) {
			if (lt.z <= frontDepth) stampGlow(lt, w, h, minDim);
		}
		ctx.globalCompositeOperation = 'lighter';
		ctx.drawImage(emiDyn, 0, 0, w, h);
		ctx.globalCompositeOperation = 'source-over';
		ctx.globalAlpha = 1;
	};

	const stampGlow = (lt, w, h, minDim) => {
		const rp = lt.radius * minDim;
		emiDynCtx.globalCompositeOperation = 'lighter';
		emiDynCtx.globalAlpha = lt.intensity;
		emiDynCtx.drawImage(glowSpriteFor(lt.color), lt.x * w - rp, lt.y * h - rp, rp * 2, rp * 2);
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

	return { render, renderMatch, refreshMatch, wordMask, dispose: () => tiles.clear(), get presentation() { return "cpu"; } };
}

if (typeof module !== 'undefined') module.exports = { createRenderer };
