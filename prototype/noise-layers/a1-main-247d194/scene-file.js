// owns: local PNG save/open controls and snapshot download lifetime
// edit for: file interaction, progress and user-facing import errors
let sceneFileBusy = false;

function setSceneFileStatus(message, error = false) {
	$('sceneFileStatus').textContent = message;
	$('sceneFileStatus').dataset.error = String(error);
}

function sceneFileLock(busy) {
	sceneFileBusy = busy;
	$('savePNG').disabled = $('openPNG').disabled = busy;
}

async function saveScenePNG() {
	if (sceneFileBusy) return;
	sceneFileLock(true);
	setSceneFileStatus('Saving snapshot…');
	try {
		const scene = captureScene();
		drawArtwork();
		const snapshot = document.createElement('canvas');
		const scale = Math.min(1, 8192 / app.canvas.width, 8192 / app.canvas.height, Math.sqrt(8388608 / (app.canvas.width * app.canvas.height)));
		snapshot.width = Math.max(1, Math.floor(app.canvas.width * scale));
		snapshot.height = Math.max(1, Math.floor(app.canvas.height * scale));
		snapshot.getContext('2d').drawImage(app.canvas, 0, 0, snapshot.width, snapshot.height);
		const blob = await new Promise(resolve => snapshot.toBlob(resolve, 'image/png'));
		if (!blob) throw Error('Could not encode the snapshot.');
		const png = embedPNGScene(new Uint8Array(await blob.arrayBuffer()), scene);
		const url = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = 'noise-field-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png';
		document.body.appendChild(link);
		link.click();
		link.remove();
		// Keep the URL alive until the browser has started the download.
		setTimeout(() => URL.revokeObjectURL(url), 60000);
		setSceneFileStatus('Saved a still snapshot with an editable scene.');
	} catch (error) {
		setSceneFileStatus('Save failed: ' + error.message, true);
	} finally {
		sceneFileLock(false);
	}
}

async function openScenePNG(file) {
	if (!file || sceneFileBusy) return;
	sceneFileLock(true);
	setSceneFileStatus('Opening scene…');
	try {
		if (file.size > PNG_LIMIT) throw Error('PNG exceeds the 16 MiB file limit.');
		const bytes = new Uint8Array(await file.arrayBuffer());
		const data = extractPNGScene(bytes);
		// Container checks alone cannot validate the compressed image stream.
		const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
		bitmap.close();
		restoreScene(data);
		drawArtwork();
		setSceneFileStatus('Editable scene restored.');
	} catch (error) {
		setSceneFileStatus('Open failed: ' + error.message + ' Current scene unchanged.', true);
	} finally {
		sceneFileLock(false);
		$('scenePNGInput').value = '';
	}
}

function initSceneFiles() {
	$('savePNG').addEventListener('click', saveScenePNG);
	$('openPNG').addEventListener('click', () => $('scenePNGInput').click());
	$('scenePNGInput').addEventListener('change', event => openScenePNG(event.target.files[0]));
}
