// owns: session state and actions, frame loop, solve animation
// edit for: action flows, loop order, scene lifecycle

const app = {};
const state = {
	scene: null,
	expanded: 0,
	panelOpen: true,
	busy: false,
	solving: false,
	editor: null, // { layerId, slot } | null
	solveFrame: 0,
	frameId: 0,
};

let canvasEl = null;
let ctx = null;
let size = { w: 0, h: 0, dpr: 1 };
let lastFrame = 0;
let uiClock = 0;
let smoothSignal = 0;
let glow = null;
let glowKey = "";
const compositeCache = new Map();
const signalOut = { value: 0, matches: [] };

const findLayer = (id) => state.scene.layers.find((l) => l.id === id);

// Crossfaded tiles are expensive; cache one per layer until its inputs change.
function tileFor(layer) {
	if (layer.fade <= 0.001) return layer.a;
	if (layer.fade >= 0.999) return layer.b;
	const cached = compositeCache.get(layer.id);
	if (cached && cached.a === layer.a && cached.b === layer.b && cached.fade === layer.fade && cached.version === layer.version) return cached.canvas;
	const composite = crossfadeTiles(layer.a, layer.b, layer.fade);
	compositeCache.set(layer.id, { a: layer.a, b: layer.b, fade: layer.fade, version: layer.version, canvas: composite });
	return composite;
}

// The glow depends only on scene colours and viewport; rebuild it rarely.
function glowFor(scene, w, h) {
	const key = scene.seed + "|" + w + "|" + h;
	if (key === glowKey) return glow;
	glowKey = key;
	glow = ctx.createRadialGradient(w * 0.45, h * 0.38, 0, w * 0.48, h * 0.45, Math.max(w, h) * 0.82);
	glow.addColorStop(0, scene.background[1]);
	glow.addColorStop(0.55, scene.background[2]);
	glow.addColorStop(1, scene.background[0]);
	return glow;
}

function updateHud(matches) {
	const scene = state.scene;
	const v = smoothSignal;
	$("res-card").classList.toggle("is-locked", v > 0.88);
	$("res-dot").classList.toggle("active", v > 0.055);
	$("res-status").textContent = statusFor(v);
	$("res-num").textContent = String(Math.round(v * 100)).padStart(2, "0");
	$("res-fill").style.width = v * 100 + "%";
	$("res-carrier").textContent = String(Math.round(scene.targetAngle)).padStart(3, "0") + "° carrier";
	$("res-flow").textContent = scene.targetSpeed.toFixed(2) + " flow";
	for (let i = 0; i < scene.layers.length; i++) {
		$("mt-" + i).style.height = Math.max(5, (matches[i] ?? 0) * 100) + "%";
	}
}

function applyScene(scene) {
	state.scene = scene;
	compositeCache.clear();
	for (let i = 0; i < scene.layers.length; i++) $("mt-" + i).style.background = scene.layers[i].color;
	buildCards(scene, state.expanded);
}

function frame(now) {
	const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
	lastFrame = now;
	const scene = state.scene;
	const { w, h, dpr } = size;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.globalCompositeOperation = "source-over";
	ctx.globalAlpha = 1;
	ctx.fillStyle = scene.background[0];
	ctx.fillRect(0, 0, w, h);
	ctx.fillStyle = glowFor(scene, w, h);
	ctx.fillRect(0, 0, w, h);

	const baseSize = clamp(Math.min(w, h) * 0.5, 260, 500);
	for (let i = 0; i < scene.layers.length; i++) {
		const layer = scene.layers[i];
		const radians = (layer.angle * Math.PI) / 180;
		layer.offsetX += Math.cos(radians) * layer.speed * 27 * dt;
		layer.offsetY += Math.sin(radians) * layer.speed * 27 * dt;
		const tileSize = baseSize * layer.scale;
		const offsetX = (((layer.offsetX % tileSize) + tileSize) % tileSize) - tileSize;
		const offsetY = (((layer.offsetY % tileSize) + tileSize) % tileSize) - tileSize;
		const tile = tileFor(layer);
		ctx.globalCompositeOperation = layer.blend;
		ctx.globalAlpha = layer.opacity;
		ctx.imageSmoothingEnabled = true;
		for (let y = offsetY; y < h; y += tileSize) {
			for (let x = offsetX; x < w; x += tileSize) ctx.drawImage(tile, x, y, tileSize + 0.6, tileSize + 0.6);
		}
	}

	const instantaneous = sceneSignal(scene, now / 1000, signalOut);
	smoothSignal += (instantaneous.value - smoothSignal) * (1 - Math.exp(-dt * 3.8));
	drawResonanceText(ctx, scene, smoothSignal, now / 1000, w, h);
	ctx.globalAlpha = 1;
	ctx.globalCompositeOperation = "source-over";
	ctx.shadowBlur = 0;

	if (now - uiClock > 90) {
		uiClock = now;
		updateHud(instantaneous.matches);
		updateCards(scene, instantaneous.matches);
	}
	state.frameId = requestAnimationFrame(frame);
}

app.init = function (canvas) {
	canvasEl = canvas;
	ctx = canvasEl.getContext("2d");
	app.resize();
	state.scene = createScene(417203);
	signalOut.matches = state.scene.layers.map(() => 0);
	initCards($("layer-list"), {
		onToggle: (i) => app.toggleExpand(i),
		onChange: (id, patch) => app.updateLayer(id, patch),
		onEdit: (id, slot) => app.openEditor(id, slot),
		onNext: (id) => app.nextTexture(id),
	});
	initEditor({
		apply: (id, a, b, noise) => app.applyTextures(id, a, b, noise),
		closed: () => (state.editor = null),
	});
	applyScene(state.scene);
	app.togglePanel(window.innerWidth > 820);
	lastFrame = performance.now();
	state.frameId = requestAnimationFrame(frame);
};

app.resize = function () {
	size.dpr = Math.min(2, window.devicePixelRatio || 1);
	size.w = window.innerWidth;
	size.h = window.innerHeight;
	canvasEl.width = Math.round(size.w * size.dpr);
	canvasEl.height = Math.round(size.h * size.dpr);
};

app.generate = function () {
	if (state.busy) return;
	cancelSolve();
	state.busy = true;
	$("busy-pill").hidden = false;
	$("btn-generate").disabled = true;
	$("gen-label").textContent = "Growing…";
	$("ico-generate").classList.add("spinning");
	window.setTimeout(() => {
		applyScene(createScene(Math.floor(Math.random() * 1e9)));
		state.expanded = 0;
		closeEditor();
		state.editor = null;
		state.busy = false;
		$("busy-pill").hidden = true;
		$("btn-generate").disabled = false;
		$("gen-label").textContent = "Generate scene";
		$("ico-generate").classList.remove("spinning");
	}, 90);
};

function updateSolveBtn() {
	$("btn-solve").disabled = state.solving;
	$("solve-label").textContent = state.solving ? "Listening…" : "Solve";
	$("ico-solve").classList.toggle("spinning", state.solving);
}

function cancelSolve() {
	cancelAnimationFrame(state.solveFrame);
	if (state.solving) {
		state.solving = false;
		updateSolveBtn();
	}
}

app.solve = function () {
	if (state.solving) return;
	state.solving = true;
	updateSolveBtn();
	const started = performance.now();
	const initial = state.scene.layers.map((l) => ({ angle: l.angle, speed: l.speed, phase: l.phase }));
	const step = (now) => {
		const raw = clamp((now - started) / 1900);
		const eased = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
		const s = state.scene;
		for (let i = 0; i < s.layers.length; i++) {
			const layer = s.layers[i];
			const start = initial[i];
			const angleDelta = ((s.targetAngle - start.angle + 540) % 360) - 180;
			const phaseDelta = Math.atan2(Math.sin(s.targetPhase - start.phase), Math.cos(s.targetPhase - start.phase));
			layer.angle = (start.angle + angleDelta * eased + 360) % 360;
			layer.speed = start.speed + (s.targetSpeed - start.speed) * eased;
			layer.phase = start.phase + phaseDelta * eased;
		}
		if (raw < 1) state.solveFrame = requestAnimationFrame(step);
		else {
			state.solving = false;
			updateSolveBtn();
		}
	};
	state.solveFrame = requestAnimationFrame(step);
};

app.updateLayer = function (id, patch) {
	if (state.solving) cancelSolve();
	const layer = findLayer(id);
	if (layer) Object.assign(layer, patch);
};

app.toggleExpand = function (i) {
	state.expanded = state.expanded === i ? -1 : i;
	buildCards(state.scene, state.expanded);
};

app.togglePanel = function (force) {
	state.panelOpen = force === undefined ? !state.panelOpen : force;
	$("panel").classList.toggle("is-open", state.panelOpen);
	$("panel-reopen").hidden = state.panelOpen;
};

app.nextTexture = function (id) {
	if (state.solving) cancelSolve();
	const layer = findLayer(id);
	if (!layer) return;
	const seed = Math.floor(Math.random() * 1e9);
	const result = nextTexture(layer, seed);
	layer.b = result.canvas;
	layer.noise = result.noise;
	layer.fade = 1;
	layer.version++;
};

app.openEditor = function (id, slot) {
	const layer = findLayer(id);
	if (!layer) return;
	state.editor = { layerId: id, slot };
	openEditor(layer, slot);
};

app.applyTextures = function (id, a, b, noise) {
	const layer = findLayer(id);
	if (!layer) return;
	layer.a = a;
	layer.b = b;
	layer.noise = noise;
	layer.version++;
	closeEditor();
	state.editor = null;
};

if (typeof module !== "undefined") module.exports = { app };
