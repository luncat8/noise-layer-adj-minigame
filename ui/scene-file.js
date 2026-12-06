// owns: local PNG snapshot save/open controls and download lifetime
// edit for: file picker wiring, image decode check, user-facing import/export status

const sceneFile = {
	busy: false,
	saveBtn: null,
	openBtn: null,
	fileInput: null,
	getCanvas: null,
	onStatus: null,
};

function sceneFileStatus(msg, err) {
	if (sceneFile.onStatus) sceneFile.onStatus(msg, Boolean(err));
}

function sceneFileLock(busy) {
	sceneFile.busy = busy;
	if (sceneFile.saveBtn) sceneFile.saveBtn.disabled = busy || app.renderer.canSnapshot === false;
	if (sceneFile.openBtn) sceneFile.openBtn.disabled = busy;
}

async function saveScenePNG() {
	if (sceneFile.busy) return;
	if (app.renderer.canSnapshot === false) {
		sceneFileStatus("PNG saving requires the CPU renderer (?renderer=cpu).", true);
		return;
	}
	sceneFileLock(true);
	sceneFileStatus("Saving PNG…", false);
	try {
		const scene = captureScene();
		app.renderNow();
		const src = sceneFile.getCanvas();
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

async function openScenePNG(file) {
	if (!file || sceneFile.busy) return;
	sceneFileLock(true);
	sceneFileStatus("Opening PNG…", false);
	try {
		if (file.size > PNG_LIMIT) throw Error("PNG exceeds the 16 MiB file limit.");
		const bytes = new Uint8Array(await file.arrayBuffer());
		const data = extractPNGScene(bytes);
		const prepared = prepareScene(data);
		// Container checks alone cannot verify the compressed IDAT stream.
		if (typeof createImageBitmap === "function") {
			const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
			bitmap.close();
		}
		app.applyPreparedScene(prepared);
		app.renderNow();
		sceneFileStatus("Editable scene restored.", false);
	} catch (err) {
		sceneFileStatus("Open failed: " + err.message, true);
	} finally {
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

if (typeof module !== "undefined") module.exports = { sceneFile, initSceneFiles, saveScenePNG, openScenePNG };
