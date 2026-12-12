// owns: the top-bar Flat | Solid | 3D radios and the busy hook every view request uses
// edit for: radio group markup, pressed state, view-key aliases and the switch hook

const VIEW_KEYS = ["flat", "solid", "3d"];
const viewSwitchState = { group: null, pressed: null };

function initViewSwitch(host) {
	viewSwitchState.group = host;
	viewSwitchState.pressed = {};
	for (const key of VIEW_KEYS) {
		const button = host.querySelector(`[data-view="${key}"]`);
		viewSwitchState.pressed[key] = button;
		button.addEventListener("click", () => requestViewSwitch(key));
	}
}

// A held repeat across the radios re-meshes once for the last look the user picked:
// runBusy yields one paint frame and keeps only the newest request.
function requestViewSwitch(key) {
	if (!app.world) return;
	if (!app.pendingWork && app.viewKey() === key) return;
	app.runBusy(VIEW_SWITCH[key].label + "…", () => {
		app.switchView(key);
		app.syncUi();
	});
	app.syncUi();
}

function syncViewSwitch(match, scene3d) {
	const { group } = viewSwitchState;
	if (!group) return;
	// Wireframe is a 3D presentation, so the 3D radio stays pressed for it.
	const view = app.viewKey();
	const key = view === "wire" ? "3d" : view;
	for (const [name, button] of Object.entries(viewSwitchState.pressed)) {
		const on = !match && name === key;
		button.classList.toggle("on", on);
		button.setAttribute("aria-checked", String(on));
	}
	const button3d = viewSwitchState.pressed["3d"];
	const has3D = Boolean(app.renderer && app.renderer.has3D);
	button3d.disabled = !has3D;
	button3d.title = has3D
		? "Orbit the same extruded slabs in perspective"
		: app.renderer && app.renderer.presentation !== "cpu" ? "3D pass unavailable on this device" : "Requires WebGPU";
	group.setAttribute("aria-label", match ? "Switch to a playground view" : "Render style");
	group.setAttribute("aria-busy", String(Boolean(app.pendingWork)));
	group.hidden = false;
}

if (typeof module !== "undefined") module.exports = { VIEW_KEYS, viewSwitchState, initViewSwitch, requestViewSwitch, syncViewSwitch };
