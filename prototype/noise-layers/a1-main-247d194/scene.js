// owns: versioned scene format, validation and atomic scene replacement
// edit for: serialized settings, tile bytes and scene preparation API
const SCENE_FORMAT = 'noise-field/scene';

function sceneObject(value) {
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid scene object.');
	return value;
}

function sceneNumber(value, min, max) {
	if (!Number.isFinite(value) || value < min || value > max) throw Error('Invalid scene number.');
	return value;
}

function sceneChoice(value, choices) {
	if (!choices.includes(value)) throw Error('Unsupported scene setting.');
	return value;
}

function sceneBoolean(value) { return sceneChoice(value, [true, false]); }

function encodeSceneBytes(bytes) {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
	return btoa(binary);
}

function decodeSceneBytes(text, length) {
	if (typeof text !== 'string' || text.length !== 4 * Math.ceil(length / 3) || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) throw Error('Invalid scene pixel data.');
	const binary = atob(text);
	if (binary.length !== length) throw Error('Invalid scene pixel count.');
	const bytes = new Uint8ClampedArray(length);
	for (let i = 0; i < length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

function captureScene() {
	return {
		format: SCENE_FORMAT, version: 1,
		mode: app.mode, paused: app.paused, depth: app.depth,
		layers: app.layers.map(captureSceneLayer),
		match: captureMatchScene(), controls: captureMatchControls()
	};
}

function captureSceneLayer(layer) {
	return {
		distribution: layer.distribution, color: layer.color, holeSize: layer.holeSize,
		visible: layer.visible, x: layer.x, y: layer.y, vx: layer.vx, vy: layer.vy,
		pixels: encodeSceneBytes(layer.canvas.getContext('2d').getImageData(0, 0, 256, 256).data)
	};
}

function prepareSceneLayer(data, index) {
	sceneObject(data);
	const layer = {
		index, distribution: sceneChoice(data.distribution, ['white', 'brown']),
		color: sceneChoice(data.color, ['gray', 'rgb']), holeSize: sceneChoice(data.holeSize, [1, 8, 16, 32, 64, 128]),
		visible: sceneBoolean(data.visible), x: sceneNumber(data.x, -256, 256), y: sceneNumber(data.y, -256, 256),
		vx: sceneNumber(data.vx, -50, 50), vy: sceneNumber(data.vy, -50, 50),
		canvas: document.createElement('canvas'), renderCanvas: document.createElement('canvas'), pattern: null
	};
	layer.canvas.width = layer.canvas.height = layer.renderCanvas.width = layer.renderCanvas.height = 256;
	const ctx = layer.canvas.getContext('2d');
	const image = ctx.createImageData(256, 256);
	image.data.set(decodeSceneBytes(data.pixels, image.data.length));
	ctx.putImageData(image, 0, 0);
	return layer;
}

// Preparation validates and allocates everything without changing live state.
function prepareScene(data) {
	sceneObject(data);
	if (data.format !== SCENE_FORMAT || data.version !== 1) throw Error('Unsupported Noise Field scene version.');
	if (!Array.isArray(data.layers) || data.layers.length !== 4) throw Error('A scene must contain four layers.');
	const prepared = {
		mode: sceneChoice(data.mode, ['playground', 'match']), paused: sceneBoolean(data.paused),
		depth: sceneNumber(data.depth, 0, 0.5), layers: data.layers.map(prepareSceneLayer),
		match: prepareMatchScene(data.match), controls: prepareMatchControls(data.controls)
	};
	if (prepared.mode === 'match' && !prepared.match.generated) throw Error('Missing match puzzle.');
	for (const layer of prepared.layers) refreshLayer(layer, prepared.depth);
	return prepared;
}

function restoreScene(data) {
	const prepared = prepareScene(data);
	app.layers = prepared.layers;
	app.depth = prepared.depth;
	app.paused = prepared.paused;
	app.lastTime = 0;
	app.editing = null;
	$('editorDialog').close();
	restoreMatchScene(prepared.match);
	restoreMatchControls(prepared.controls);
	populateLayers();
	$('depthInput').value = app.depth * 100;
	$('depthValue').textContent = Math.round(app.depth * 100) + '%';
	syncPauseControl();
	setMode(prepared.mode);
}
