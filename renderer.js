// owns: CPU reference renderer — playground compositing, tile upload, match drawing
// edit for: drawing, depth fade, shadows, dynamic lights, match rendering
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
	let lamp = null;
	let lampCtx = null;
	const lightScratch = { x: 0, y: 0, period: 0 };
	const pointGlows = new WeakMap();
	const radialGradients = new Map();
	const noLighting = { on: false, cursor: false, points: [] };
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
		entry.covOpacity = undefined;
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

	// Fills the device rect [x0, x0+width] x [y0, y0+height] through the layer transform.
	const drawTiled = (pattern, l, width, height, dx, dy, target = ctx, x0 = 0, y0 = 0) => {
		const k = (SPAN * l.scale) / TILE;
		target.save();
		target.translate(l.ox + dx, l.oy + dy);
		target.scale(k, k);
		target.fillStyle = pattern;
		target.fillRect((x0 - l.ox - dx) / k, (y0 - l.oy - dy) / k, width / k, height / k);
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
		compositeLights(world, w, h);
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
			entry.covPattern = lampCtx.createPattern(entry.cov, 'repeat');
			entry.covOpacity = opacity;
		}
		return entry.covPattern;
	};

	// Radius-1 radial gradient cached per colour; callers scale it into place.
	const radialFor = (color) => {
		let g = radialGradients.get(color);
		if (!g) {
			g = lampCtx.createRadialGradient(0, 0, 0, 0, 0, 1);
			g.addColorStop(0, color + 'ff');
			g.addColorStop(0.45, color + '8c');
			g.addColorStop(1, color + '00');
			radialGradients.set(color, g);
		}
		return g;
	};

	// Lamp patch cached per point in tile space, so it repeats with the material.
	// Radius follows the layer period; a rebuild only happens when scale or view changes.
	const glowFor = (point, layer, radius) => {
		const rTile = (radius * TILE) / (SPAN * layer.scale);
		let g = pointGlows.get(point);
		if (!g) {
			g = { canvas: document.createElement('canvas'), rTile: -1, color: null, pattern: null };
			g.canvas.width = g.canvas.height = TILE;
			pointGlows.set(point, g);
		}
		if (g.rTile !== rTile || g.color !== point.color) {
			const c = g.canvas.getContext('2d');
			c.globalCompositeOperation = 'copy';
			c.clearRect(0, 0, TILE, TILE);
			c.globalCompositeOperation = 'lighter';
			const ax = point.x * TILE;
			const ay = point.y * TILE;
			const grad = c.createRadialGradient(ax, ay, 0, ax, ay, rTile);
			grad.addColorStop(0, point.color + 'ff');
			grad.addColorStop(0.45, point.color + '8c');
			grad.addColorStop(1, point.color + '00');
			c.fillStyle = grad;
			for (let oy = -1; oy <= 1; oy++) {
				for (let ox = -1; ox <= 1; ox++) {
					const cx = ax + ox * TILE;
					const cy = ay + oy * TILE;
					if (cx < -rTile || cy < -rTile || cx > TILE + rTile || cy > TILE + rTile) continue;
					c.save();
					c.translate(cx - ax, cy - ay);
					c.fillRect(ax - rTile, ay - rTile, rTile * 2, rTile * 2);
					c.restore();
				}
			}
			c.globalCompositeOperation = 'source-over';
			g.rTile = rTile;
			g.color = point.color;
			g.pattern = lampCtx.createPattern(g.canvas, 'repeat');
		}
		return g.pattern;
	};

	// Project the occluder away from the lamp: scaling its plane about the lamp
	// by 1/c lands the silhouette where the shadow falls. The fill rect becomes
	// the viewport's pre-image so no screen corner escapes the punch-out.
	const drawScaled = (pattern, l, x, y, c, w, h, target) => {
		const s = 1 / c;
		const x0 = x * (1 - 1 / s);
		const y0 = y * (1 - 1 / s);
		target.save();
		target.translate(x, y);
		target.scale(s, s);
		target.translate(-x, -y);
		drawTiled(pattern, l, w / s, h / s, 0, 0, target, x0, y0);
		target.restore();
	};

	// One light's contribution: glow into the scratch buffer, then punch out every
	// layer in front — once at the pixel and once along the lamp ray (shadow).
	const emitOne = (world, layer, point, x, y, radius, color, depth, frontCount, w, h) => {
		const c = lampCtx;
		c.globalAlpha = 1;
		c.globalCompositeOperation = 'source-over';
		c.clearRect(0, 0, w, h);
		if (layer) drawTiled(glowFor(point, layer, radius), layer, w, h, 0, 0, c);
		else {
			c.save();
			c.translate(x, y);
			c.scale(radius, radius);
			c.fillStyle = radialFor(color);
			c.fillRect(-1, -1, 2, 2);
			c.restore();
		}
		c.globalCompositeOperation = 'destination-out';
		for (let j = 0; j < frontCount; j++) {
			const occl = world.layers[j];
			if (!occl.visible) continue;
			const entry = tiles.get(occl);
			if (!entry) continue;
			const cov = coverageFor(entry, occl.opacity);
			drawTiled(cov, occl, w, h, 0, 0, c);
			drawScaled(cov, occl, x, y, occluderRatio(depth, j), w, h, c);
		}
		c.globalCompositeOperation = 'source-over';
		emiCtx.globalCompositeOperation = 'lighter';
		emiCtx.drawImage(lamp, 0, 0, w, h);
		emiCtx.globalCompositeOperation = 'source-over';
	};

	const compositeLights = (world, w, h) => {
		const L = world.lighting || noLighting;
		if (!L.on || (!L.cursor && !L.points.length)) return;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		if (!emi) {
			emi = document.createElement('canvas');
			emiCtx = emi.getContext('2d');
			lamp = document.createElement('canvas');
			lampCtx = lamp.getContext('2d');
		}
		if (emi.width !== canvas.width || emi.height !== canvas.height) {
			emi.width = lamp.width = canvas.width;
			emi.height = lamp.height = canvas.height;
		}
		emiCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
		lampCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
		emiCtx.globalAlpha = 1;
		emiCtx.globalCompositeOperation = 'source-over';
		emiCtx.clearRect(0, 0, w, h);
		const n = world.layers.length;
		const minSide = Math.min(w, h);
		let drawn = 0;
		for (let pi = 0; pi < L.points.length; pi++) {
			const point = L.points[pi];
			let idx = -1;
			for (let i = 0; i < n; i++) {
				const l = world.layers[i];
				if (l.id === point.id && l.visible) { idx = i; break; }
			}
			if (idx < 0) continue;
			const layer = world.layers[idx];
			const pos = pointLightPos(layer, point, lightScratch);
			const radius = Math.min(point.r * minSide, pos.period * 0.5);
			emitOne(world, layer, point, pos.x, pos.y, radius, point.color, lightDepth(idx, n), idx, w, h);
			drawn++;
		}
		if (L.cursor) {
			const x = L.cx >= 0 ? L.cx : w / 2;
			const y = L.cy >= 0 ? L.cy : h / 2;
			emitOne(world, null, null, x, y, CURSOR_LIGHT.radius * minSide, CURSOR_LIGHT.color, lightDepth(-1, n), n, w, h);
			drawn++;
		}
		if (!drawn) return;
		ctx.globalCompositeOperation = 'lighter';
		ctx.drawImage(emi, 0, 0, w, h);
		ctx.globalCompositeOperation = 'source-over';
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
