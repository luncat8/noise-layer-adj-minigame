// owns: compact built-in scene recipes, seeded compositions and preset cursor defaults
// edit for: preset names, layer/material recipes, cursor setup and preset picker wiring
const HOLE_SIZE_STEP = { 1: 0, 4: 1 / 6, 8: 2 / 6, 16: 3 / 6, 32: 4 / 6, 64: 5 / 6, 128: 1 };
const MAX_PRESET_THICKNESS = 0.2;

const BUILTIN_PRESETS = [
	{
		id: 'classic', name: 'Classic drift', mode: 'playground', seed: 1701,
		description: 'Four crossing fields of grey grain with 32px windows.',
		distribution: 'white', color: 'gray', holeSize: 32, depth: 0.1,
		vectors: [[12, 5], [-8, 13], [10, -10], [-12, -6]]
	},
	{
		id: 'soft', name: 'Soft currents', mode: 'playground', seed: 4207,
		description: 'Slow brown-noise currents, broad windows and gentle depth.',
		distribution: 'brown', color: 'gray', holeSize: 64, depth: 0.08,
		vectors: [[3, 1], [-2, 4], [1, -3], [-4, -1]]
	},
	{
		id: 'spectrum', name: 'Spectrum flow', mode: 'playground', seed: 8021,
		description: 'Smooth RGB fields moving in opposing directions.',
		distribution: 'brown', color: 'rgb', holeSize: 32, depth: 0.12,
		vectors: [[8, 3], [-7, 4], [5, -8], [-4, -6]]
	},
	{
		id: 'spark', name: 'Hail', mode: 'playground', seed: 9337,
		description: 'Bright RGB grain through tiny windows, falling at different speeds with 35% depth.',
		distribution: 'white', color: 'rgb', holeSize: 8, depth: 0.35,
		vectors: [[0, 18], [2, 26], [-2, 12], [1, 34]]
	},
	{
		id: 'rain', name: 'Pixel rain', mode: 'playground', seed: 5150,
		description: 'Per-pixel transparent holes in fast falling RGB grain, with 35% depth.',
		distribution: 'white', color: 'rgb', holeSize: 1, depth: 0.35,
		vectors: [[0, 18], [2, 26], [-2, 12], [1, 34]]
	},
	{
		id: 'deep', name: 'Deep windows', mode: 'playground', seed: 6129,
		description: 'Large 128px cutouts reveal strongly dimmed layers below.',
		distribution: 'white', color: 'gray', holeSize: 128, depth: 0.3,
		vectors: [[6, 0], [0, 8], [-10, 0], [0, -12]]
	},
	{
		id: 'crosswind', name: 'Crosswind', mode: 'playground', seed: 82103,
		description: 'Slow falling grain against three fast crosswinds, with 22% depth.',
		distribution: 'white', color: 'gray', holeSize: 32, depth: 0.22,
		vectors: [[-1, 8], [-50, -4], [-37, -8], [-46, -20]],
		offsets: [
			[-1.225599999999953, 160.01979999999605],
			[-84.42299999999769, -11.965100000001271],
			[-11.085499999999348, -92.23279999999633],
			[-249.57619999999832, -70.44099999999787]
		]
	},
	{
		id: 'tide', name: 'Tide glow', mode: 'playground', seed: 417203, palette: 'Tide', heading: 35,
		description: 'Teal undertow, sand bloom and violet dust screened over a deep sea ground.',
		depth: 0, stack: 'glow'
	},
	{
		id: 'kiln', name: 'Kiln haze', mode: 'playground', seed: 52061, palette: 'Kiln', heading: 200,
		description: 'Warm brown-noise embers under a slow rust veil, cooled by drifting slate dust.',
		depth: 0, stack: 'glow', overrides: { 3: { slope: 3, amount: 0.3 }, 1: { mode: 'rgb', tint: '#fff0af', contrast: 1.6, amount: 0.5 } }
	},
	{
		id: 'iris', name: 'Iris fog', mode: 'playground', seed: 90817, palette: 'Iris', heading: 300,
		description: 'Lavender fog with folded cyan contours and rose grain, all light and no shadow.',
		depth: 0.04, stack: 'glow', overrides: { 1: { dist: 'ridged', slope: 2.8, smooth: 0.5, amount: 0.5, edge: 6 } }
	},
	{
		id: 'lichen', name: 'Lichen drift', mode: 'playground', seed: 33377, palette: 'Lichen', heading: 110,
		description: 'Moss and ochre crusts spreading across each other, dusted with sage grain.',
		depth: 0, stack: 'glow', overrides: { 0: { amount: 0.62 }, 3: { smooth: 0.5, edge: 16 } }
	},
	{
		id: 'openwindow', name: 'Open window', mode: 'playground', seed: 73219,
		description: 'Wide windows in layered fields reveal a warm light and a glow on the deepest layer.',
		distribution: 'white', color: 'gray', holeSize: 8, depth: 0.15, lighting: { dim: true, background: true, deep: true },
		vectors: [[12, 5], [-8, 13], [10, -10], [-12, -6]],
		overrides: {
			0: { holes: 'squares', amount: 0.75, hsize: 1 },
			1: { holes: 'squares', amount: 0.72, hsize: 5 / 6 },
			2: { holes: 'squares', amount: 0.68, hsize: 4 / 6 },
			3: { holes: 'squares', amount: 0.6, hsize: 3 / 6 }
		}
	},
	{
		id: 'classic-lit', name: 'Classic · spotlight', mode: 'playground', seed: 1701,
		description: 'Classic crossing fields under a warm surface spotlight.',
		distribution: 'white', color: 'gray', holeSize: 32, depth: 0.1,
		vectors: [[12, 5], [-8, 13], [10, -10], [-12, -6]],
		lighting: { mode: 'surface', ambient: 0.12, depthScale: 0.1, softness: 0.022 },
		lights: [{ x: 0.4, y: 0.4, z: 0, i: 0.6, color: [1, 0.72, 0.43], radius: 0.3 }]
	},
	{
		id: 'soft-lit', name: 'Soft · moonlight', mode: 'playground', seed: 4207,
		description: 'Soft currents illuminated by cool moonlight.',
		distribution: 'brown', color: 'gray', holeSize: 64, depth: 0.08,
		vectors: [[3, 1], [-2, 4], [1, -3], [-4, -1]],
		lighting: { mode: 'surface', ambient: 0.16, depthScale: 0.1, softness: 0.04 },
		lights: [{ x: 0.63, y: 0.35, z: 0, i: 0.5, color: [0.55, 0.72, 1], radius: 0.4 }]
	},
	{
		id: 'iris-lit', name: 'Iris · aurora', mode: 'playground', seed: 90817, palette: 'Iris', heading: 300,
		description: 'Iris fog in overlapping cyan and rose surface light.',
		depth: 0.04, stack: 'glow', overrides: { 1: { dist: 'ridged', slope: 2.8, smooth: 0.5, amount: 0.5, edge: 6 } },
		lighting: { mode: 'surface', ambient: 0.18, depthScale: 0.1, softness: 0.027 },
		lights: [{ x: 0.3, y: 0.4, z: 0, i: 0.45, color: [0.35, 0.8, 1], radius: 0.35 }, { x: 0.7, y: 0.6, z: 1, i: 0.55, color: [1, 0.35, 0.65], radius: 0.35 }]
	},
	{
		id: 'copper-dusk', name: 'Copper dusk', mode: 'playground', seed: 14031, palette: 'Kiln', heading: 155,
		description: 'Warm drifting embers with a low copper glow and cool fill.',
		depth: 0, stack: 'glow', overrides: { 0: { amount: 0.42 }, 2: { slope: 3, smooth: 0.4 } },
		lighting: { mode: 'surface', ambient: 0.12, depthScale: 0.1, softness: 0.036 },
		lights: [{ x: 0.35, y: 0.65, z: 0, i: 0.7, color: [1, 0.52, 0.22], radius: 0.38 }, { x: 0.75, y: 0.3, z: 0, i: 0.25, color: [0.4, 0.6, 1], radius: 0.4 }]
	},
	{
		id: 'polar-crossing', name: 'Polar crossing', mode: 'playground', seed: 27845,
		description: 'Wide drifting windows crossed by cool and warm lights at different depths.',
		distribution: 'brown', color: 'gray', holeSize: 64, depth: 0.1,
		vectors: [[8, 3], [-6, 4], [5, -7], [-3, -5]],
		lighting: { mode: 'surface', ambient: 0.1, depthScale: 0.1, softness: 0.031 },
		lights: [{ x: 0.3, y: 0.35, z: 0, i: 0.55, color: [0.35, 0.7, 1], radius: 0.35 }, { x: 0.72, y: 0.6, z: 2, i: 0.8, color: [1, 0.6, 0.3], radius: 0.3 }]
	},
	{
		id: 'moss-lantern', name: 'Moss lantern', mode: 'playground', seed: 88512, palette: 'Lichen', heading: 75,
		description: 'A lantern among slowly moving moss and ochre fields.',
		depth: 0, stack: 'glow', overrides: { 0: { amount: 0.55 }, 3: { smooth: 0.5, edge: 12 } },
		lighting: { mode: 'surface', ambient: 0.14, depthScale: 0.1, softness: 0.027 },
		lights: [{ x: 0.52, y: 0.45, z: 0, i: 0.65, color: [1, 0.85, 0.48], radius: 0.4 }]
	},
	{
		id: 'rim-amber-glass', name: 'Rim · amber glass', mode: 'playground', seed: 48151, stack: 'rim', pal: 1, bg: '#020306', depth: 0,
		description: 'Warm background light through three torn-colour sheets; no ambient or cursor light.',
		lighting: { mode: 'surface', ambient: 0, background: true, depthScale: 0.22, softness: 0.022, quality: 'medium' },
		cursor: { on: false },
		layers: [
			{ gen: { holes: 'veins', amount: 0.3, hsize: 0.74, hslope: 0.9, edge: 7, a: '#8a3c50', b: '#25101b' }, angle: 0.3, speed: 3, scale: 0.9, opacity: 0.95, material: { transmission: 0.72, rim: 1 } },
			{ gen: { holes: 'blobs', amount: 0.36, hsize: 0.84, hslope: 0.8, edge: 9, a: '#d08146', b: '#3a1c14', slope: 2.1, dist: 'ridged' }, angle: 1.8, speed: 5, scale: 1.2, opacity: 0.88, material: { transmission: 0.56, rim: 0.92 } },
			{ gen: { holes: 'bands', amount: 0.32, hsize: 0.9, hslope: 0.7, edge: 10, a: '#418b91', b: '#0a2930', slope: 1.8 }, angle: -0.7, speed: 7, scale: 1.55, opacity: 0.82, material: { transmission: 0.48, rim: 0.82 } }
		]
	},
	{
		id: 'rim-cursor-veil', name: 'Rim · cursor veil', mode: 'playground', seed: 74117, stack: 'rim', pal: 4, bg: '#020306', depth: 0,
		description: 'Move the pointer through dark veils lit only by the cursor light beneath them.',
		lighting: { mode: 'surface', ambient: 0, depthScale: 0.22, softness: 0.016, quality: 'medium' },
		cursor: { on: true, z: 3, i: 1.1, radius: 0.22, color: [0.55, 0.82, 1] },
		layers: [
			{ gen: { holes: 'veins', amount: 0.34, hsize: 0.78, hslope: 1, edge: 8, a: '#74558e', b: '#161126' }, angle: 0.2, speed: 2, scale: 0.95, opacity: 0.96, material: { transmission: 0.78, rim: 1 } },
			{ gen: { holes: 'bands', amount: 0.3, hsize: 0.88, hslope: 0.75, edge: 9, a: '#b66c42', b: '#291810' }, angle: 1.9, speed: 4, scale: 1.3, opacity: 0.9, material: { transmission: 0.6, rim: 0.9 } },
			{ gen: { holes: 'blobs', amount: 0.38, hsize: 0.86, hslope: 0.9, edge: 10, a: '#367d88', b: '#071f27', slope: 1.8 }, angle: -0.8, speed: 6, scale: 1.7, opacity: 0.84, material: { transmission: 0.52, rim: 0.8 } }
		]
	},
	{
		id: 'solid-rounded-ceramic', name: 'Solid · rounded ceramic', mode: 'playground', seed: 61907, stack: 'solid', pal: 3, bg: '#080c10', depth: 0,
		description: 'Three rounded-bevel ceramic plates with glossy organic holes under warm and cool surface lights.',
		lighting: { mode: 'surface', ambient: 0.1, depthScale: 0.14, softness: 0.022, quality: 'medium', indirect: 0.2 },
		lights: [
			{ x: 0.32, y: 0.34, z: 0, i: 0.85, color: [1, 0.82, 0.62], radius: 0.32 },
			{ x: 0.74, y: 0.66, z: 1.3, i: 0.75, color: [0.42, 0.82, 1], radius: 0.32 }
		],
		cursor: { on: false },
		layers: [
			{ gen: { holes: 'cells', amount: 0.56, hsize: 0.72, slope: 2.1, a: '#efe5d4', b: '#c9b89f' }, angle: 0.35, speed: 5, scale: 1, opacity: 1, material: { roughness: 0.24, metallic: 0.08, thickness: 0.2, edge: 'rounded', edgeWidth: 12 } },
			{ gen: { holes: 'blobs', amount: 0.48, hsize: 0.78, hslope: 1.1, slope: 1.9, a: '#d27c54', b: '#7b3c27' }, angle: 2.05, speed: 4, scale: 1.25, opacity: 1, material: { roughness: 0.3, metallic: 0.12, thickness: 0.2, edge: 'rounded', edgeWidth: 11 } },
			{ gen: { holes: 'dots', amount: 0.4, hsize: 0.72, slope: 2.2, a: '#4a8f96', b: '#183b44' }, angle: -0.95, speed: 3, scale: 1.5, opacity: 1, material: { roughness: 0.36, metallic: 0.14, thickness: 0.2, edge: 'rounded', edgeWidth: 10 } }
		]
	},
	{
		id: 'solid-chamfer-slate', name: 'Solid · chamfered slate', mode: 'playground', seed: 53129, stack: 'solid', pal: 7, bg: '#06070a', depth: 0,
		description: 'Crisp chamfered (<) cutouts in metallic slate, brass and deep indigo casting depth-aware shadows.',
		lighting: { mode: 'surface', ambient: 0.08, depthScale: 0.12, softness: 0.018, quality: 'medium' },
		lights: [
			{ x: 0.28, y: 0.38, z: 0, i: 0.9, color: [1, 0.72, 0.42], radius: 0.3 },
			{ x: 0.72, y: 0.58, z: 1.2, i: 0.7, color: [0.52, 0.76, 1], radius: 0.32 }
		],
		cursor: { on: false },
		layers: [
			{ gen: { holes: 'squares', amount: 0.55, hsize: 4 / 6, slope: 1.8, a: '#b5bec9', b: '#5c6673' }, angle: 0.18, speed: 6, scale: 0.95, opacity: 1, material: { roughness: 0.32, metallic: 0.35, thickness: 0.2, edge: 'chamfer', edgeWidth: 10 } },
			{ gen: { holes: 'cells', amount: 0.5, hsize: 0.7, slope: 2, dist: 'ridged', a: '#d8b475', b: '#73572a' }, angle: 1.72, speed: 4, scale: 1.2, opacity: 1, material: { roughness: 0.28, metallic: 0.55, thickness: 0.2, edge: 'chamfer', edgeWidth: 9 } },
			{ gen: { holes: 'squares', amount: 0.42, hsize: 5 / 6, slope: 1.6, a: '#5d6b8a', b: '#232a3d' }, angle: -1.1, speed: 3, scale: 1.45, opacity: 1, material: { roughness: 0.38, metallic: 0.25, thickness: 0.2, edge: 'chamfer', edgeWidth: 8 } }
		]
	},
	{
		id: 'solid-cursor-relief', name: 'Solid · gilded cursor', mode: 'playground', seed: 84211, stack: 'solid', pal: 10, bg: '#050608', depth: 0,
		description: 'Move the pointer over metallic rounded and chamfered reliefs; scroll wheel sinks the light between slabs.',
		lighting: { mode: 'surface', ambient: 0.08, depthScale: 0.14, softness: 0.016, quality: 'medium' },
		cursor: { on: true, z: 0.15, i: 1.15, radius: 0.26, color: [1, 0.88, 0.66] },
		layers: [
			{ gen: { holes: 'veins', amount: 0.5, hsize: 0.76, hslope: 1, slope: 2, a: '#ebd196', b: '#8a6830' }, angle: 0.25, speed: 3, scale: 1, opacity: 1, material: { roughness: 0.22, metallic: 0.78, thickness: 0.2, edge: 'rounded', edgeWidth: 11 } },
			{ gen: { holes: 'blobs', amount: 0.46, hsize: 0.8, hslope: 0.9, slope: 1.8, a: '#cf8056', b: '#5c2c1a' }, angle: 1.85, speed: 4, scale: 1.28, opacity: 1, material: { roughness: 0.28, metallic: 0.65, thickness: 0.2, edge: 'chamfer', edgeWidth: 9 } },
			{ gen: { holes: 'bands', amount: 0.4, hsize: 0.82, hslope: 0.8, slope: 2.1, a: '#5aa69a', b: '#183d39' }, angle: -0.75, speed: 3, scale: 1.55, opacity: 1, material: { roughness: 0.34, metallic: 0.55, thickness: 0.2, edge: 'rounded', edgeWidth: 10 } }
		]
	},
	{
		id: 'solid-flat-slabs', name: 'Solid · flat slabs', mode: 'playground', seed: 39443, stack: 'solid', pal: 6, bg: '#090706', depth: 0,
		description: 'Sharp-edged slabs (shadow-only vertical walls top-down) blocking front and mid-stack lights.',
		lighting: { mode: 'surface', ambient: 0.09, depthScale: 0.18, softness: 0.018, quality: 'medium' },
		lights: [
			{ x: 0.34, y: 0.32, z: 0, i: 0.72, color: [1, 0.84, 0.66], radius: 0.32 },
			{ x: 0.68, y: 0.62, z: 1.35, i: 0.95, color: [1, 0.54, 0.28], radius: 0.28 }
		],
		cursor: { on: false },
		layers: [
			{ gen: { holes: 'squares', amount: 0.56, hsize: 5 / 6, slope: 1.9, a: '#e2cba5', b: '#8f724d' }, angle: 0.12, speed: 5, scale: 1, opacity: 1, material: { roughness: 0.55, metallic: 0.05, thickness: 0.2, edge: 'flat', edgeWidth: 8 } },
			{ gen: { holes: 'blobs', amount: 0.48, hsize: 0.78, hslope: 1, slope: 1.7, a: '#ad7a52', b: '#543522' }, angle: 2.2, speed: 4, scale: 1.25, opacity: 1, material: { roughness: 0.6, metallic: 0.05, thickness: 0.2, edge: 'flat', edgeWidth: 8 } },
			{ gen: { holes: 'dots', amount: 0.36, hsize: 0.7, slope: 2, a: '#6b5344', b: '#2b1e16' }, angle: -0.9, speed: 3, scale: 1.5, opacity: 1, material: { roughness: 0.68, metallic: 0, thickness: 0.2, edge: 'flat', edgeWidth: 8 } }
		]
	},
	{
		id: '3d-ceramic-lattice', name: '3D · ceramic lattice', mode: 'scene3d', seed: 61907, stack: 'solid', pal: 3, bg: '#080c10', depth: 0,
		description: 'Glossy rounded ceramic plates in perspective with a warm front key and cool mid-stack light.',
		camera: { yaw: 0.42, pitch: 0.48, distance: 1.85, target: [0, 0, 0.21], fov: 45, meshQuality: 'medium', fog: 0.35 },
		lighting: { mode: 'surface', ambient: 0.1, depthScale: 0.14, softness: 0.022, quality: 'medium', indirect: 0.2 },
		lights: [
			{ x: 0.32, y: 0.34, z: 0, i: 0.85, color: [1, 0.82, 0.62], radius: 0.32 },
			{ x: 0.74, y: 0.66, z: 1.3, i: 0.75, color: [0.42, 0.82, 1], radius: 0.32 }
		],
		cursor: { on: false },
		layers: [
			{ gen: { holes: 'cells', amount: 0.56, hsize: 0.72, slope: 2.1, a: '#efe5d4', b: '#c9b89f' }, angle: 0.35, speed: 5, scale: 1, opacity: 1, material: { roughness: 0.24, metallic: 0.08, thickness: 0.2, edge: 'rounded', edgeWidth: 12 } },
			{ gen: { holes: 'blobs', amount: 0.48, hsize: 0.78, hslope: 1.1, slope: 1.9, a: '#d27c54', b: '#7b3c27' }, angle: 2.05, speed: 4, scale: 1.25, opacity: 1, material: { roughness: 0.3, metallic: 0.12, thickness: 0.2, edge: 'rounded', edgeWidth: 11 } },
			{ gen: { holes: 'dots', amount: 0.4, hsize: 0.72, slope: 2.2, a: '#4a8f96', b: '#183b44' }, angle: -0.95, speed: 3, scale: 1.5, opacity: 1, material: { roughness: 0.36, metallic: 0.14, thickness: 0.2, edge: 'rounded', edgeWidth: 10 } }
		]
	},
	{
		id: '3d-chamfer-vault', name: '3D · chamfer vault', mode: 'scene3d', seed: 53129, stack: 'solid', pal: 7, bg: '#06070a', depth: 0,
		description: 'Sharp chamfered slate and brass windows viewed diagonally into deep light shafts.',
		camera: { yaw: 0.42, pitch: 0.48, distance: 1.85, target: [0, 0, 0.18], fov: 45, meshQuality: 'medium', fog: 0.35 },
		lighting: { mode: 'surface', ambient: 0.08, depthScale: 0.12, softness: 0.018, quality: 'medium' },
		lights: [
			{ x: 0.28, y: 0.38, z: 0, i: 0.9, color: [1, 0.72, 0.42], radius: 0.3 },
			{ x: 0.72, y: 0.58, z: 1.2, i: 0.7, color: [0.52, 0.76, 1], radius: 0.32 }
		],
		cursor: { on: false },
		layers: [
			{ gen: { holes: 'squares', amount: 0.55, hsize: 4 / 6, slope: 1.8, a: '#b5bec9', b: '#5c6673' }, angle: 0.18, speed: 6, scale: 0.95, opacity: 1, material: { roughness: 0.32, metallic: 0.35, thickness: 0.2, edge: 'chamfer', edgeWidth: 10 } },
			{ gen: { holes: 'cells', amount: 0.5, hsize: 0.7, slope: 2, dist: 'ridged', a: '#d8b475', b: '#73572a' }, angle: 1.72, speed: 4, scale: 1.2, opacity: 1, material: { roughness: 0.28, metallic: 0.55, thickness: 0.2, edge: 'chamfer', edgeWidth: 9 } },
			{ gen: { holes: 'squares', amount: 0.42, hsize: 5 / 6, slope: 1.6, a: '#5d6b8a', b: '#232a3d' }, angle: -1.1, speed: 3, scale: 1.45, opacity: 1, material: { roughness: 0.38, metallic: 0.25, thickness: 0.2, edge: 'chamfer', edgeWidth: 8 } }
		]
	},
	{
		id: '3d-flat-canyon', name: '3D · flat canyon', mode: 'scene3d', seed: 39443, stack: 'solid', pal: 6, bg: '#090706', depth: 0,
		description: 'Flat slabs with true vertical extruded walls, seen from a low oblique angle.',
		camera: { yaw: 1.05, pitch: 0.92, distance: 1.65, target: [0, 0, 0.27], fov: 45, meshQuality: 'medium', fog: 0.35 },
		lighting: { mode: 'surface', ambient: 0.09, depthScale: 0.18, softness: 0.018, quality: 'medium' },
		lights: [
			{ x: 0.34, y: 0.32, z: 0, i: 0.72, color: [1, 0.84, 0.66], radius: 0.32 },
			{ x: 0.68, y: 0.62, z: 1.35, i: 0.95, color: [1, 0.54, 0.28], radius: 0.28 }
		],
		cursor: { on: false },
		layers: [
			{ gen: { holes: 'squares', amount: 0.56, hsize: 5 / 6, slope: 1.9, a: '#e2cba5', b: '#8f724d' }, angle: 0.12, speed: 5, scale: 1, opacity: 1, material: { roughness: 0.55, metallic: 0.05, thickness: 0.2, edge: 'flat', edgeWidth: 8 } },
			{ gen: { holes: 'blobs', amount: 0.48, hsize: 0.78, hslope: 1, slope: 1.7, a: '#ad7a52', b: '#543522' }, angle: 2.2, speed: 4, scale: 1.25, opacity: 1, material: { roughness: 0.6, metallic: 0.05, thickness: 0.2, edge: 'flat', edgeWidth: 8 } },
			{ gen: { holes: 'dots', amount: 0.36, hsize: 0.7, slope: 2, a: '#6b5344', b: '#2b1e16' }, angle: -0.9, speed: 3, scale: 1.5, opacity: 1, material: { roughness: 0.68, metallic: 0, thickness: 0.2, edge: 'flat', edgeWidth: 8 } }
		]
	},
	{
		id: '3d-gilded-orbit', name: '3D · gilded orbit', mode: 'scene3d', seed: 84211, stack: 'solid', pal: 10, bg: '#050608', depth: 0,
		description: 'Metallic gold and copper cutouts with a cursor light gliding between the layers.',
		camera: { yaw: 0.42, pitch: 0.48, distance: 1.85, target: [0, 0, 0.21], fov: 45, meshQuality: 'medium', fog: 0.35 },
		lighting: { mode: 'surface', ambient: 0.08, depthScale: 0.14, softness: 0.016, quality: 'medium' },
		cursor: { on: true, z: 0.15, i: 1.15, radius: 0.26, color: [1, 0.88, 0.66] },
		layers: [
			{ gen: { holes: 'veins', amount: 0.5, hsize: 0.76, hslope: 1, slope: 2, a: '#ebd196', b: '#8a6830' }, angle: 0.25, speed: 3, scale: 1, opacity: 1, material: { roughness: 0.22, metallic: 0.78, thickness: 0.2, edge: 'rounded', edgeWidth: 11 } },
			{ gen: { holes: 'blobs', amount: 0.46, hsize: 0.8, hslope: 0.9, slope: 1.8, a: '#cf8056', b: '#5c2c1a' }, angle: 1.85, speed: 4, scale: 1.28, opacity: 1, material: { roughness: 0.28, metallic: 0.65, thickness: 0.2, edge: 'chamfer', edgeWidth: 9 } },
			{ gen: { holes: 'bands', amount: 0.4, hsize: 0.82, hslope: 0.8, slope: 2.1, a: '#5aa69a', b: '#183d39' }, angle: -0.75, speed: 3, scale: 1.55, opacity: 1, material: { roughness: 0.34, metallic: 0.55, thickness: 0.2, edge: 'rounded', edgeWidth: 10 } }
		]
	},
	{
		id: '3d-gilded-orbit-2', name: '3D · gilded orbit 2', mode: 'scene3d', seed: 84211, stack: 'solid', pal: 10, bg: '#050608', depth: 0, sceneName: '3D · gilded orbit',
		description: 'Low gilded orbit: flat metallic sheets, no scene lights and a cool cursor light sliding through the stack.',
		camera: { yaw: -0.4632, pitch: 0.0512, distance: 1.85, target: [0, 0, 0.21], fov: 45, meshQuality: 'medium', fog: 0.35 },
		lighting: { mode: 'surface', ambient: 0.08, depthScale: 0.14, softness: 0.02, quality: 'medium', rimWidth: 9.5 },
		cursor: { on: true, z: 0, i: 1.15, radius: 0.26, color: [1, 0.88, 0.66] },
		layers: [
			{ gen: { seed: 84211, holes: 'veins', amount: 0.5, hsize: 0.76, hslope: 1, slope: 2, smooth: 0.18, contrast: 1.1, a: '#ebd196', b: '#8a6830' }, angle: 0.25, speed: 3, scale: 1, opacity: 1, material: { roughness: 0.22, metallic: 0.78, thickness: 0.07, edge: 'rounded', edgeWidth: 8 } },
			{ gen: { seed: 92130, holes: 'blobs', amount: 0.46, hsize: 0.8, hslope: 0.9, slope: 1.8, smooth: 0.18, contrast: 1.1, a: '#cf8056', b: '#5c2c1a' }, angle: 1.85, speed: 4, scale: 1.28, opacity: 1, material: { roughness: 0.28, metallic: 0.65, thickness: 0.07, edge: 'rounded', edgeWidth: 8 } },
			{ gen: { seed: 100049, holes: 'bands', amount: 0.4, hsize: 0.82, hslope: 0.8, slope: 2.1, smooth: 0.18, contrast: 1.1, a: '#5aa69a', b: '#183d39' }, angle: -0.75, speed: 3, scale: 1.55, opacity: 1, material: { roughness: 0.34, metallic: 0.55, thickness: 0.07, edge: 'rounded', edgeWidth: 8 } }
		]
	},
	{
		id: 'direction', name: 'Direction / Radar', mode: 'match', seed: 2718,
		description: 'Find the direction at a fixed speed; use radar to recover phase.',
		size: 256, hidden: 'direction', word: 'FLOW', assist: 'radar'
	},
	{
		id: 'velocity', name: 'Velocity / Distance', mode: 'match', seed: 3141,
		description: 'Match direction and speed, then recover phase with distance alone.',
		size: 256, hidden: 'speed', word: 'WAVE', assist: 'distance'
	}
];

// Top to deep, after the ergo prototype's Dust / Bloom / Veil / Undertow stack: fine grain,
// small added clouds, a slow veil and a broad undertow. Ridged + tone holes turns to lace.
const GLOW_STACK = [
	{ turn: -118, speed: 8, scale: 0.55, opacity: 0.34, blend: 'screen', gen: { slope: 0, smooth: 0, dist: 'uniform', contrast: 1, amount: 0.5, edge: 0 } },
	{ turn: 132, speed: 16, scale: 0.7, opacity: 0.5, blend: 'add', gen: { slope: 1.8, smooth: 0.3, dist: 'gauss', contrast: 1.3, amount: 0.45, edge: 3 } },
	{ turn: -54, speed: 3, scale: 0.85, opacity: 0.65, blend: 'screen', gen: { slope: 2.2, smooth: 0.25, dist: 'gauss', contrast: 1.2, amount: 0.38, edge: 4 } },
	{ turn: 8, speed: 12, scale: 1.05, opacity: 0.82, blend: 'screen', gen: { slope: 2.6, smooth: 0.35, dist: 'gauss', contrast: 1.2, amount: 0.25, edge: 8 } }
];

function fallbackWordMask(size, word) {
	const mask = new Uint8Array(size * size);
	const cols = Math.max(1, word.length);
	const padX = Math.floor(size * 0.14);
	const padY = Math.floor(size * 0.32);
	const spanX = size - padX * 2;
	const cellW = spanX / cols;
	for (let y = padY; y < size - padY; y++) {
		for (let x = padX; x < size - padX; x++) {
			const gx = (x - padX) / cellW;
			if (gx - Math.floor(gx) < 0.78) mask[y * size + x] = 1;
		}
	}
	return mask;
}

function createMatchPreset(recipe, maskFn) {
	const state = {
		generated: true, size: recipe.size, hidden: recipe.hidden, word: recipe.word,
		seed: recipe.seed, angle: 0, speed: MATCH_SPEED.fixed,
		target: [0, 0], upperVel: [0, 0], lx: 0, ly: 0, ux: 0, uy: 0,
		lower: null, mask: null, upper: null
	};
	pickPuzzle(state, seededRandom(recipe.seed));
	const make = maskFn || (typeof app !== 'undefined' && app.renderer ? app.renderer.wordMask : fallbackWordMask);
	const mask = make(state.size, state.word);
	buildSceneTiles(state, i => mask[i]);
	return captureMatchScene(state);
}

function presetLayer(id, gen, angle, speed, scale, opacity, blend, ox, oy, secret) {
	return {
		id, gen, angle, speed: Math.min(MAX_SPEED, speed), scale, secret, opacity, blend, visible: true,
		ox: (((ox % SPAN) + SPAN) % SPAN), oy: (((oy % SPAN) + SPAN) % SPAN), paint: null
	};
}

function buildGlowWorld(recipe) {
	const r = rng(recipe.seed);
	const pi = PALETTES.findIndex(p => p.name === recipe.palette);
	const pal = PALETTES[pi];
	const layers = GLOW_STACK.map((role, i) => {
		const col = pal.cols[i];
		const gen = {
			seed: (r() * 1e9) | 0, mode: 'duo', a: col[0], b: col[1],
			holes: 'tone', hslope: 1, hsize: 0.5, rim: 0,
			...role.gen, ...(recipe.overrides && recipe.overrides[i])
		};
		const angle = (recipe.heading + role.turn + r() * 5) * Math.PI / 180;
		return presetLayer(i, gen, angle, role.speed * (0.85 + r() * 0.3), role.scale, role.opacity, role.blend, r() * SPAN, r() * SPAN, angle + 0.9 + r() * 4.4);
	});
	return { pal: pi, name: recipe.name, bg: pal.bg, ink: pal.ink, fade: recipe.depth, shadow: 0.28, tol: 8, rate: 1, layers, lighting: prepareLighting(recipe.lighting), lights: prepareLights(recipe.lights), textures: [] };
}

function buildMaterialWorld(recipe) {
	const pal = recipe.pal ?? 1;
	const defaultEdge = recipe.stack === 'solid' ? 0 : 7;
	const layers = recipe.layers.map((spec, i) => {
		const rand = rng(recipe.seed + i * 7919);
		const gen = {
			seed: recipe.seed + i * 7919, mode: 'duo', slope: 1.6, smooth: 0.18,
			dist: 'gauss', contrast: 1.1, hslope: 0.8, edge: defaultEdge, rim: 0,
			...spec.gen
		};
		const layer = presetLayer(i, gen, spec.angle, spec.speed, spec.scale, spec.opacity, 'normal', rand() * SPAN, rand() * SPAN, spec.angle + 2);
		layer.material = { ...defaultMaterial(), ...spec.material };
		if (layer.material.thickness > MAX_PRESET_THICKNESS) layer.material.thickness = MAX_PRESET_THICKNESS;
		return layer;
	});
	// `sceneName` pins the HUD title to the scene a variant was tuned from, so the
	// variant's saved parameters keep the original scene name.
	return {
		pal, name: recipe.sceneName ?? recipe.name, bg: recipe.bg, ink: PALETTES[pal].ink,
		fade: recipe.depth ?? 0, shadow: 0, tol: 8, rate: 1, layers,
		lighting: prepareLighting(recipe.lighting), lights: prepareLights(recipe.lights), textures: []
	};
}

function buildPresetWorld(recipe) {
	if (recipe.stack === 'rim' || recipe.stack === 'solid') return buildMaterialWorld(recipe);
	if (recipe.stack === 'glow') return buildGlowWorld(recipe);
	const r = rng(recipe.seed);
	const brown = recipe.distribution === 'brown';
	const layers = recipe.vectors.map((vec, i) => {
		const off = recipe.offsets ? recipe.offsets[i] : [0, 0];
		const angle = Math.atan2(vec[1], vec[0]);
		const gen = {
			seed: (r() * 1e9) | 0,
			mode: recipe.color === 'rgb' ? 'rgb' : 'grey',
			slope: brown ? 2 : 0,
			smooth: brown ? 0.15 : 0,
			dist: 'uniform',
			contrast: brown ? 1.15 : 1,
			a: '#ffffff',
			b: '#000000',
			holes: 'squares',
			amount: 0.5,
			hslope: 1,
			hsize: HOLE_SIZE_STEP[recipe.holeSize] ?? 4 / 6,
			edge: 0,
			rim: recipe.holeSize === 1 ? 0 : 0.25,
			...(recipe.overrides && recipe.overrides[i])
		};
		return presetLayer(i, gen, angle, Math.hypot(vec[0], vec[1]), 1, 1, 'normal', off[0], off[1], angle + 0.9 + r() * 4.4);
	});
	return {
		pal: 7, name: recipe.name, bg: '#0b0b0d', ink: '#ff5a36',
		fade: recipe.depth, shadow: 0.28, tol: 8, rate: 1, layers, lighting: prepareLighting(recipe.lighting), lights: prepareLights(recipe.lights), textures: []
	};
}

function buildPresetScene(id, current, maskFn) {
	const recipe = BUILTIN_PRESETS.find(p => p.id === id);
	if (!recipe) throw Error('Unknown built-in preset.');
	const scene = captureScene(current);
	scene.mode = recipe.mode;
	if (recipe.mode === 'match') {
		scene.match = createMatchPreset(recipe, maskFn);
		scene.controls = { dial: 'follow', assist: recipe.assist, fine: false, autoPrecision: false, adaptiveTime: true };
		return scene;
	}
	scene.world = buildPresetWorld(recipe);
	if (recipe.camera) scene.camera = { ...recipe.camera, target: recipe.camera.target.slice() };
	return scene;
}

function applyPresetCursor(recipe) {
	const c = recipe.cursor;
	if (!c) return;
	cursorLight.on = Boolean(c.on);
	if (!c.on) return;
	cursorLight.z = c.z ?? cursorLight.z;
	cursorLight.i = c.i ?? cursorLight.i;
	if (c.radius !== undefined) cursorLight.radius = cursorLight.sourceRadius = c.radius;
	if (c.color) cursorLight.color = c.color.slice();
}

function loadBuiltinPreset(id) {
	const recipe = BUILTIN_PRESETS.find(p => p.id === id);
	if (!recipe) throw Error('Unknown built-in preset.');
	const view = app.renderer ? app.viewKey() : null;
	const scene = buildPresetScene(id);
	if (recipe.mode === 'scene3d' && !(app.renderer && app.renderer.has3D)) {
		scene.mode = 'playground';
		delete scene.camera;
	}
	if (recipe.mode !== 'match') {
		applyPresetCursor(recipe);
		applySceneLightPreset(scene.world, recipe.cursor ? recipe.cursor.on : cursorLight.on);
	}
	restoreScene(scene);
	lightPresetState.world = app.world;
	// A loaded preset is shown as designed (Flat recipes as emission glass, Solid recipes
	// extruded, 3D recipes orbiting); the next radios click then re-fits it to that view.
	if (view && recipe.mode !== 'match') app.applyViewCamera(view);
	app.renderNow();
	return recipe;
}

function initPresets(select, onStatus) {
	const groups = [
		{ label: 'Playground', match: (r) => r.mode === 'playground' && r.stack !== 'solid' },
		{ label: 'Solid', match: (r) => r.mode === 'playground' && r.stack === 'solid' },
		{ label: '3D', match: (r) => r.mode === 'scene3d' },
		{ label: 'Match', match: (r) => r.mode === 'match' }
	];
	for (const spec of groups) {
		const group = document.createElement('optgroup');
		group.label = spec.label;
		for (const recipe of BUILTIN_PRESETS) {
			if (!spec.match(recipe)) continue;
			const opt = document.createElement('option');
			opt.value = recipe.id;
			opt.textContent = recipe.name;
			group.append(opt);
		}
		select.append(group);
	}
	select.value = '';
	select.addEventListener('change', () => {
		const id = select.value;
		if (!id) return;
		const recipe = BUILTIN_PRESETS.find(p => p.id === id);
		if (recipe && recipe.mode !== 'match') {
			app.runBusy('Loading ' + recipe.name + '…', () => {
				try {
					loadBuiltinPreset(id);
					if (onStatus) onStatus(recipe.description, false);
				} catch (err) {
					if (onStatus) onStatus('Preset failed: ' + err.message, true);
				}
			});
			return;
		}
		try {
			const loaded = loadBuiltinPreset(id);
			if (onStatus) onStatus(loaded.description, false);
		} catch (err) {
			if (onStatus) onStatus('Preset failed: ' + err.message, true);
		}
	});
}

if (typeof module !== 'undefined') module.exports = { BUILTIN_PRESETS, createMatchPreset, buildPresetWorld, buildPresetScene, applyPresetCursor, loadBuiltinPreset, initPresets };
