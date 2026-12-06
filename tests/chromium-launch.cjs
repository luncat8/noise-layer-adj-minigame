// owns: headless Chromium launch with software WebGPU for browser runners
// edit for: bundled Chromium flags, NSS library extraction, CHROMIUM_PATH/CHROMIUM_ARGS overrides
const { chromium } = require('playwright-core');
const { execFileSync } = require('node:child_process');
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

// Bundled Chromium needs its NSS libraries; older packages do not extract them outside Lambda.
async function launch() {
	if (process.env.CHROMIUM_PATH) {
		const args = process.env.CHROMIUM_ARGS ? JSON.parse(process.env.CHROMIUM_ARGS) : ['--no-sandbox', '--enable-unsafe-webgpu'];
		return chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args, headless: true });
	}
	const mod = require('@sparticuz/chromium');
	const bundled = mod.default || mod;
	const executablePath = await bundled.executablePath();
	const libs = '/tmp/al2023';
	if (!fs.existsSync(path.join(libs, 'lib'))) {
		fs.mkdirSync(libs, { recursive: true });
		const tar = path.join(libs, 'al2023.tar');
		fs.writeFileSync(tar, zlib.brotliDecompressSync(fs.readFileSync(path.join(path.dirname(require.resolve('@sparticuz/chromium')), '../bin/al2023.tar.br'))));
		execFileSync('tar', ['xf', tar, '-C', libs]);
	}
	process.env.LD_LIBRARY_PATH = path.join(libs, 'lib') + ':/tmp:' + (process.env.LD_LIBRARY_PATH || '');
	const drop = new Set(['--in-process-gpu', '--single-process']);
	const args = [...bundled.args.filter((a) => !drop.has(a) && !a.startsWith('--headless')), '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader'];
	return chromium.launch({ executablePath, args, headless: true });
}

module.exports = { launch };
