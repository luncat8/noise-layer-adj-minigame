// owns: source syntax and global/HTML identifier checks
// edit for: static validation
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync('index.html', 'utf8');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
assert.equal(ids.length, new Set(ids).size, 'HTML IDs must be unique');
const files = [...html.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]);
let combined = '';
for (const file of files) {
	const source = fs.readFileSync(file, 'utf8');
	new vm.Script(source, { filename: file });
	for (const match of source.matchAll(/^(?:const|let|class|function)\s+(\w+)/gm)) {
		assert.ok(!ids.includes(match[1]), file + ': global collides with HTML ID: ' + match[1]);
	}
	combined += source + '\n';
}
new vm.Script(combined);
console.log('syntax_files=' + files.length + ' unique_ids=' + ids.length + ' global_id_collisions=0');
