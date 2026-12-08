// owns: reproducible standalone geometry.2 extraction timing
// edit for: mesh-resolution CPU build and memory measurements
const { buildExtrudedMesh } = require('../mesh-extrude.js');
const size = 1024, pix = new Uint8ClampedArray(size * size * 4);
for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) pix[(y * size + x) * 4 + 3] = Math.hypot(x + 0.5 - 512, y + 0.5 - 512) < 320 ? 255 : 0;
const layer = { pix, scale: 1, material: { edge: 'rounded', edgeWidth: 8 } };
for (const resolution of [128, 256, 512]) {
	const options = { resolution };
	buildExtrudedMesh(layer, 'medium', options);
	const times = [];
	let mesh;
	for (let run = 0; run < 9; run++) {
		const start = performance.now();
		mesh = buildExtrudedMesh(layer, 'medium', options);
		times.push(performance.now() - start);
	}
	times.sort((a, b) => a - b);
	console.log(JSON.stringify({ mesh_res: resolution, mesh_build_ms: +times[1].toFixed(3), tris: mesh.triCount, mesh_bytes: mesh.vertices.byteLength + mesh.indices.byteLength }));
}
