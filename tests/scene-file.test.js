// owns: file UI routing, atomic import failures, decoder cleanup and asynchronous save regressions
// edit for: ordinary raster imports, metadata priority and snapshot pose locking
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const zlib = require('node:zlib');
const png = require('../png.js');

function chunk(type, data = Buffer.alloc(0)) {
	const out = Buffer.alloc(data.length + 12);
	out.writeUInt32BE(data.length); out.write(type, 4); out.set(data, 8);
	out.writeUInt32BE(png.pngChecksum(out, 4, out.length - 4), out.length - 4);
	return out;
}

function image() {
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])),
		chunk('IDAT', zlib.deflateSync(Buffer.from([0, 12, 34, 56, 128]))), chunk('IEND')
	]);
}

function harness() {
	const calls = { prepared: [], applied: [], images: [], statuses: [], revoked: [], renders: 0 };
	const pixels = new Uint8ClampedArray([12, 34, 56, 128]);
	const bitmap = { width: 1, height: 1, close() { calls.closed = true; } };
	const canvas = {
		width: 1, height: 1,
		getContext: () => ({
			drawImage(...args) { calls.draw = args; }, getImageData: () => ({ data: pixels }),
		}),
		toBlob(resolve) { resolve(new Blob([image()], { type: 'image/png' })); },
	};
	const app = {
		renderer: {}, renderNow() { calls.renders++; },
		applyPreparedScene(data) { calls.applied.push(data); },
		applyImageTextures(data) { calls.images.push(data); },
	};
	const sandbox = {
		Uint8Array, Blob, TextEncoder, TextDecoder, DataView, setTimeout: fn => fn(),
		app, TILE: 1024, resetLightPreset() { calls.lightReset = true; },
		prepareScene(data) { calls.prepared.push(data); if (!data || data.version !== 3) throw Error('Unsupported scene'); return data; },
		captureScene: () => ({ version: 3, pose: app.pose }),
		createImageBitmap: async () => bitmap,
		URL: { createObjectURL(blob) { calls.blob = blob; return 'blob:test'; }, revokeObjectURL(url) { calls.revoked.push(url); } },
		document: { createElement: tag => tag === 'canvas' ? { ...canvas } : { click() { calls.downloaded = true; }, remove() {} }, body: { append() {} } },
	};
	const context = vm.createContext(sandbox);
	for (const path of ['png.js', 'ui/scene-file.js']) vm.runInContext(fs.readFileSync(path, 'utf8'), context);
	const state = vm.runInContext('sceneFile', context);
	Object.assign(state, {
		saveBtn: {}, openBtn: {}, fileInput: { value: 'selected' }, getCanvas: () => canvas,
		onStatus: (msg, error) => calls.statuses.push({ msg, error }),
		beforeCapture: () => { calls.flushed = true; },
	});
	return { context, sandbox, state, calls, app, canvas, bitmap, pixels };
}

const file = (bytes, type = 'image/png') => new Blob([bytes], { type });

test('metadata restores a scene, ordinary raster images import textures, and decoders are closed', async () => {
	const h = harness();
	await h.context.openScenePNG(file(png.embedPNGScene(image(), { version: 3, pose: 7 })));
	assert.equal(h.calls.applied.length, 1);
	assert.equal(h.calls.lightReset, true);
	assert.equal(h.calls.applied[0].pose, 7);
	assert.equal(h.calls.images.length, 0);
	assert.ok(h.calls.closed);
	for (const bytes of [image(), Buffer.from([255, 216, 255, 0]), Buffer.from('RIFF0000WEBP')]) {
		await h.context.openScenePNG(file(bytes));
		assert.equal(h.calls.images.at(-1), h.pixels);
		assert.deepEqual(h.calls.draw.slice(1), [0, 0, 1024, 1024]);
	}
	assert.equal(h.calls.images.length, 3);
	assert.equal(h.calls.applied.length, 1);
	assert.equal(h.state.busy, false);
	assert.equal(h.state.fileInput.value, '');
});

test('broken metadata, unsupported scenes, corrupt containers and bad decodes never fall back to textures', async () => {
	const h = harness();
	const source = image();
	const malformed = Buffer.concat([source.subarray(0, -12), chunk('nfSc', Buffer.from('{bad')), source.subarray(-12)]);
	const corrupt = Buffer.from(source); corrupt[40] ^= 1;
	for (const bytes of [malformed, corrupt, png.embedPNGScene(source, null), png.embedPNGScene(source, { version: 2 }), Buffer.from('not an image')]) {
		await h.context.openScenePNG(file(bytes));
		assert.equal(h.calls.statuses.at(-1).error, true);
	}
	h.sandbox.createImageBitmap = async () => { throw Error('decode failed'); };
	await h.context.openScenePNG(file(source));
	assert.match(h.calls.statuses.at(-1).msg, /decode failed/);
	h.sandbox.createImageBitmap = async () => ({ width: 8193, height: 1, close() { h.calls.closed = true; } });
	await h.context.openScenePNG(file(source));
	assert.match(h.calls.statuses.at(-1).msg, /dimensions/);
	assert.ok(h.calls.closed);
	await h.context.openScenePNG({ size: png.PNG_LIMIT + 1 });
	assert.match(h.calls.statuses.at(-1).msg, /file limit/);
	assert.deepEqual(h.calls.applied, []);
	assert.deepEqual(h.calls.images, []);
	assert.equal(h.state.busy, false);
	assert.equal(h.state.openBtn.disabled, false);
});

test('fallback image decoding releases URLs on success and failure', async () => {
	const h = harness();
	h.sandbox.createImageBitmap = undefined;
	h.sandbox.Image = class { constructor() { this.width = this.height = 1; } async decode() {} };
	await h.context.openScenePNG(file(image()));
	assert.equal(h.calls.images.length, 1);
	assert.deepEqual(h.calls.revoked, ['blob:test']);
	h.sandbox.Image = class { async decode() { throw Error('bad image'); } };
	await h.context.openScenePNG(file(image()));
	assert.deepEqual(h.calls.revoked, ['blob:test', 'blob:test']);
	assert.equal(h.calls.images.length, 1);
});

test('GPU save flushes paint and freezes metadata before awaiting pixels; save/open stay locked', async () => {
	const h = harness();
	let release;
	h.app.pose = 7;
	h.app.renderer = { snapshot: () => new Promise(resolve => { release = resolve; }) };
	h.state.getCanvas = () => { throw Error('must use renderer snapshot'); };
	const pending = h.context.saveScenePNG();
	assert.equal(h.state.busy, true);
	assert.ok(h.calls.flushed);
	assert.equal(h.calls.renders, 1);
	h.context.refreshSceneFiles();
	assert.equal(h.state.saveBtn.disabled, true);
	await h.context.saveScenePNG();
	await h.context.openScenePNG(file(image()));
	assert.equal(h.calls.images.length, 0);
	h.app.pose = 99;
	release(h.canvas);
	await pending;
	assert.equal(h.calls.downloaded, true);
	assert.deepEqual(png.extractPNGScene(new Uint8Array(await h.calls.blob.arrayBuffer())), { version: 3, pose: 7 });
	assert.equal(h.state.saveBtn.disabled, false);
	assert.equal(h.state.openBtn.disabled, false);
});

test('a file picked during a save can be selected again afterwards', async () => {
	const h = harness();
	let release;
	h.app.renderer = { snapshot: () => new Promise(resolve => { release = resolve; }) };
	const pending = h.context.saveScenePNG();
	await h.context.openScenePNG(file(image()));
	assert.equal(h.state.fileInput.value, '');
	assert.equal(h.calls.images.length, 0);
	release(h.canvas);
	await pending;
	await h.context.openScenePNG(file(image()));
	assert.equal(h.calls.images.length, 1);
});

test('CPU saves keep working and snapshot errors unlock controls without a download', async () => {
	const h = harness();
	await h.context.saveScenePNG();
	assert.ok(h.calls.downloaded);
	h.calls.downloaded = false;
	h.app.renderer = { snapshot: async () => { throw Error('device lost'); } };
	await h.context.saveScenePNG();
	assert.match(h.calls.statuses.at(-1).msg, /device lost/);
	assert.equal(h.calls.downloaded, false);
	assert.equal(h.state.busy, false);
	h.app.renderer.canSnapshot = false;
	await h.context.saveScenePNG();
	assert.match(h.calls.statuses.at(-1).msg, /unavailable/);
});
