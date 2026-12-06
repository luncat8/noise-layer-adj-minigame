// owns: bounded PNG chunk parsing and Noise Field metadata encoding
// edit for: PNG container format, checksums and file limits
const PNG_LIMIT = 16 * 1024 * 1024;
const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_SCENE_CHUNK = 'nfSc';
const pngCRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	pngCRC[n] = c >>> 0;
}

function pngChecksum(bytes, start, end) {
	let c = 0xffffffff;
	for (let i = start; i < end; i++) c = pngCRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function pngChunks(bytes) {
	if (!(bytes instanceof Uint8Array) || bytes.length > PNG_LIMIT) throw Error('PNG exceeds the 16 MiB file limit.');
	if (bytes.length < 8 || !PNG_SIGNATURE.every((v, i) => bytes[i] === v)) throw Error('Not a PNG file.');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const chunks = [];
	let offset = 8, image = false, scene = false, endedImage = false;
	while (offset < bytes.length) {
		if (offset + 12 > bytes.length) throw Error('Truncated PNG chunk.');
		const length = view.getUint32(offset);
		const end = offset + 12 + length;
		if (end > bytes.length) throw Error('Truncated PNG chunk.');
		const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
		if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type)) throw Error('Invalid PNG chunk type.');
		if (pngChecksum(bytes, offset + 4, end - 4) !== view.getUint32(end - 4)) throw Error('PNG checksum failed.');
		if (!chunks.length && (type !== 'IHDR' || length !== 13)) throw Error('Missing PNG header.');
		if (type === 'IHDR') {
			if (chunks.length) throw Error('Duplicate PNG header.');
			const w = view.getUint32(offset + 8), h = view.getUint32(offset + 12);
			if (!w || !h || w > 8192 || h > 8192 || w * h > 8388608) throw Error('PNG dimensions exceed the 8 megapixel limit.');
		}
		if (type === 'IDAT') {
			if (endedImage) throw Error('Invalid PNG image chunk order.');
			image = true;
		} else if (image) endedImage = true;
		if (type === PNG_SCENE_CHUNK) {
			if (scene) throw Error('Duplicate Noise Field scene data.');
			scene = true;
		}
		chunks.push({ type, start: offset, end, data: bytes.subarray(offset + 8, end - 4) });
		offset = end;
		if (type !== 'IEND') continue;
		if (length || !image || offset !== bytes.length) throw Error('Invalid PNG ending.');
		return chunks;
	}
	throw Error('Missing PNG ending.');
}

function pngSceneChunk(scene) {
	const data = new TextEncoder().encode(JSON.stringify(scene));
	if (data.length > PNG_LIMIT - 20) throw Error('Scene data exceeds the file limit.');
	const chunk = new Uint8Array(data.length + 12);
	const view = new DataView(chunk.buffer);
	view.setUint32(0, data.length);
	for (let i = 0; i < 4; i++) chunk[4 + i] = PNG_SCENE_CHUNK.charCodeAt(i);
	chunk.set(data, 8);
	view.setUint32(chunk.length - 4, pngChecksum(chunk, 4, chunk.length - 4));
	return chunk;
}

function embedPNGScene(bytes, scene) {
	const chunks = pngChunks(bytes);
	const metadata = pngSceneChunk(scene);
	const kept = chunks.filter(chunk => chunk.type !== PNG_SCENE_CHUNK);
	const length = 8 + metadata.length + kept.reduce((sum, chunk) => sum + chunk.end - chunk.start, 0);
	if (length > PNG_LIMIT) throw Error('Snapshot exceeds the 16 MiB file limit.');
	const result = new Uint8Array(length);
	result.set(PNG_SIGNATURE);
	let offset = 8;
	for (const chunk of kept) {
		if (chunk.type === 'IEND') { result.set(metadata, offset); offset += metadata.length; }
		result.set(bytes.subarray(chunk.start, chunk.end), offset);
		offset += chunk.end - chunk.start;
	}
	return result;
}

function extractPNGScene(bytes, optional = false) {
	const chunk = pngChunks(bytes).find(chunk => chunk.type === PNG_SCENE_CHUNK);
	if (!chunk && optional) return undefined;
	if (!chunk) throw Error('This PNG has no editable Noise Field scene.');
	try {
		return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(chunk.data));
	} catch {
		throw Error('Invalid Noise Field scene data.');
	}
}

if (typeof module !== 'undefined') module.exports = { embedPNGScene, extractPNGScene, pngChunks, pngChecksum, PNG_LIMIT };
