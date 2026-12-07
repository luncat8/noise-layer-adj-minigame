// owns: easy-access lighting dock controls and responsive visibility
// edit for: quick Surface, cursor, rim, backlight, rim-width and visible-layer solid controls

const DOCK_RIM_TITLE = "Backlit material-edge highlight strength for every layer. Requires Surface mode and a light behind the layer.";
const DOCK_BACKLIGHT_TITLE = "Thin-sheet transmission for every layer; light behind a layer shines through it.";
const DOCK_THIN_DISABLED_TITLE = "Disabled while every visible layer is solid. Saved values stay intact and restore at thickness 0.";

const lightDockState = { world: null, host: null, refs: null, active: false, open: false, userTouched: false };

function lightDockIsWide() {
	return typeof window !== "undefined" && window.innerWidth >= 1100;
}

function lightDockVisibility() {
	if (lightDockState.host) lightDockState.host.hidden = !lightDockState.active || !lightDockState.open;
}

function lightDockResize() {
	if (lightDockState.userTouched) return;
	lightDockState.open = lightDockIsWide();
	lightDockVisibility();
	if (typeof app !== "undefined") app.syncUi();
}

function toggleLightDock() {
	lightDockState.userTouched = true;
	lightDockState.open = !lightDockState.open;
	lightDockVisibility();
	return lightDockState.open;
}

function lightDockMaterial(layer) {
	if (!layer.material) layer.material = defaultMaterial();
	return layer.material;
}

function setAllLayerMaterials(key, value) {
	const world = lightDockState.world;
	for (const layer of world.layers) lightDockMaterial(layer)[key] = value;
}

function setVisibleLayerMaterials(key, value) {
	const world = lightDockState.world;
	for (const layer of world.layers) if (layer.visible) lightDockMaterial(layer)[key] = value;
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

function initLightDock(host) {
	lightDockState.host = host;
	lightDockState.open = lightDockIsWide();
	if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("resize", lightDockResize);

	const head = elt("div", "panel-head");
	head.append(elt("span", "up", "Quick light"));
	const close = makeBtn({ text: "×", title: "Close quick lighting", onClick: () => {
		toggleLightDock();
		if (typeof app !== "undefined") app.syncUi();
	} });
	close.className = "x-btn";
	head.append(close);
	host.append(head);

	const body = elt("div", "quick-light-body");
	const modeRow = elt("label", "row");
	modeRow.append(elt("span", "row-label", "Mode"));
	const mode = makeSeg({
		options: [{ value: "emission", label: "emission" }, { value: "surface", label: "surface" }],
		get: () => lightDockState.world?.lighting.mode ?? "emission",
		onChange: (value) => {
			lightDockState.world.lighting.mode = value;
			mode.refresh();
			rememberKeptLightSettings(lightDockState.world);
			if (typeof refreshLighting === "function") refreshLighting();
			if (typeof syncMaterial === "function") syncMaterial();
			refreshLightDock();
		},
	});
	modeRow.append(mode.el);
	body.append(modeRow);

	const cursor = makeCheck({
		label: "Cursor light",
		title: "Toggle the light that follows the pointer. Wheel changes depth; Shift+wheel changes intensity.",
		checked: cursorLight.on,
		onChange: (value) => {
			cursorLight.on = value;
			rememberKeptLightSettings(lightDockState.world);
			if (typeof refreshLighting === "function") refreshLighting();
		},
	});
	body.append(cursor.el);

	const rim = makeSlider({
		label: "Rim · all",
		value: 0,
		onInput: (value) => {
			setAllLayerMaterials("rim", value);
			rememberKeptLightSettings(lightDockState.world);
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
			rememberKeptLightSettings(lightDockState.world);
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
			lightDockState.world.lighting.rimWidth = value;
			rememberKeptLightSettings(lightDockState.world);
		},
	});
	rimWidth.el.title = "Rim width in CSS pixels for all layers. Narrow rims keep a constant-bright edge; wider rims fade with distance from the border.";
	body.append(rimWidth.el);

	const afterSolid = () => {
		refreshLightDock();
		if (typeof syncMaterial === "function") syncMaterial();
		if (typeof app !== "undefined" && app.syncSolidButton) app.syncSolidButton();
	};
	const thickness = makeSlider({
		label: "Thickness · vis",
		min: 0,
		max: MAX_THICKNESS,
		step: 0.01,
		value: 0,
		onInput: (value) => { setVisibleLayerMaterials("thickness", value); afterSolid(); },
	});
	thickness.el.title = "Solid depth for all visible layers (0 = thin sheet). Hidden layers and saved rim values stay untouched.";
	body.append(elt("div", "gap"), thickness.el);

	const edgeRow = elt("label", "row");
	edgeRow.title = "Edge profile for all visible layers. Unselected when visible layers mix profiles.";
	edgeRow.append(elt("span", "row-label", "Edge · vis"));
	const edge = makeSeg({
		options: [
			{ value: "flat", label: "Flat", title: "Sharp vertical wall (shadow-only at top-down view)" },
			{ value: "chamfer", label: "<", title: "Chamfer: straight planar bevel" },
			{ value: "rounded", label: "Rounded", title: "Rounded: quarter-ellipse bevel" },
		],
		get: () => visibleLayerEdge(lightDockState.world),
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
			setKeepLightSettings(value, lightDockState.world);
			refreshLightDock();
		},
	});
	body.append(elt("div", "gap"), keep.el, elt("p", "compass-note", "Rim and backlight set every layer; solid controls apply to visible layers only without changing saved scene recipes on load."));
	host.append(body);

	lightDockState.refs = { mode, cursor, rim, backlight, rimWidth, thickness, edge, edgeWidth, solidNote, keep };
	refreshLightDock();
}

function syncLightDock(world, active) {
	lightDockState.world = world;
	lightDockState.active = Boolean(active && world);
	lightDockVisibility();
	refreshLightDock();
}

function refreshLightDock() {
	const refs = lightDockState.refs, world = lightDockState.world;
	if (!refs || !world) return;
	refs.mode.refresh();
	refs.edge.refresh();
	refs.cursor.input.checked = cursorLight.on;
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
	refs.rim.setDisabled(allSolid);
	refs.rim.el.title = allSolid ? DOCK_THIN_DISABLED_TITLE : DOCK_RIM_TITLE;
	refs.backlight.setDisabled(allSolid);
	refs.backlight.el.title = allSolid ? DOCK_THIN_DISABLED_TITLE : DOCK_BACKLIGHT_TITLE;
	refs.thickness.setDisabled(visible.length === 0);
	refs.edgeWidth.setDisabled(!anyBevel);
	const notes = [];
	if (allSolid) notes.push("Rim and Backlight disabled while solid (saved values restore at 0).");
	if (anySolid && sharedEdge === "flat") notes.push("Flat is a sharp, shadow-only edge top-down.");
	if (anySolid && world.lighting.mode !== "surface") notes.push("Switch Mode to surface to shade solid layers.");
	refs.solidNote.textContent = notes.join(" ");
	refs.solidNote.hidden = !notes.length;
}

if (typeof module !== "undefined") module.exports = { lightDockState, toggleLightDock, initLightDock, syncLightDock, refreshLightDock };
