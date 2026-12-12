// owns: Quick access dock — lighting controls, view shortcuts and responsive visibility
// edit for: quick Surface, cursor, rim, backlight, rim-width, visible-layer solid and wireframe view controls

const DOCK_RIM_TITLE = "Contour highlight: backlit on sheets, edge-lit on solids, warm edge glow in Flat emission. Rim width controls falloff.";
const DOCK_BACKLIGHT_TITLE = "Thin-sheet transmission for every layer; light behind a layer shines through it.";
const DOCK_THIN_DISABLED_TITLE = "Disabled while every visible layer is solid. Saved values stay intact and restore at thickness 0.";
const DOCK_WIRE_TITLE = "Wireframe view: orbit the extruded mesh as triangle edges only, no solid fill.";

const quickAccessState = { world: null, host: null, refs: null, active: false, open: false, userTouched: false };

function quickAccessIsWide() {
	return typeof window !== "undefined" && window.innerWidth >= 1100;
}

function quickAccessVisibility() {
	if (quickAccessState.host) quickAccessState.host.hidden = !quickAccessState.active || !quickAccessState.open;
}

function quickAccessResize() {
	if (quickAccessState.userTouched) return;
	quickAccessState.open = quickAccessIsWide();
	quickAccessVisibility();
	if (typeof app !== "undefined") app.syncUi();
}

function toggleQuickAccess() {
	quickAccessState.userTouched = true;
	quickAccessState.open = !quickAccessState.open;
	quickAccessVisibility();
	return quickAccessState.open;
}

function quickAccessMaterial(layer) {
	if (!layer.material) layer.material = defaultMaterial();
	return layer.material;
}

function setAllLayerMaterials(key, value) {
	const world = quickAccessState.world;
	for (const layer of world.layers) quickAccessMaterial(layer)[key] = value;
}

function setVisibleLayerMaterials(key, value) {
	const world = quickAccessState.world;
	for (const layer of world.layers) if (layer.visible) quickAccessMaterial(layer)[key] = value;
}

function visibleLayerEdge(world) {
	if (!world) return null;
	let shared = null;
	for (const layer of world.layers) {
		if (!layer.visible) continue;
		const edge = layer.material?.edge ?? "flat";
		if (shared === null) shared = edge;
		else if (shared !== edge) return null;
	}
	return shared;
}

function initQuickAccess(host) {
	quickAccessState.host = host;
	quickAccessState.open = quickAccessIsWide();
	if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("resize", quickAccessResize);

	const head = elt("div", "panel-head");
	head.append(elt("span", "up", "Quick access"));
	const close = makeBtn({ text: "×", title: "Close quick access", onClick: () => {
		toggleQuickAccess();
		if (typeof app !== "undefined") app.syncUi();
	} });
	close.className = "x-btn";
	head.append(close);
	host.append(head);

	const body = elt("div", "quick-access-body");
	const wire = makeCheck({
		label: "Wireframe view",
		title: DOCK_WIRE_TITLE,
		checked: app.viewKey() === "wire",
		onChange: (value) => {
			const key = value ? "wire" : "3d";
			if (typeof requestViewSwitch === "function") requestViewSwitch(key);
			else app.switchView(key);
		},
	});
	const viewBlock = elt("div", "quick-access-view");
	viewBlock.append(wire.el);
	body.append(viewBlock);
	const cursor = makeCheck({
		label: "Cursor light",
		title: "Toggle the cursor light. Shift+move Y: depth; Ctrl+move X: size; Ctrl+move Y: brightness (up brightens). Wheel: depth; Shift+wheel: intensity.",
		checked: cursorLight.on,
		onChange: (value) => {
			cursorLight.on = value;
			rememberKeptLightSettings(quickAccessState.world);
			if (typeof refreshLighting === "function") refreshLighting();
		},
	});
	body.append(cursor.el);

	const rim = makeSlider({
		label: "Rim · all",
		value: 0,
		onInput: (value) => {
			setAllLayerMaterials("rim", value);
			rememberKeptLightSettings(quickAccessState.world);
			if (typeof syncMaterial === "function") syncMaterial();
		},
	});
	rim.el.title = DOCK_RIM_TITLE;
	body.append(rim.el);

	const backlight = makeSlider({
		label: "Backlight · all",
		value: 0,
		onInput: (value) => {
			setAllLayerMaterials("transmission", value);
			rememberKeptLightSettings(quickAccessState.world);
			if (typeof syncMaterial === "function") syncMaterial();
		},
	});
	backlight.el.title = DOCK_BACKLIGHT_TITLE;
	body.append(backlight.el);

	const rimWidth = makeSlider({
		label: "Rim width · all",
		min: 0,
		max: MAX_RIM_WIDTH,
		step: 0.1,
		value: DEFAULT_RIM_WIDTH,
		show: (value) => value.toFixed(1) + " px",
		onInput: (value) => {
			quickAccessState.world.lighting.rimWidth = value;
			rememberKeptLightSettings(quickAccessState.world);
		},
	});
	rimWidth.el.title = "Rim width in CSS pixels for all layers. Zero turns it off. Flat uses a quarter-width contour, at least 1 px; Solid and 3D fade inward from the edge.";
	body.append(rimWidth.el);

	const afterSolid = () => {
		refreshQuickAccess();
		if (typeof syncMaterial === "function") syncMaterial();
		if (typeof app !== "undefined" && app.syncUi) app.syncUi();
	};
	const thickness = makeSlider({
		label: "Thickness · vis",
		min: 0,
		max: MAX_THICKNESS,
		step: 0.01,
		value: DEFAULT_SOLID_THICKNESS,
		onInput: (value) => { setVisibleLayerMaterials("thickness", value); afterSolid(); },
	});
	thickness.el.title = "Solid depth for all visible layers (0 = thin sheet; Solid defaults to 0.06). Hidden layers and saved rim values stay untouched.";
	body.append(elt("div", "gap"), thickness.el);

	const edgeRow = elt("label", "row");
	edgeRow.title = "Edge profile for all visible layers. < is straight; Rounded is smooth. Both faces bevel and keep a central wall; tiny features shrink the bevel to fit. Unselected when profiles mix.";
	edgeRow.append(elt("span", "row-label", "Edge · vis"));
	const edge = makeSeg({
		options: [
			{ value: "flat", label: "Flat", title: "Sharp vertical wall (shadow-only at top-down view)" },
			{ value: "chamfer", label: "<", title: "Chamfer: straight planar bevel" },
			{ value: "rounded", label: "Rounded", title: "Rounded: quarter-ellipse bevel" },
		],
		get: () => visibleLayerEdge(quickAccessState.world),
		onChange: (value) => { setVisibleLayerMaterials("edge", value); afterSolid(); },
	});
	edgeRow.append(edge.el);
	body.append(edgeRow);

	const edgeWidth = makeSlider({
		label: "Bevel · vis",
		min: 0,
		max: MAX_EDGE_WIDTH,
		step: 0.5,
		value: DEFAULT_EDGE_WIDTH,
		show: (value) => value.toFixed(1) + " px",
		onInput: (value) => { setVisibleLayerMaterials("edgeWidth", value); afterSolid(); },
	});
	edgeWidth.el.title = "In-plane bevel width in CSS pixels for all visible layers. Disabled for Flat or zero thickness.";
	body.append(edgeWidth.el);

	const solidNote = elt("p", "compass-note");
	solidNote.hidden = true;
	body.append(solidNote);

	const keep = makeCheck({
		label: "Keep on scene change",
		title: "Preserve lighting, lights, cursor settings, per-layer rim and backlight values, and rim width when loading another scene or generating a new one.",
		checked: lightKeepState.enabled,
		onChange: (value) => {
			setKeepLightSettings(value, quickAccessState.world);
			refreshQuickAccess();
		},
	});
	body.append(elt("div", "gap"), keep.el, elt("p", "compass-note", "Rim and backlight set every layer; solid controls apply to visible layers only without changing saved scene recipes on load."));
	host.append(body);

	quickAccessState.refs = { cursor, rim, backlight, rimWidth, thickness, edge, edgeWidth, solidNote, keep, wire };
	refreshQuickAccess();
}

function syncQuickAccess(world, active) {
	quickAccessState.world = world;
	quickAccessState.active = Boolean(active && world);
	quickAccessVisibility();
	refreshQuickAccess();
}

function refreshQuickAccess() {
	const refs = quickAccessState.refs, world = quickAccessState.world;
	if (!refs || !world) return;
	refs.edge.refresh();
	refs.cursor.input.checked = cursorLight.on;
	refs.wire.input.checked = app.mode === "scene3d" && app.viewKey() === "wire";
	refs.wire.input.disabled = !(app.renderer && app.renderer.has3D);
	refs.wire.el.title = refs.wire.input.disabled ? "Wireframe needs WebGPU on this device." : DOCK_WIRE_TITLE;
	refs.keep.input.checked = lightKeepState.enabled;
	const visible = world.layers.filter((layer) => layer.visible);
	const sampleLayer = visible[0] || world.layers[0];
	const material = sampleLayer ? (sampleLayer.material || defaultMaterial()) : defaultMaterial();
	const firstMat = world.layers.length ? (world.layers[0].material || defaultMaterial()) : defaultMaterial();
	for (const [slider, value] of [
		[refs.rim, firstMat.rim ?? 0],
		[refs.backlight, firstMat.transmission ?? 0],
		[refs.rimWidth, world.lighting.rimWidth ?? DEFAULT_RIM_WIDTH],
		[refs.thickness, material.thickness ?? 0],
		[refs.edgeWidth, material.edgeWidth ?? DEFAULT_EDGE_WIDTH],
	]) {
		slider.input.value = value;
		slider.fmt();
	}
	const anySolid = visible.some((layer) => (layer.material?.thickness ?? 0) > 0);
	const allSolid = visible.length > 0 && visible.every((layer) => (layer.material?.thickness ?? 0) > 0);
	const anyBevel = visible.some((layer) => (layer.material?.thickness ?? 0) > 0 && (layer.material?.edge ?? "flat") !== "flat");
	const sharedEdge = visibleLayerEdge(world);
	refs.rim.setDisabled(false);
	refs.rim.el.title = DOCK_RIM_TITLE;
	refs.backlight.setDisabled(allSolid);
	refs.backlight.el.title = allSolid ? DOCK_THIN_DISABLED_TITLE : DOCK_BACKLIGHT_TITLE;
	refs.thickness.setDisabled(visible.length === 0);
	refs.edgeWidth.setDisabled(!anyBevel);
	const notes = [];
	if (allSolid) notes.push("Backlight is thin-sheet only; Rim still highlights solid contours.");
	if (anySolid && sharedEdge === "flat") notes.push("Flat is a sharp, shadow-only edge top-down.");
	if (anySolid && world.lighting.mode !== "surface") notes.push("Solid needs Surface lighting; the top bar turns it on.");
	refs.solidNote.textContent = notes.join(" ");
	refs.solidNote.hidden = !notes.length;
}

if (typeof module !== "undefined") module.exports = { quickAccessState, toggleQuickAccess, initQuickAccess, syncQuickAccess, refreshQuickAccess };
