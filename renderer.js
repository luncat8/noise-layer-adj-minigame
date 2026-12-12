// owns: CPU reference renderer — playground compositing, tile upload, match drawing
// edit for: drawing, depth fade, shadows, light pools, CPU Surface reference image, match rendering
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
	let pointEmission = null, pointCtx = null;
	let backgroundGradient = null, backgroundWidth = 0, backgroundHeight = 0;
	const carrierScratch = {};
	const noLighting = { dim: false, background: false, deep: false };
	const scratchLights = new Array(MAX_LIGHTS + 1).fill(null);
	const shadowScratch = { dx: 0, dy: 0 };
	let lightCount = 0;
	let rimImage = null;
	let lightSprite = null, lightSpriteCss = 0, lightSpriteDpr = 0, lightSpriteSoftness = -1;
	const surfaceFrame = createSurfaceFrame();
	const surfaceBounce = createSurfaceBounce();
	let surfaceCanvas = null, surfaceCtx = null, surfaceImage = null;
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
		entry.rim = null;
		entry.rimBand = 0;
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

	const drawTiledAt = (pattern, ox, oy, period, width, height, target = ctx) => {
		const k = period / TILE;
		target.save();
		target.translate(ox, oy);
		target.scale(k, k);
		target.fillStyle = pattern;
		target.fillRect(-ox / k, -oy / k, width / k, height / k);
		target.restore();
	};

	const drawTiled = (pattern, l, width, height, dx, dy, target = ctx) =>
		drawTiledAt(pattern, l.ox + dx, l.oy + dy, SPAN * l.scale, width, height, target);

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
		ctx.globalAlpha = 1;
		lightCount = gatherLights(world, scratchLights);
		// Surface samples the gathered records directly; the emission composite reuses them.
		if (L.mode === 'surface') { renderSurface(world, w, h); return; }
		const shadowMode = world.lightShadow ?? 'offset';
		const ambient = L.ambient ?? 0;
		const active = L.background || L.deep || lightCount > 0;
		const rimLight = emissionRimLight(L, scratchLights, lightCount);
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
			if (shadowMode === 'offset' && l.blend === 'normal') drawLightShadows(world, e, l, i, w, h);
			ctx.globalAlpha = l.opacity;
			ctx.globalCompositeOperation = BLENDS[l.blend];
			drawTiled(e.pattern, l, w, h, 0, 0);
			ctx.globalCompositeOperation = 'source-over';
			// Ambient fill follows the layer's own occlusion: upper layers repaint over it.
			if (ambient > 0) {
				ctx.globalAlpha = ambient * l.opacity;
				ctx.globalCompositeOperation = 'lighter';
				drawTiled(e.pattern, l, w, h, 0, 0);
				ctx.globalCompositeOperation = 'source-over';
			}
			if (rimLight > 0 && l.material?.rim > 0 && l.opacity > 0) {
				ctx.globalAlpha = Math.min(1, l.material.rim * rimLight * l.opacity);
				ctx.globalCompositeOperation = 'lighter';
				drawTiled(rimMaskFor(e, l, emissionRimBand(L.rimWidth, l.scale)), l, w, h, 0, 0);
				ctx.globalCompositeOperation = 'source-over';
			}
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
		if (active) compositeEmission(world, L, w, h, shadowMode === 'projected');
	};

	// Reduced-resolution linear reference, encoded once and scaled up; never touches the emission canvas.
	const renderSurface = (world, w, h) => {
		for (let i = 0; i < world.layers.length; i++) {
			const l = world.layers[i];
			if (l.visible && (l.dirty || !tiles.has(l))) upload(l, tiles.get(l));
		}
		const step = SURFACE_CPU_STEP[world.lighting.quality] ?? SURFACE_CPU_STEP.medium;
		const sw = Math.max(1, Math.ceil(w / step)), sh = Math.max(1, Math.ceil(h / step));
		if (!surfaceCanvas) { surfaceCanvas = document.createElement('canvas'); surfaceCtx = surfaceCanvas.getContext('2d'); }
		if (!surfaceImage || surfaceImage.width !== sw || surfaceImage.height !== sh) {
			surfaceCanvas.width = sw;
			surfaceCanvas.height = sh;
			surfaceImage = new ImageData(sw, sh);
		}
		buildSurfaceFrame(world, w, h, scratchLights, lightCount, surfaceFrame);
		const useBounce = (world.lighting.indirect ?? 0) > 0;
		resizeSurfaceBounce(surfaceBounce, useBounce ? w : 0, useBounce ? h : 0);
		if (useBounce) buildSurfaceBounce(surfaceFrame, surfaceBounce);
		shadeSurfaceImage(surfaceFrame, sw, sh, step, surfaceImage.data, useBounce ? surfaceBounce : null);
		surfaceCtx.putImageData(surfaceImage, 0, 0);
		ctx.globalCompositeOperation = 'source-over';
		ctx.imageSmoothingEnabled = true;
		ctx.drawImage(surfaceCanvas, 0, 0, sw * step, sh * step);
		drawVignette(w, h);
	};

	// One drop shadow per dynamic light: the layer's silhouette swung away from the light.
	const drawLightShadows = (world, entry, l, i, w, h) => {
		for (let k = 0; k < lightCount; k++) {
			const strength = lightShadowVec(world, scratchLights[k], i, w, h, shadowScratch);
			if (!strength) continue;
			ctx.globalAlpha = strength * l.opacity;
			drawTiled(entry.shadePattern, l, w, h, shadowScratch.dx, shadowScratch.dy);
		}
	};

	// Warm radial sprite shared by every dynamic light; softness widens the falloff, never the lit area.
	const lightPatch = (w, h, softness) => {
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const css = Math.max(2, Math.round(2 * DEFAULT_LIGHT_RADIUS * Math.min(w, h)));
		const feather = emissionFeather(softness);
		if (lightSprite && lightSpriteCss === css && lightSpriteDpr === dpr && lightSpriteSoftness === feather) return lightSprite;
		lightSprite = document.createElement('canvas');
		lightSprite.width = lightSprite.height = Math.round(css * dpr);
		const c = lightSprite.getContext('2d');
		const r = lightSprite.width / 2;
		const g = c.createRadialGradient(r, r, 0, r, r, r);
		g.addColorStop(0, 'rgba(255, 245, 225, 0.95)');
		g.addColorStop(0.12 + feather, 'rgba(255, 225, 170, 0.7)');
		g.addColorStop(0.35 + feather * 0.5, 'rgba(255, 190, 120, 0.25)');
		g.addColorStop(0.7 + feather * 0.3, 'rgba(255, 160, 90, 0.06)');
		g.addColorStop(1, 'rgba(255, 140, 70, 0)');
		c.fillStyle = g;
		c.fillRect(0, 0, lightSprite.width, lightSprite.height);
		lightSpriteCss = css;
		lightSpriteDpr = dpr;
		lightSpriteSoftness = feather;
		return lightSprite;
	};

	// Mask a single source before adding it, so its shadows cannot erase other lights.
	const insertLightEmission = (light, world, w, h, projected) => {
		const r = Math.min(w, h) * (light.radius ?? DEFAULT_LIGHT_RADIUS);
		const px = light.x * w;
		const py = light.y * h;
		const spr = lightPatch(w, h, world.lighting?.softness);
		let target = emiCtx;
		if (projected) {
			if (!pointEmission) { pointEmission = document.createElement('canvas'); pointCtx = pointEmission.getContext('2d'); }
			if (pointEmission.width !== canvas.width || pointEmission.height !== canvas.height) {
				pointEmission.width = canvas.width;
				pointEmission.height = canvas.height;
			}
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			pointCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
			pointCtx.clearRect(0, 0, w, h);
			target = pointCtx;
		}
		target.globalCompositeOperation = 'lighter';
		for (let rem = light.i; rem > 0.001; rem -= 1) {
			target.globalAlpha = Math.min(1, rem);
			target.drawImage(spr, px - r, py - r, r * 2, r * 2);
		}
		target.globalAlpha = 1;
		target.globalCompositeOperation = 'source-over';
		if (!projected) return;
		for (let i = world.layers.length - 1; i >= 0; i--) {
			const caster = world.layers[i];
			if (!caster.visible) continue;
			const f = lightPunchFactor(world, light, i);
			if (!f) continue;
			const entry = tiles.get(caster);
			if (!entry) continue;
			target.globalCompositeOperation = 'destination-out';
			drawTiledAt(
				coverageFor(entry, caster.opacity),
				f * caster.ox + (1 - f) * px,
				f * caster.oy + (1 - f) * py,
				f * SPAN * caster.scale,
				w, h, target,
			);
		}
		target.globalCompositeOperation = 'source-over';
		emiCtx.globalCompositeOperation = 'lighter';
		emiCtx.drawImage(pointEmission, 0, 0, w, h);
		emiCtx.globalCompositeOperation = 'source-over';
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

	// Reuse the periodic distance field so a tile seam is not mistaken for an edge.
	const rimMaskFor = (entry, layer, band) => {
		if (entry.rim && entry.rimBand === band) return entry.rim;
		const sdf = surfaceLayerSdf(layer);
		if (!rimImage) {
			rimImage = new ImageData(TILE, TILE);
			const data = rimImage.data;
			for (let i = 0; i < data.length; i += 4) {
				data[i] = 255; data[i + 1] = 226; data[i + 2] = 180;
			}
		}
		for (let i = 0, a = 3; i < sdf.length; i++, a += 4) {
			rimImage.data[a] = sdf[i] > 0 && sdf[i] <= band ? layer.pix[a] : 0;
		}
		const mask = document.createElement('canvas');
		mask.width = mask.height = TILE;
		mask.getContext('2d').putImageData(rimImage, 0, 0);
		entry.rim = ctx.createPattern(mask, 'repeat');
		entry.rimBand = band;
		return entry.rim;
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

	// Keep emission out of the surface fade, shadow, vignette and ambient paths.
	const compositeEmission = (world, L, w, h, projected) => {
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
		let ptr = 0;
		for (let i = world.layers.length - 1; i >= 0; i--) {
			const l = world.layers[i];
			if (!l.visible) continue;
			const e = tiles.get(l);
			if (!e) continue;
			// Lights enter just before the first layer standing in front of them.
			while (ptr < lightCount && scratchLights[ptr].z > i + 0.5) {
				insertLightEmission(scratchLights[ptr], world, w, h, projected);
				ptr++;
			}
			attenuateEmission(emiCtx, e, l, w, h);
			if (i === carrierIndex && L.deep) addCarrierEmission(emiCtx, e, l, w, h);
		}
		while (ptr < lightCount) {
			insertLightEmission(scratchLights[ptr], world, w, h, projected);
			ptr++;
		}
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

	const surfaceStatus = (L) => 'CPU reference · 1/' + (SURFACE_CPU_STEP[L.quality] ?? SURFACE_CPU_STEP.medium) + ' resolution · ' + surfaceShadowLabel(L) + ' · ' + surfaceBounceLabel(L);
	return { render, renderMatch, refreshMatch, wordMask, surfaceStatus, has3D: false, dispose: () => tiles.clear(), get presentation() { return "cpu"; } };
}

if (typeof module !== 'undefined') module.exports = { createRenderer };
