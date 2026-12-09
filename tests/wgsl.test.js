// owns: WGSL source validation for every shader module the renderers compile
// edit for: shader sources, validator wiring
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const run = promisify(execFile);

Object.assign(globalThis, require('../noise.js'), require('../world.js'), require('../lighting.js'), require('../surface-geometry.js'), require('../surface-lighting.js'), require('../surface-bounce.js'), require('../renderer-wgpu-surface.js'), require('../renderer-wgpu-bounce.js'), require('../camera3d.js'), require('../mesh-extrude.js'), require('../renderer-wgpu-3d-frame.js'), require('../renderer-wgpu-3d.js'));
const { wgpuShaders, wgpuCommon } = require('../renderer-wgpu.js');
globalThis.wgpuCommon = wgpuCommon;

const surface = require('../renderer-wgpu-surface.js');
const bounce = require('../renderer-wgpu-bounce.js');
const three = require('../renderer-wgpu-3d.js');

function shaderModules() {
	const modules = Object.entries(wgpuShaders).map(([name, code]) => [name, code]);
	modules.push(['surface', surface.wgpuSurfaceShader(false)], ['surface-bounce', surface.wgpuSurfaceShader(true)]);
	modules.push(['surface-bounce-direct', bounce.wgpuSurfaceBounceShader()], ['surface-bounce-gather', bounce.wgpuSurfaceBounceShader('gather')], ['3d', three.wgpu3dShader], ['3d-sprite', three.wgpu3dSpriteShader]);
	return modules;
}

function validator() {
	try { return require.resolve('naga-wasi-cli/bin/naga.mjs'); } catch (_) { return null; }
}

// A mocked GPU device never compiles WGSL, so syntax like assigning to a `let` reaches hardware only.
// Install the validator once per machine: npm i --no-save naga-wasi-cli
test('every shader module passes WGSL validation', { skip: !validator() && 'install naga-wasi-cli to validate WGSL sources' }, async () => {
	const cli = validator();
	const dir = await mkdtemp(join(tmpdir(), 'wgsl-'));
	try {
		for (const [name, code] of shaderModules()) {
			await writeFile(join(dir, name + '.wgsl'), code);
			try {
				await run(process.execPath, [cli, name + '.wgsl'], { cwd: dir, timeout: 60000 });
			} catch (error) {
				assert.fail(`${name}: ${String(error.stderr || error.message).replace(/^.*ExperimentalWarning.*$/gm, '').trim()}`);
			}
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
