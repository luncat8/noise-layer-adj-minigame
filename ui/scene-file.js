// owns: local PNG scene export and raster texture import controls and download lifetime
// edit for: file picker wiring, image decode check, user-facing import/export status

const sceneFile = {
	busy: false,
	saveBtn: null,
	openBtn: null,
	fileInput: null,
	getCanvas: null,
	beforeCapture: null,
	onStatus: null,
};

function sceneFileStatus(msg, err) {
	if (sceneFile.onStatus) sceneFile.onStatus(msg, Boolean(err));
}

function refreshSceneFiles() {
	const supported = app.renderer.canSnapshot !== false;
	if (sceneFile.saveBtn) {
		sceneFile.saveBtn.disabled = sceneFile.busy || !supported;
		sceneFile.saveBtn.title = supported ? 'Save an SDR PNG containing the editable scene' : 'PNG saving is unavailable for this renderer';
	}
	if (sceneFile.openBtn) sceneFile.openBtn.disabled = sceneFile.busy;
}

function sceneFileLock(busy) {
	sceneFile.busy = busy;
	refreshSceneFiles();
}

async function saveScenePNG() {
	if (sceneFile.busy) return;
	if (app.renderer.canSnapshot === false) {
		sceneFileStatus("PNG saving is unavailable for this renderer.", true);
		return;
	}
	sceneFileLock(true);
	sceneFileStatus("Saving PNG…", false);
	try {
		if (sceneFile.beforeCapture) sceneFile.beforeCapture();
		const scene = captureScene();
		app.renderNow();
		const renderer = app.renderer;
		const src = renderer.snapshot ? await renderer.snapshot() : sceneFile.getCanvas();
		const snapshot = document.createElement("canvas");
		const area = Math.max(1, src.width * src.height);
		const scale = Math.min(1, 8192 / Math.max(1, src.width), 8192 / Math.max(1, src.height), Math.sqrt(8388608 / area));
		snapshot.width = Math.max(1, Math.floor(src.width * scale));
		snapshot.height = Math.max(1, Math.floor(src.height * scale));
		snapshot.getContext("2d").drawImage(src, 0, 0, snapshot.width, snapshot.height);
		const blob = await new Promise((resolve) => snapshot.toBlob(resolve, "image/png"));
		if (!blob) throw Error("Could not encode snapshot.");
		const png = embedPNGScene(new Uint8Array(await blob.arrayBuffer()), scene);
		const url = URL.createObjectURL(new Blob([png], { type: "image/png" }));
		const link = document.createElement("a");
		link.href = url;
		link.download = "drift-" + new Date().toISOString().replace(/[:.]/g, "-") + ".png";
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(url), 60000);
		sceneFileStatus("Saved PNG with editable scene.", false);
	} catch (err) {
		sceneFileStatus("Save failed: " + err.message, true);
	} finally {
		sceneFileLock(false);
	}
}

function sceneFileImageType(bytes) {
	if (PNG_SIGNATURE.every((v, i) => bytes[i] === v)) return 'image/png';
	if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
	if (String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
		String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
	throw Error('Choose a PNG, JPEG or WebP image.');
}

async function decodeSceneFileImage(bytes, type) {
	const blob = new Blob([bytes], { type });
	if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
	const url = URL.createObjectURL(blob);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		return image;
	} finally {
		URL.revokeObjectURL(url);
	}
}

async function openScenePNG(file) {
	if (!file || sceneFile.busy) {
		if (sceneFile.fileInput) sceneFile.fileInput.value = "";
		return;
	}
	sceneFileLock(true);
	sceneFileStatus("Opening image…", false);
	let image;
	try {
		if (file.size > PNG_LIMIT) throw Error("Image exceeds the 16 MiB file limit.");
		const bytes = new Uint8Array(await file.arrayBuffer());
		const type = sceneFileImageType(bytes);
		const data = type === 'image/png' ? extractPNGScene(bytes, true) : undefined;
		const prepared = data === undefined ? null : prepareScene(data);
		image = await decodeSceneFileImage(bytes, type);
		if (!image.width || !image.height || image.width > 8192 || image.height > 8192 || image.width * image.height > 8388608) {
			throw Error('Image dimensions exceed the 8 megapixel limit.');
		}
		if (prepared) {
			resetLightPreset();
			app.applyPreparedScene(prepared);
			app.renderNow();
			sceneFileStatus("Editable scene restored.", false);
			return;
		}
		const tile = document.createElement('canvas');
		tile.width = tile.height = TILE;
		const ctx = tile.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(image, 0, 0, TILE, TILE);
		app.applyImageTextures(ctx.getImageData(0, 0, TILE, TILE).data);
		app.renderNow();
		sceneFileStatus("Image applied to all playground layers; preset settings kept.", false);
	} catch (err) {
		sceneFileStatus("Open failed: " + err.message, true);
	} finally {
		if (image && image.close) image.close();
		sceneFileLock(false);
		if (sceneFile.fileInput) sceneFile.fileInput.value = "";
	}
}

function initSceneFiles(opts) {
	Object.assign(sceneFile, opts);
	sceneFile.saveBtn.addEventListener("click", saveScenePNG);
	sceneFile.openBtn.addEventListener("click", () => sceneFile.fileInput.click());
	sceneFile.fileInput.addEventListener("change", (e) => openScenePNG(e.target.files && e.target.files[0]));
}

if (typeof module !== "undefined") module.exports = { sceneFile, initSceneFiles, refreshSceneFiles, saveScenePNG, openScenePNG, sceneFileImageType, decodeSceneFileImage };
