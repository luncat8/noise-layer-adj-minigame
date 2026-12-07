// owns: easy-access lighting dock controls and responsive visibility
// edit for: quick Surface, cursor, rim, backlight and rim-width controls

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
		onInput: (value) => { setAllLayerMaterials("rim", value); rememberKeptLightSettings(lightDockState.world); },
	});
	rim.el.title = "Backlit material-edge highlight strength for every layer. Requires Surface mode and a light behind the layer.";
	body.append(rim.el);

	const backlight = makeSlider({
		label: "Backlight · all",
		value: 0,
		onInput: (value) => { setAllLayerMaterials("transmission", value); rememberKeptLightSettings(lightDockState.world); },
	});
	backlight.el.title = "Thin-sheet transmission for every layer; light behind a layer shines through it.";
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

	const keep = makeCheck({
		label: "Keep on scene change",
		title: "Preserve lighting, lights, cursor settings, per-layer rim and backlight values, and rim width when loading another scene or generating a new one.",
		checked: lightKeepState.enabled,
		onChange: (value) => {
			setKeepLightSettings(value, lightDockState.world);
			refreshLightDock();
		},
	});
	body.append(keep.el, elt("p", "compass-note", "Rim and backlight sliders set every layer. Scene-specific colours and textures stay unchanged."));
	host.append(body);

	lightDockState.refs = { mode, cursor, rim, backlight, rimWidth, keep };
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
	refs.cursor.input.checked = cursorLight.on;
	refs.keep.input.checked = lightKeepState.enabled;
	const material = world.layers.length ? (world.layers[0].material || defaultMaterial()) : defaultMaterial();
	for (const [slider, value] of [
		[refs.rim, material.rim ?? 0],
		[refs.backlight, material.transmission ?? 0],
		[refs.rimWidth, world.lighting.rimWidth ?? DEFAULT_RIM_WIDTH],
	]) {
		slider.input.value = value;
		slider.fmt();
	}
}

if (typeof module !== "undefined") module.exports = { lightDockState, toggleLightDock, initLightDock, syncLightDock, refreshLightDock };
