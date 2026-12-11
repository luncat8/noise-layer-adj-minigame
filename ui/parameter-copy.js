// owns: compact GUI parameter snapshots, checkpoints, diffs and clipboard actions
// edit for: copied settings, arg=value formatting and clipboard feedback

const PARAMETER_COPY_FORMAT = "noise-field/gui-parameters";
const PARAMETER_COPY_VERSION = 1;

const parameterCopy = { buttons: null, capture: null, beforeCapture: null, checkpoint: null, onStatus: null };

function parameterNumber(value, fallback = 0) {
	if (!Number.isFinite(value)) return fallback;
	if (Number.isInteger(value)) return value;
	const rounded = Math.round(value * 100000) / 100000;
	return Object.is(rounded, -0) ? 0 : rounded;
}

function parameterAngle(value) {
	return parameterNumber(Math.atan2(Math.sin(value), Math.cos(value)));
}

function parameterVector(values, fallback) {
	return Array.from(values || fallback, (value) => parameterNumber(value));
}

function parameterLighting(source = {}) {
	return {
		dim: Boolean(source.dim),
		background: Boolean(source.background),
		deep: Boolean(source.deep),
		mode: source.mode ?? "emission",
		ambient: parameterNumber(source.ambient),
		depthScale: parameterNumber(source.depthScale, 1),
		softness: parameterNumber(source.softness),
		quality: source.quality ?? "medium",
		bounce: parameterNumber(source.indirect),
		rimWidth: parameterNumber(source.rimWidth, 4),
	};
}

function parameterGenerator(source = {}) {
	return {
		seed: parameterNumber(source.seed),
		colorMode: source.mode ?? "grey",
		slope: parameterNumber(source.slope),
		smooth: parameterNumber(source.smooth),
		distribution: source.dist ?? "uniform",
		contrast: parameterNumber(source.contrast, 1),
		colorA: source.a ?? "#ffffff",
		colorB: source.b ?? "#000000",
		tint: source.tint ?? "#ffffff",
		holes: source.holes ?? "none",
		holeAmount: parameterNumber(source.amount),
		holeSlope: parameterNumber(source.hslope),
		holeSize: parameterNumber(source.hsize),
		feather: parameterNumber(source.edge),
		edgeShade: parameterNumber(source.rim),
	};
}

function parameterMaterial(source = {}) {
	return {
		roughness: parameterNumber(source.roughness, 0.5),
		metallic: parameterNumber(source.metallic),
		emissive: source.emissive ?? "#000000",
		glow: parameterNumber(source.emissiveStrength),
		backlight: parameterNumber(source.transmission),
		rim: parameterNumber(source.rim),
		thickness: parameterNumber(source.thickness),
		edge: source.edge ?? "flat",
		bevel: parameterNumber(source.edgeWidth, 8),
	};
}

function parameterLight(source = {}) {
	return {
		x: parameterNumber(source.x),
		y: parameterNumber(source.y),
		z: parameterNumber(source.z),
		intensity: parameterNumber(source.i),
		color: parameterVector(source.color, [1, 0.9, 0.7]),
		radius: parameterNumber(source.radius, 0.3),
	};
}

function parameterMatch(source = {}, controls = {}) {
	return {
		word: source.word ?? "",
		tileSize: parameterNumber(source.size, 256),
		hidden: source.hidden ?? "direction",
		angle: parameterAngle(source.angle ?? 0),
		speed: parameterNumber(source.speed, 40),
		dial: controls.dial ?? "follow",
		assist: controls.assist ?? "radar",
		fine: Boolean(controls.fine),
		autoPrecision: Boolean(controls.autoPrecision),
		adaptiveTime: controls.adaptiveTime !== false,
	};
}

function parameterCamera(source = {}, options = {}) {
	return {
		yaw: parameterAngle(source.yaw ?? 0),
		pitch: parameterNumber(source.pitch),
		distance: parameterNumber(source.distance, 1.85),
		target: parameterVector(source.target, [0, 0, 0]),
		fov: parameterNumber(source.fov, 45),
		meshQuality: source.meshQuality ?? "medium",
		fog: parameterNumber(source.fog, 0.35),
		msaa: Boolean(options.msaa),
		wireframe: Boolean(options.wireframe),
	};
}

function buildGuiParameterSnapshot(state) {
	const world = state.world;
	const snapshot = {
		format: PARAMETER_COPY_FORMAT,
		version: PARAMETER_COPY_VERSION,
		mode: state.mode ?? "playground",
		selectedLayer: world?.layers?.length ? Math.max(0, Math.min(world.layers.length - 1, state.selectedLayer | 0)) + 1 : null,
	};

	if (world) {
		snapshot.scene = {
			name: world.name ?? "",
			palette: state.paletteName ?? world.pal ?? null,
			background: world.bg ?? "#000000",
			ink: world.ink ?? "#ffffff",
			depthFade: parameterNumber(world.fade),
			shadow: parameterNumber(world.shadow),
			flow: parameterNumber(world.rate, 1),
			tolerance: parameterNumber(world.tol, 8),
			shadowMode: world.lightShadow ?? "offset",
			lighting: parameterLighting(world.lighting),
			layers: world.layers.map((layer) => ({
				id: parameterNumber(layer.id),
				visible: Boolean(layer.visible),
				opacity: parameterNumber(layer.opacity, 1),
				scale: parameterNumber(layer.scale, 1),
				blend: layer.blend ?? "normal",
				angle: parameterAngle(layer.angle ?? 0),
				speed: parameterNumber(layer.speed),
				generator: parameterGenerator(layer.gen),
				material: parameterMaterial(layer.material),
			})),
			lights: (world.lights || []).map(parameterLight),
		};
	}

	// These live outside the world, so a scene swap must not be able to drop them from
	// the snapshot: the diff would then report whole blocks as added or removed.
	if (state.cursorLight) {
		snapshot.cursorLight = {
			on: Boolean(state.cursorLight.on),
			depth: parameterNumber(state.cursorLight.z),
			intensity: parameterNumber(state.cursorLight.i, 1),
			color: parameterVector(state.cursorLight.color, [1, 0.9, 0.7]),
			radius: parameterNumber(state.cursorLight.radius, 0.3),
		};
	}
	if (state.lightPreset !== undefined) snapshot.lightPreset = state.lightPreset ?? "scene";
	snapshot.keepLighting = Boolean(state.keepLighting);

	if (state.brush) {
		snapshot.brush = {
			tool: state.brush.tool ?? "paint",
			color: state.brush.color ?? "#ffffff",
			opacity: parameterNumber(state.brush.alpha, 0.6),
			size: parameterNumber(state.brush.size, 56),
			softness: parameterNumber(state.brush.soft, 0.5),
		};
	}
	if (state.match) snapshot.match = parameterMatch(state.match, state.matchControls);
	if (state.camera) snapshot.camera = parameterCamera(state.camera, state.cameraOptions);
	return snapshot;
}

function parameterRecord(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parameterChildPath(path, key) {
	return path ? path + "." + key : key;
}

function parameterIndexPath(path, index) {
	return path + "[" + index + "]";
}

function collectParameterAddition(value, path, changes) {
	if (Array.isArray(value)) {
		changes.push({ path: path + ".length", value: value.length });
		for (let i = 0; i < value.length; i++) collectParameterAddition(value[i], parameterIndexPath(path, i), changes);
		return;
	}
	if (parameterRecord(value)) {
		const keys = Object.keys(value).sort();
		if (!keys.length) changes.push({ path, value: {} });
		for (const key of keys) collectParameterAddition(value[key], parameterChildPath(path, key), changes);
		return;
	}
	changes.push({ path, value });
}

function collectParameterRemoval(value, path, changes) {
	if (Array.isArray(value)) {
		if (!value.length) changes.push({ path: path + ".length", value: 0 });
		for (let i = 0; i < value.length; i++) collectParameterRemoval(value[i], parameterIndexPath(path, i), changes);
		return;
	}
	if (parameterRecord(value)) {
		const keys = Object.keys(value).sort();
		if (!keys.length) changes.push({ path, value: null });
		for (const key of keys) collectParameterRemoval(value[key], parameterChildPath(path, key), changes);
		return;
	}
	changes.push({ path, value: null });
}

function collectParameterDiff(before, after, path, changes) {
	if (Object.is(before, after)) return;
	if (Array.isArray(before) && Array.isArray(after)) {
		if (before.length !== after.length) changes.push({ path: path + ".length", value: after.length });
		for (let i = 0; i < Math.max(before.length, after.length); i++) {
			const child = parameterIndexPath(path, i);
			if (i >= after.length) collectParameterRemoval(before[i], child, changes);
			else if (i >= before.length) collectParameterAddition(after[i], child, changes);
			else collectParameterDiff(before[i], after[i], child, changes);
		}
		return;
	}
	if (parameterRecord(before) && parameterRecord(after)) {
		const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
		for (const key of keys) {
			const child = parameterChildPath(path, key);
			if (!Object.hasOwn(after, key)) collectParameterRemoval(before[key], child, changes);
			else if (!Object.hasOwn(before, key)) collectParameterAddition(after[key], child, changes);
			else collectParameterDiff(before[key], after[key], child, changes);
		}
		return;
	}
	if (before === undefined) {
		collectParameterAddition(after, path, changes);
		return;
	}
	if (after === undefined) {
		collectParameterRemoval(before, path, changes);
		return;
	}
	changes.push({ path, value: after });
}

function readableParameterPath(path) {
	return path
		.replace(/^scene\.layers\.length$/, "scene.layerCount")
		.replace(/^scene\.lights\.length$/, "scene.lightCount")
		.replace(/^scene\.layers\[(\d+)\]/, (_match, index) => "layer[" + (Number(index) + 1) + "]")
		.replace(/^scene\.lights\[(\d+)\]/, (_match, index) => "light[" + (Number(index) + 1) + "]")
		.replace(/^scene\.lighting(?=\.|$)/, "lighting");
}

function parameterValueText(value) {
	if (typeof value === "string") return /^[A-Za-z0-9_#./:+-]*$/.test(value) ? value : JSON.stringify(value);
	return JSON.stringify(value);
}

function guiParameterChanges(before, after) {
	const changes = [];
	collectParameterDiff(before, after, "", changes);
	return changes
		.map((change) => ({ path: readableParameterPath(change.path), value: change.value }))
		.sort((a, b) => a.path.localeCompare(b.path));
}

function parameterChangesText(changes) {
	return changes.map((change) => change.path + "=" + parameterValueText(change.value)).join("\n");
}

function formatGuiParameterChanges(before, after) {
	return parameterChangesText(guiParameterChanges(before, after));
}

function fallbackClipboardWrite(text) {
	if (typeof document === "undefined" || typeof document.execCommand !== "function" || !document.body) return false;
	const field = document.createElement("textarea");
	field.value = text;
	field.setAttribute("readonly", "");
	field.style.position = "fixed";
	field.style.left = "-10000px";
	field.style.top = "0";
	document.body.append(field);
	try {
		field.select();
		return Boolean(document.execCommand("copy"));
	} catch {
		return false;
	} finally {
		field.remove();
	}
}

async function writeParameterClipboard(text) {
	if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {}
	}
	return fallbackClipboardWrite(text);
}

function parameterCopyStatus(message, isError = false) {
	if (parameterCopy.onStatus) parameterCopy.onStatus(message, isError);
}

// Deferred scene work (preset, new scene, solid build) must land before a snapshot,
// otherwise a checkpoint captures the outgoing scene and Copy changed reports the
// whole scene as edited.
function parameterSnapshot() {
	if (parameterCopy.beforeCapture) parameterCopy.beforeCapture();
	return parameterCopy.capture();
}

async function copyAllGuiParameters() {
	const text = JSON.stringify(parameterSnapshot());
	if (!await writeParameterClipboard(text)) {
		parameterCopyStatus("Clipboard copy failed. Allow clipboard access and try again.", true);
		return;
	}
	parameterCopyStatus("Copied compact GUI parameters.");
}

function setGuiParameterCheckpoint() {
	parameterCopy.checkpoint = JSON.stringify(parameterSnapshot());
	parameterCopy.buttons.changed.disabled = false;
	parameterCopyStatus("Parameter checkpoint set. Copy changes compares against this point.");
}

async function copyChangedGuiParameters() {
	if (!parameterCopy.checkpoint) {
		parameterCopyStatus("Set a parameter checkpoint first.", true);
		return;
	}
	const before = JSON.parse(parameterCopy.checkpoint);
	const after = parameterSnapshot();
	const changes = guiParameterChanges(before, after);
	if (!changes.length) {
		parameterCopyStatus("No parameters changed since the checkpoint.");
		return;
	}
	const text = parameterChangesText(changes);
	if (!await writeParameterClipboard(text)) {
		parameterCopyStatus("Clipboard copy failed. Allow clipboard access and try again.", true);
		return;
	}
	parameterCopyStatus("Copied " + changes.length + " changed parameter" + (changes.length === 1 ? "." : "s."));
}

function initParameterCopy(options) {
	parameterCopy.buttons = {
		all: options.copyButton,
		checkpoint: options.checkpointButton,
		changed: options.changedButton,
	};
	parameterCopy.capture = options.capture;
	parameterCopy.beforeCapture = options.beforeCapture || null;
	parameterCopy.onStatus = options.onStatus;
	parameterCopy.checkpoint = null;
	parameterCopy.buttons.changed.disabled = true;
	parameterCopy.buttons.all.addEventListener("click", () => copyAllGuiParameters());
	parameterCopy.buttons.checkpoint.addEventListener("click", setGuiParameterCheckpoint);
	parameterCopy.buttons.changed.addEventListener("click", () => copyChangedGuiParameters());
}

if (typeof module !== "undefined") module.exports = {
	buildGuiParameterSnapshot, guiParameterChanges, formatGuiParameterChanges,
	parameterValueText, fallbackClipboardWrite, initParameterCopy,
};
