// owns: standalone Scene and Light control panels
// edit for: scene settings, light tools and their panel lifecycle

const sceneControls = { world: null, hosts: null, close: null, surfaceStatus: null, lightRefs: null };

function initSceneControls(hosts, close, surfaceStatus) {
	sceneControls.hosts = hosts;
	sceneControls.close = close;
	sceneControls.surfaceStatus = surfaceStatus;
}

function syncSceneControls(world, active) {
	sceneControls.world = world;
	for (const key of ["scene", "light"]) {
		const host = sceneControls.hosts[key];
		host.hidden = active !== key;
		if (host.hidden) continue;
		host.innerHTML = "";
		const head = elt("div", "panel-head");
		head.append(elt("span", "up", key === "scene" ? "Scene" : "Light"));
		const close = makeBtn({ text: "×", title: "Close", onClick: sceneControls.close });
		close.className = "x-btn";
		head.append(close);
		host.append(head, key === "scene" ? sceneGroup() : lightingGroup());
	}
}

function sceneGroup() {
	const grp = makeGroup("Scene");
	const w = () => sceneControls.world;
	grp.body.append(makeSlider({ label: "Depth fade", value: w().fade, onInput: (v) => (w().fade = v) }).el);
	grp.body.append(makeSlider({ label: "Shadow", max: 0.9, value: w().shadow, onInput: (v) => (w().shadow = v) }).el);
	grp.body.append(makeSlider({ label: "Flow", max: 3, value: w().rate, onInput: (v) => (w().rate = v) }).el);

	const colours = elt("label", "row");
	colours.append(
		elt("span", "row-label", "Background"),
		makeSwatch({ title: "Background / fade colour", value: w().bg, onChange: (v) => (w().bg = v) }),
	);
	grp.body.append(colours);
	grp.body.append(makeSlider({ label: "Tolerance", min: 2, max: 25, step: 1, value: w().tol, show: (v) => v + "°", onInput: (v) => (w().tol = v) }).el);
	return grp.el;
}

// Resolve the live world at interaction time, including after a scene swap.
function lightingGroup() {
	const grp = makeGroup("Lighting");
	const w = () => sceneControls.world;
	const remember = () => { if (typeof rememberKeptLightSettings === "function") rememberKeptLightSettings(w()); };
	const setLighting = (key, value) => { w().lighting[key] = value; remember(); };
	// Emission (Flat) and Surface (Solid/3D) are the top-bar views; this panel only
	// explains the shading the active view chose.
	grp.body.append(elt("p", "compass-note", "Ambient, softness and rim act in every mode: Surface lighting in Solid/3D, an additive fill and contour rim in Flat emission. Depth scale spaces the stack in Surface/3D; rim width controls contour falloff on thin sheets and solid edges."));
	const status = elt("p", "compass-note");
	status.title = "Active Surface renderer, lighting resolution, shadow sampling and one-bounce availability.";
	grp.body.append(status);
	const ambient = makeSlider({ label: "Ambient", value: w().lighting.ambient ?? 0, onInput: (v) => setLighting("ambient", v) });
	ambient.el.title = "Low uniform light on lit surfaces: an additive fill in Flat emission, the ambient term in Playground Surface and 3D Solid. Covered surfaces stay black when it and all sources are off.";
	grp.body.append(ambient.el);
	const depthScale = makeSlider({ label: "Depth scale", min: 0.05, max: 4, step: 0.05, value: w().lighting.depthScale ?? 1, onInput: (v) => setLighting("depthScale", v) });
	depthScale.el.title = "Layer spacing in units of the shorter viewport side in Surface and 3D. Larger spacing moves lights farther away, reducing brightness roughly with distance squared; 0.1 is a good starting point. Light depth is in layer steps.";
	grp.body.append(depthScale.el);
	const softness = makeSlider({ label: "Softness", max: MAX_LIGHT_SOFTNESS, step: 0.001, value: w().lighting.softness ?? DEFAULT_LIGHT_SOFTNESS, show: (v) => v.toFixed(3), onInput: (v) => setLighting("softness", v) });
	softness.el.title = "Subtle finite-source shadow softening in Surface and 3D (0–0.04); in Flat emission it widens each light's falloff. Hard at 0; 0.02 is the default.";
	grp.body.append(softness.el);
	const qualityRow = elt("label", "row");
	qualityRow.title = "Surface: source samples and lighting resolution. 3D Solid: shadow-march steps (3/6/12). Low uses one center tap, so softness has no visible effect in either view; medium/high add soft-shadow taps. Camera Detail controls mesh tessellation.";
	qualityRow.append(elt("span", "row-label", "Quality"));
	const quality = makeSeg({
		options: [
			{ value: "low", label: "low" },
			{ value: "medium", label: "medium" },
			{ value: "high", label: "high" },
		],
		get: () => w().lighting.quality ?? "medium",
		onChange: (v) => { setLighting("quality", v); quality.refresh(); syncSurfaceStatus(); },
	});
	qualityRow.append(quality.el);
	grp.body.append(qualityRow);
	const indirect = makeSlider({ label: "Bounce", value: w().lighting.indirect ?? 0, onInput: (v) => { setLighting("indirect", v); syncSurfaceStatus(); } });
	indirect.el.title = "One-bounce diffuse light. Surface uses a reduced-resolution gather; 3D Solid uses a mirrored source capped by direct diffuse. 0 is direct light only.";
	grp.body.append(indirect.el);
	const add = (label, key, title) => {
		const c = makeCheck({
			label, title,
			checked: Boolean(w().lighting[key]),
			onChange: (v) => setLighting(key, v),
		});
		grp.body.append(c.el);
		return c;
	};
	const dim = add("Dim scene light", "dim", "Darken ambient and surface colour so the light reads against it.");
	const background = add("Background light", "background", "Warm emitter behind every layer, seen through the holes; also lights the 3D backdrop in Solid.");
	const deep = add("Deepest visible layer light", "deep", "Emitter carried by the deepest visible layer, seen through upper holes in Playground and 3D Solid.");

	const shadowRow = elt("label", "row");
	shadowRow.title = "Dynamic-light shadows. Emission: offset = silhouettes shifted away from the light, projected = cutouts inside the light pool. Surface/3D: physical occlusion (offset/projected both mean on). Off disables light shadows in all modes.";
	shadowRow.append(elt("span", "row-label", "Shadows"));
	const shadow = makeSeg({
		options: [
			{ value: "offset", label: "offset" },
			{ value: "projected", label: "projected" },
			{ value: "off", label: "off" },
		],
		get: () => w().lightShadow ?? "offset",
		onChange: (v) => { w().lightShadow = v; shadow.refresh(); remember(); },
	});
	shadowRow.append(shadow.el);
	grp.body.append(shadowRow);

	const cursor = makeCheck({
		label: "Cursor light",
		title: "Light following the pointer. Shift+move Y changes depth; Ctrl+move X/Y changes size/brightness. Wheel also changes depth; Shift+wheel changes intensity. Clicks spawn lights.",
		checked: cursorLight.on,
		onChange: (v) => { cursorLight.on = v; remember(); refreshQuickAccess(); },
	});
	grp.body.append(cursor.el, elt("p", "compass-note", "Hover: Shift+Y depth · Ctrl+X size · Ctrl+Y brightness. Up brightens; right enlarges smoothly."));

	const range = makePick({
		label: "Light z",
		options: lightRangeOptions(w().layers.length),
		value: "random",
		onChange: () => {},
	});
	const addBtn = makeBtn({
		text: "Add lights",
		title: "Spawn a few lights at random positions in the chosen depth range",
		onClick: () => {
			const n = w().layers.length;
			for (let k = 0; k < 3; k++) {
				spawnLight(w(), 0.08 + Math.random() * 0.84, 0.08 + Math.random() * 0.84, lightStopZ(range.select.value, n), cursorLight.i);
			}
			remember();
		},
	});
	const rangeRow = elt("div", "tool-row");
	rangeRow.append(range.el, addBtn);
	grp.body.append(rangeRow);

	grp.body.append(makeBtn({
		text: "Scene light off",
		title: "1st click: ambient off · 2nd: remove every source · 3rd: restore",
		onClick: () => {
			cycleSceneLight(w());
			remember();
			refreshLighting();
		},
	}));

	sceneControls.lightRefs = { status, ambient, depthScale, softness, quality, indirect, dim, background, deep, shadow, cursor, range };
	syncSurfaceStatus();
	return grp.el;
}

function syncSurfaceStatus() {
	const r = sceneControls.lightRefs;
	const L = sceneControls.world.lighting;
	r.status.hidden = L.mode !== "surface";
	r.status.textContent = r.status.hidden ? "" : "Surface: " + sceneControls.surfaceStatus(L);
}

function refreshLighting() {
	const r = sceneControls.lightRefs;
	if (!r) return;
	const L = sceneControls.world.lighting;
	r.dim.input.checked = L.dim;
	r.background.input.checked = L.background;
	r.deep.input.checked = L.deep;
	r.cursor.input.checked = cursorLight.on;
	r.shadow.refresh();
	r.quality.refresh();
	syncSurfaceStatus();
	for (const [s, v] of [[r.ambient, L.ambient ?? 0], [r.depthScale, L.depthScale ?? 1], [r.softness, L.softness ?? DEFAULT_LIGHT_SOFTNESS], [r.indirect, L.indirect ?? 0]]) {
		s.input.value = v;
		s.fmt();
	}
	refreshQuickAccess();
}

function refreshLightRange(n) {
	const r = sceneControls.lightRefs;
	if (!r) return;
	const options = lightRangeOptions(n);
	setPickOptions(r.range, options);
	if (!options.some((o) => o.value === r.range.select.value)) r.range.select.value = "random";
}

