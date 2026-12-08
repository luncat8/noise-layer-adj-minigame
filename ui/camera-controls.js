// owns: 3D Camera control panel — view presets, FOV, fog, mesh detail, MSAA and wireframe
// edit for: camera panel layout, view buttons and 3D render options

const cameraControls = { host: null, close: null, refs: null };

function initCameraControls(host, close) {
	cameraControls.host = host;
	cameraControls.close = close;
}

function syncCameraControls(world, active) {
	const host = cameraControls.host;
	if (!host) return;
	host.hidden = active !== "camera";
	if (host.hidden) return;
	host.innerHTML = "";
	const head = elt("div", "panel-head");
	head.append(elt("span", "up", "Camera"));
	const close = makeBtn({ text: "×", title: "Close", onClick: cameraControls.close });
	close.className = "x-btn";
	head.append(close);
	host.append(head, cameraGroup());
}

function cameraGroup() {
	const grp = makeGroup("Camera");
	const cam = () => app.camera;
	const opts = () => app.cameraOptions;
	const viewRow = elt("div", "tool-row");
	for (const name of ["hero", "top", "side", "back"]) {
		viewRow.append(makeBtn({
			text: name[0].toUpperCase() + name.slice(1),
			title: "Jump to the " + name + " view",
			onClick: () => { camera3dPreset(cam(), name); app.renderNow(); },
		}));
	}
	grp.body.append(viewRow);
	const fov = makeSlider({ label: "FOV", min: 25, max: 90, step: 1, value: cam().fov, show: (v) => v + "°", onInput: (v) => { cam().fov = v; app.renderNow(); } });
	fov.el.title = "Vertical field of view in degrees.";
	grp.body.append(fov.el);
	const fog = makeSlider({ label: "Fog", value: cam().fog, onInput: (v) => { cam().fog = v; app.renderNow(); } });
	fog.el.title = "Horizon fog toward the background at grazing angles.";
	grp.body.append(fog.el);
	const detailRow = elt("label", "row");
	detailRow.title = "Mesh extraction resolution per tile.";
	detailRow.append(elt("span", "row-label", "Detail"));
	const detail = makeSeg({
		options: [
			{ value: "low", label: "Low" },
			{ value: "medium", label: "Med" },
			{ value: "high", label: "High" },
		],
		get: () => cam().meshQuality,
		onChange: (v) => { cam().meshQuality = v; detail.refresh(); app.renderNow(); },
	});
	detailRow.append(detail.el);
	grp.body.append(detailRow);
	const msaa = makeCheck({
		label: "4× MSAA",
		title: "Antialias the 3D pass with 4× multisampling.",
		checked: Boolean(opts().msaa),
		onChange: (v) => { opts().msaa = v; app.renderNow(); },
	});
	grp.body.append(msaa.el);
	const wire = makeCheck({
		label: "Wireframe",
		title: "Overlay the extruded mesh wireframe.",
		checked: Boolean(opts().wireframe),
		onChange: (v) => { opts().wireframe = v; app.renderNow(); },
	});
	grp.body.append(wire.el);
	grp.body.append(
		elt("p", "compass-note", "Drag: orbit · Shift/right-drag: pan · Ctrl+wheel: zoom"),
		elt("p", "compass-note", "Wheel: light depth · Shift+wheel: power · R: reset"),
	);
	cameraControls.refs = { fov, fog, detail, msaa, wire };
	return grp.el;
}

if (typeof module !== "undefined")
	module.exports = { initCameraControls, syncCameraControls };
