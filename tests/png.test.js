// owns: PNG metadata container regressions
// edit for: chunk preservation, corruption and import size limits
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { embedPNGScene, extractPNGScene, pngChunks, pngChecksum, PNG_LIMIT } = require('../png.js');

function chunk(type, data = Buffer.alloc(0)) {
	const result = Buffer.alloc(data.length + 12);
	result.writeUInt32BE(data.length);
	result.write(type, 4);
	result.set(data, 8);
	result.writeUInt32BE(pngChecksum(result, 4, result.length - 4), result.length - 4);
	return result;
}

function image(width = 1, height = 1) {
	const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
	header.writeUInt32BE(width);
	header.writeUInt32BE(height, 4);
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
		chunk('tEXt', Buffer.from('Comment\0keep me')), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 12, 34, 56, 255]))), chunk('IEND')
	]);
}

test('PNG metadata round-trips Unicode and preserves every unrelated chunk byte', () => {
	const source = image();
	const scene = { format: 'noise-field/scene', version: 1, word: '波 / field' };
	const result = embedPNGScene(source, scene);
	assert.deepEqual(extractPNGScene(result), scene);
	const chunks = pngChunks(result);
	const restored = Buffer.concat([source.subarray(0, 8), ...chunks.filter(c => c.type !== 'nfSc').map(c => result.subarray(c.start, c.end))]);
	assert.deepEqual(restored, source);
	const replacement = embedPNGScene(result, { ...scene, version: 2 });
	assert.equal(pngChunks(replacement).filter(c => c.type === 'nfSc').length, 1);
	assert.equal(extractPNGScene(replacement).version, 2);
});

test('PNG reader rejects ordinary images, bad signatures, truncation and corruption', () => {
	const source = image();
	assert.throws(() => extractPNGScene(source), /no editable/);
	assert.throws(() => extractPNGScene(new Uint8Array(8)), /Not a PNG/);
	for (let i = 8; i < source.length; i++) assert.throws(() => extractPNGScene(source.subarray(0, i)));
	const corrupt = Buffer.from(source);
	corrupt[50] ^= 1;
	assert.throws(() => extractPNGScene(corrupt), /checksum/);
	const oversizedChunk = Buffer.from(source);
	oversizedChunk.writeUInt32BE(0xffffffff, 8);
	assert.throws(() => extractPNGScene(oversizedChunk), /Truncated/);
	assert.throws(() => extractPNGScene(Buffer.concat([source, Buffer.from([0])])), /ending/);
});

test('PNG reader enforces file and decoded dimension limits', () => {
	assert.throws(() => extractPNGScene(new Uint8Array(PNG_LIMIT + 1)), /file limit/);
	for (const [w, h] of [[0, 1], [8193, 1], [4096, 4096]]) assert.throws(() => extractPNGScene(image(w, h)), /dimensions/);
});

test('PNG reader rejects duplicate scene chunks and invalid JSON', () => {
	const valid = embedPNGScene(image(), { version: 1 });
	const meta = pngChunks(valid).find(c => c.type === 'nfSc');
	const duplicate = Buffer.concat([valid.subarray(0, meta.end), valid.subarray(meta.start)]);
	assert.throws(() => extractPNGScene(duplicate), /Duplicate/);
	const source = image();
	const invalid = Buffer.concat([source.subarray(0, -12), chunk('nfSc', Buffer.from('{broken')), source.subarray(-12)]);
	assert.throws(() => extractPNGScene(invalid), /Invalid Noise Field/);
});


test('optional scene lookup distinguishes an ordinary PNG from damaged metadata', () => {
	assert.equal(extractPNGScene(image(), true), undefined);
	assert.deepEqual(extractPNGScene(embedPNGScene(image(), { version: 3 }), true), { version: 3 });
	const source = image();
	const invalid = Buffer.concat([source.subarray(0, -12), chunk('nfSc', Buffer.from('{broken')), source.subarray(-12)]);
	assert.throws(() => extractPNGScene(invalid, true), /Invalid Noise Field/);
});
