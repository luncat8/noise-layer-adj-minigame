// owns: standalone Scene and Light control panels
// edit for: scene settings, light tools and their panel lifecycle

const sceneControls = { world: null, hosts: null, close: null, lightRefs: null };

function initSceneControls(hosts, close) {
	sceneControls.hosts = hosts;
	sceneControls.close = close;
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
	const add = (label, key, title) => {
		const c = makeCheck({
			label, title,
			checked: Boolean(w().lighting[key]),
			onChange: (v) => { w().lighting[key] = v; },
		});
		grp.body.append(c.el);
		return c;
	};
	const dim = add("Dim scene light", "dim", "Darken ambient and surface colour so the light reads against it.");
	const background = add("Background light", "background", "Warm emitter behind every layer, seen through the holes.");
	const deep = add("Deepest visible layer light", "deep", "Emitter carried by the deepest visible layer, seen through upper holes.");

	const shadowRow = elt("label", "row");
	shadowRow.title = "Shadows from dynamic lights: layer silhouettes offset away from the light, projected cutouts inside the pool, or none.";
	shadowRow.append(elt("span", "row-label", "Shadows"));
	const shadow = makeSeg({
		options: [
			{ value: "offset", label: "offset" },
			{ value: "projected", label: "projected" },
			{ value: "off", label: "off" },
		],
		get: () => w().lightShadow ?? "offset",
		onChange: (v) => { w().lightShadow = v; },
	});
	shadowRow.append(shadow.el);
	grp.body.append(shadowRow);

	const cursor = makeCheck({
		label: "Cursor light",
		title: "Light following the pointer. Wheel changes its depth, Shift+wheel its intensity; clicks spawn lights with the current values.",
		checked: cursorLight.on,
		onChange: (v) => { cursorLight.on = v; },
	});
	grp.body.append(cursor.el);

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
			refreshLighting();
		},
	}));

	sceneControls.lightRefs = { dim, background, deep, shadow, cursor, range };
	return grp.el;
}

function refreshLighting() {
	const r = sceneControls.lightRefs;
	if (!r) return;
	r.dim.input.checked = sceneControls.world.lighting.dim;
	r.background.input.checked = sceneControls.world.lighting.background;
	r.deep.input.checked = sceneControls.world.lighting.deep;
	r.cursor.input.checked = cursorLight.on;
	r.shadow.refresh();
}

function refreshLightRange(n) {
	const r = sceneControls.lightRefs;
	if (!r) return;
	const options = lightRangeOptions(n);
	setPickOptions(r.range, options);
	if (!options.some((o) => o.value === r.range.select.value)) r.range.select.value = "random";
}

