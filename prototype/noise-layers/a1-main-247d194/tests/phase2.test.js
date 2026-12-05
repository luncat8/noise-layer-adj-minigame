// owns: focused automated checks for phase 2 correlation behavior
// edit for: match tile construction, correlation math, and mode dispatch
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { noisePixels } = require('../noise.js');
globalThis.noisePixels = noisePixels;
const match = require('../match.js');

function rng(seed) { return match.seededRandom(seed); }
function centeredBlock(size, half) {
	return i => {
		const x = i % size, y = (i / size) | 0;
		return x >= half && x < size - half && y >= half && y < size - half;
	};
}

test('upper tile copies lower inside the mask and inverts outside', () => {
	const size = 16;
	const lower = match.makeLower(size, 7);
	const mask = match.makeMask(size, centeredBlock(size, 4));
	const upper = match.upperFromLower(lower, mask);
	for (let i = 0; i < lower.length; i++) {
		if (mask[i]) assert.equal(upper[i], lower[i]);
		else assert.equal(upper[i], 255 - lower[i]);
	}
});

test('correlation peaks when the tiles are aligned and breaks under displacement', () => {
	const size = 32;
	const tiles = match.buildMatchTiles(size, 11, centeredBlock(size, 6));
	const aligned = match.correlationScore(tiles.lower, tiles.upper, 0, 0, tiles.mask, size);
	const dx = match.correlationScore(tiles.lower, tiles.upper, 6, 0, tiles.mask, size);
	const dy = match.correlationScore(tiles.lower, tiles.upper, 0, 6, tiles.mask, size);
	assert.ok(aligned > 0.95);
	assert.ok(aligned > dx);
	assert.ok(aligned > dy);
});

function near(actual, expected, eps = 1e-9) { assert.ok(Math.abs(actual - expected) < eps, actual + ' != ' + expected); }

test('player velocity is a float vector from angle and speed, so an exact match is reachable', () => {
	const state = { angle: Math.PI / 2, speed: 40, upperVel: [0, 0], target: [0, 40] };
	match.applyVelocity(state);
	near(state.upperVel[0], 0);
	near(state.upperVel[1], 40);
	near(match.driftSpeed(state), 0);
	state.angle += Math.PI / 180;
	match.applyVelocity(state);
	near(match.driftSpeed(state), 2 * 40 * Math.sin(Math.PI / 360));
});

test('puzzles hide direction or direction+speed and never start matched', () => {
	for (const hidden of ['direction', 'speed']) {
		for (let seed = 1; seed < 60; seed++) {
			const state = { hidden, size: 256, target: [0, 0], upperVel: [0, 0] };
			match.pickPuzzle(state, rng(seed));
			const targetSpeed = Math.hypot(state.target[0], state.target[1]);
			if (hidden === 'direction') {
				near(targetSpeed, match.MATCH_SPEED.fixed);
				assert.equal(state.speed, match.MATCH_SPEED.fixed);
			} else {
				assert.ok(targetSpeed >= match.MATCH_SPEED.targetMin && targetSpeed <= match.MATCH_SPEED.targetMax);
			}
			assert.ok(match.driftSpeed(state) > 10);
			assert.equal(state.ux - state.lx, 0);
		}
	}
});

test('solve sets angle, speed and velocity to the target and clears displacement', () => {
	const state = { angle: 0, speed: 20, target: [30, 40], upperVel: [0, 0], lx: 5, ly: 7, ux: 9, uy: 9 };
	match.applySolve(state);
	near(state.upperVel[0], 30);
	near(state.upperVel[1], 40);
	near(state.speed, 50);
	near(match.driftSpeed(state), 0);
	assert.equal(state.ux, state.lx);
	assert.equal(state.uy, state.ly);
});

test('re-align clears displacement without changing velocities', () => {
	const state = { target: [30, 40], upperVel: [10, 20], lx: 5, ly: 7, ux: 9, uy: 9 };
	match.applyRealign(state);
	assert.equal(state.ux, 5);
	assert.equal(state.uy, 7);
	assert.deepEqual(state.upperVel, [10, 20]);
});

test('relative offset is the shortest signed torus displacement and nudges restore phase', () => {
	const state = { size: 256, lx: 250, ly: 3, ux: 4, uy: 250 };
	const out = match.relativeOffset(state, [0, 0]);
	assert.deepEqual(out, [10, -9]);
	match.applyNudge(state, -10, 9);
	assert.deepEqual(match.relativeOffset(state, out), [0, 0]);
});

test('match advance respects velocity, wrap and pause', () => {
	const state = { size: 256, target: [10, 0], upperVel: [0, 0], lx: 255, ly: 0, ux: 0, uy: 0 };
	match.advanceMatch(state, 1, false);
	assert.equal(state.lx, 9);
	assert.equal(state.ux, 0);
	match.advanceMatch(state, 1, true);
	assert.equal(state.lx, 9);
});

test('match tiles build at every supported size', () => {
	for (const size of [128, 256, 512]) {
		const tiles = match.buildMatchTiles(size, 3, centeredBlock(size, 8));
		assert.equal(tiles.lower.length, size * size);
		assert.equal(tiles.upper.length, size * size);
		assert.equal(tiles.mask.length, size * size);
	}
});

test('render loop dispatches to the match scene in match mode', () => {
	const calls = { update: 0, render: 0, controls: 0 };
	const context = { setTransform() {}, fillRect() {} };
	const sandbox = {
		app: { mode: 'match', context, canvas: { width: 256, height: 256 }, ratio: 1, layers: [], lastTime: 1000, paused: false },
		requestAnimationFrame() {},
		matchUpdate: () => calls.update++,
		matchRender: () => calls.render++,
		matchControlsFrame: () => calls.controls++
	};
	vm.createContext(sandbox);
	vm.runInContext(fs.readFileSync('renderer.js', 'utf8'), sandbox);
	sandbox.renderFrame(1050);
	assert.equal(calls.update, 1);
	assert.equal(calls.render, 1);
	assert.equal(calls.controls, 1);
});

test('render loop draws layers in playground mode', () => {
	const layer = { index: 0, canvas: { width: 256, height: 256 }, x: 0, y: 0, vx: 10, vy: 0, visible: true, pattern: {} };
	const context = { setTransform() {}, fillRect() {}, save() {}, restore() {}, translate() {} };
	const sandbox = {
		app: { mode: 'playground', context, canvas: { width: 256, height: 256 }, ratio: 1, layers: [layer], lastTime: 1000, paused: false },
		requestAnimationFrame() {}
	};
	vm.createContext(sandbox);
	vm.runInContext(fs.readFileSync('renderer.js', 'utf8'), sandbox);
	sandbox.renderFrame(1050);
	assert.equal(layer.x, 0.5);
});
