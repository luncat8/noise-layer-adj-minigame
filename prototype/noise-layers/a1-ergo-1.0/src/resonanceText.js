// owns: hidden phrase effect — grainy reconstruction of the text from signal
// edit for: text look, grain, reveal behaviour

let textCanvas = null;
let textCtx = null;
let textW = 0;
let textH = 0;
let lines = null;
let linesPhrase = null;

function ensureTextCanvas(w, h) {
	if (!textCanvas) {
		textCanvas = document.createElement("canvas");
		textCtx = textCanvas.getContext("2d", { willReadFrequently: true });
	}
	if (textW !== w || textH !== h) {
		textW = w;
		textH = h;
		textCanvas.width = w;
		textCanvas.height = h;
	}
	return textCtx;
}

function drawResonanceText(ctx, scene, signal, time, viewportWidth, viewportHeight) {
	if (signal < 0.018) return;
	if (scene.phrase !== linesPhrase) {
		linesPhrase = scene.phrase;
		lines = scene.phrase.split("\n");
	}
	const w = Math.max(280, Math.floor(Math.min(1080, viewportWidth - 36)));
	let longest = 0;
	for (const line of lines) if (line.length > longest) longest = line.length;
	const fontSize = Math.max(29, Math.min(88, w / (longest * 0.64)));
	const lineHeight = fontSize * 1.08;
	const h = Math.ceil(lineHeight * lines.length + fontSize * 0.9);
	const t = ensureTextCanvas(w, h);
	t.clearRect(0, 0, w, h);
	t.globalCompositeOperation = "source-over";
	t.globalAlpha = 1;
	t.textAlign = "center";
	t.textBaseline = "middle";
	t.font = `600 ${fontSize}px Inter, "Helvetica Neue", Arial, sans-serif`;
	t.fillStyle = "#ffffff";
	for (let index = 0; index < lines.length; index++) {
		t.fillText(lines[index], w / 2, h / 2 + (index - (lines.length - 1) / 2) * lineHeight, w * 0.96);
	}

	// The letterforms are cut from the moving material itself, not simply filled.
	t.globalCompositeOperation = "source-in";
	const gradient = t.createLinearGradient(0, 0, w, h);
	gradient.addColorStop(0, scene.ink);
	gradient.addColorStop(0.52, scene.layers[1].color);
	gradient.addColorStop(1, scene.ink);
	t.globalAlpha = 0.42 + signal * 0.5;
	t.fillStyle = gradient;
	t.fillRect(0, 0, w, h);

	const source = scene.layers[2].a;
	const textureSize = Math.max(150, fontSize * 2.35);
	const drift = time * (4 + scene.targetSpeed * 16);
	t.globalAlpha = 0.25 + signal * 0.45;
	for (let y = -textureSize; y < h + textureSize; y += textureSize) {
		for (let x = -textureSize; x < w + textureSize; x += textureSize) {
			t.drawImage(source, x + (drift % textureSize), y + ((drift * 0.37) % textureSize), textureSize, textureSize);
		}
	}

	// At low coherence only sparse grains survive. Phase lock resolves the glyph.
	const image = t.getImageData(0, 0, w, h);
	const data = image.data;
	const density = smoothstep(0.02, 0.88, signal);
	const frame = Math.floor(time * 11);
	for (let y = 0; y < h; y++) {
		const scan = 0.88 + Math.sin(y * 0.43 + time * 2.1) * 0.12;
		for (let x = 0; x < w; x++) {
			const p = (y * w + x) * 4 + 3;
			if (data[p] === 0) continue;
			const grain = hash2(x, y, frame * 17 + scene.seed);
			const breakup = 1 - density;
			const survival = clamp((density - grain * breakup * 1.28) * 3.8);
			const dash = 0.76 + 0.24 * Math.sin(x * 0.075 - time * 4.2 + y * 0.013);
			data[p] *= survival * scan * dash;
		}
	}
	t.putImageData(image, 0, 0);

	const dx = (viewportWidth - w) / 2;
	const dy = viewportHeight * 0.47 - h / 2;
	const slices = signal > 0.9 ? 1 : 22;
	const sliceHeight = h / slices;
	ctx.save();
	ctx.globalCompositeOperation = "screen";
	ctx.globalAlpha = clamp(signal * 1.55);
	ctx.shadowColor = scene.ink;
	ctx.shadowBlur = 7 + signal * 20;
	for (let i = 0; i < slices; i++) {
		const jitter = slices === 1 ? 0 : (hash2(i, frame, scene.seed) - 0.5) * Math.pow(1 - signal, 2) * 46;
		ctx.drawImage(textCanvas, 0, i * sliceHeight, w, sliceHeight, dx + jitter, dy + i * sliceHeight, w, sliceHeight);
	}
	ctx.restore();

	if (signal > 0.16) {
		ctx.save();
		ctx.globalAlpha = clamp((signal - 0.16) * 0.65);
		ctx.fillStyle = scene.ink;
		ctx.textAlign = "center";
		ctx.font = '500 8px ui-monospace, SFMono-Regular, Menlo, monospace';
		const tracking = signal > 0.88 ? "T E M P O R A L   P H A S E   L O C K" : "R E C O N S T R U C T I N G   S I G N A L";
		ctx.fillText(tracking, viewportWidth / 2, dy + h + 16);
		ctx.restore();
	}
}

if (typeof module !== "undefined") module.exports = { drawResonanceText };
