// owns: DOM-free solid edge-profile math
// edit for: bevel depth profiles and geometry normals

const SURFACE_EDGE_PROFILES = Object.freeze({ flat: 0, chamfer: 1, rounded: 2 });

// u runs from the contour (0) toward the front face (1); output normals face the viewer.
function surfaceGeometryProfile(edge, u, thickness, bevelWidth, nx, ny, out) {
	if (!(thickness > 0) || !(bevelWidth > 0) || u < 0 || u > 1) return false;
	const normalLength = Math.hypot(nx, ny);
	if (!(normalLength > 1e-8)) return false;
	const ox = nx / normalLength;
	const oy = ny / normalLength;
	if (edge === 'flat') {
		out.depth = thickness * 0.5;
		out.nx = ox;
		out.ny = oy;
		out.nz = 0;
		return true;
	}
	let depth;
	let slope;
	if (edge === 'chamfer') {
		depth = thickness * (1 - u);
		slope = -thickness / bevelWidth;
	} else if (edge === 'rounded') {
		const t = 1 - u;
		const root = Math.sqrt(Math.max(0, 1 - t * t));
		depth = thickness * (1 - root);
		slope = u === 0 ? -Infinity : -(thickness / bevelWidth) * t / root;
	} else {
		return false;
	}
	if (slope === -Infinity) {
		out.depth = depth;
		out.nx = ox;
		out.ny = oy;
		out.nz = 0;
		return true;
	}
	const gx = -slope * ox;
	const gy = -slope * oy;
	const inv = 1 / Math.hypot(gx, gy, 1);
	out.depth = depth;
	out.nx = gx * inv;
	out.ny = gy * inv;
	out.nz = -inv;
	return true;
}

if (typeof module !== 'undefined') module.exports = {
	SURFACE_EDGE_PROFILES,
	surfaceGeometryProfile
};
