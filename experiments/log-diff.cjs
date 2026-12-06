// owns: key-by-key comparison of two machine-format experiment logs
// edit for: identity keys, compared metrics, flag threshold
const fs = require('node:fs');
const [preFile, postFile, threshold = '0.05'] = process.argv.slice(2);
const parse = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => Object.fromEntries(line.split(' ').map((pair) => pair.split('='))));
const metric = (key) => key.endsWith('_ms') || key.startsWith('fps');
const identity = (row) => Object.keys(row).filter((key) => !metric(key) && key !== 'plan').map((key) => `${key}=${row[key]}`).join(' ');
const pre = new Map(parse(preFile).map((row) => [identity(row), row]));
for (const row of parse(postFile)) {
	const base = pre.get(identity(row));
	if (!base) continue;
	for (const key of Object.keys(row).filter(metric)) {
		const delta = (row[key] - base[key]) / base[key];
		console.log(`${identity(row)} key=${key} pre=${base[key]} post=${row[key]} delta=${delta.toFixed(3)} flag=${Math.abs(delta) > Number(threshold) ? 1 : 0}`);
	}
}
