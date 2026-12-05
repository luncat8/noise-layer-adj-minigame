// owns: scene creation, palettes, per-layer texture recipes, status labels
// edit for: scene setup, layer naming, tuning ranges

const MAX_SPEED = 0.8;

const PALETTES = [
	{
		background: ["#04080b", "#0b2529", "#101523"],
		colors: ["#79d0bd", "#477f8c", "#d5b58a", "#947fb5"],
		ink: "#d2fff3",
	},
	{
		background: ["#0c0808", "#2b1716", "#111a24"],
		colors: ["#e2a273", "#a46358", "#e2c892", "#668d91"],
		ink: "#ffe6c7",
	},
	{
		background: ["#07070d", "#19152e", "#101e2c"],
		colors: ["#aa9bec", "#6862a5", "#80c7cf", "#d29ac2"],
		ink: "#e5ddff",
	},
	{
		background: ["#070a07", "#182419", "#1c2116"],
		colors: ["#a8ba7b", "#628668", "#d0b97c", "#809e99"],
		ink: "#eff5cf",
	},
];

const PHRASES = [
	"THE QUIET\nBETWEEN SIGNALS",
	"YOU ARE\nTHE STILL POINT",
	"LISTEN\nWITHOUT LISTENING",
	"FORM IS\nA SLOW ECHO",
	"NOTHING\nTO HOLD",
	"THE SPACE\nREMEMBERS",
	"BREATHE\nAND DISAPPEAR",
	"EVERYTHING\nRETURNS",
];

const NAMES = ["Undertow", "Veil", "Bloom", "Dust"];
const KINDS = [
	["brown", "value"],
	["pink", "value"],
	["ridged", "pink"],
	["blue", "white", "violet"],
];

function noiseFor(layer, random) {
	const choices = KINDS[layer];
	const kind = choices[Math.floor(random() * choices.length)];
	return {
		kind,
		colorMode: layer === 2 && random() > 0.5 ? "rgb" : "mono",
		scale: [3 + random() * 3, 6 + random() * 7, 4 + random() * 6, 16 + random() * 18][layer],
		detail: [4, 5, 4, 3][layer],
		contrast: 1.05 + random() * 0.45,
		holes: [0.36, 0.43, 0.45, 0.49][layer] + random() * 0.05,
		softness: [0.1, 0.065, 0.075, 0.035][layer],
	};
}

function createScene(seed = Math.floor(Math.random() * 1e9)) {
	const random = mulberry32(seed);
	const palette = PALETTES[Math.floor(random() * PALETTES.length)];
	const targetAngle = Math.floor(random() * 360);
	const targetSpeed = 0.22 + random() * 0.25;
	const targetPhase = random() * Math.PI * 2;
	const layers = [];
	for (let index = 0; index < NAMES.length; index++) {
		const noise = noiseFor(index, random);
		const nextNoise = Object.assign({}, noise, {
			kind: KINDS[index][Math.floor(random() * KINDS[index].length)],
			scale: noise.scale * (0.75 + random() * 0.65),
			holes: Math.min(0.65, noise.holes + (random() - 0.4) * 0.1),
		});
		const angle = (targetAngle + [8, -54, 132, -118][index] + random() * 5 + 360) % 360;
		layers.push({
			id: `layer-${index}-${seed}`,
			name: NAMES[index],
			color: palette.colors[index],
			a: generateTexture(noise, palette.colors[index], Math.floor(random() * 1e9)),
			b: generateTexture(nextNoise, palette.colors[index], Math.floor(random() * 1e9)),
			fade: 0,
			opacity: [0.82, 0.65, 0.5, 0.38][index],
			scale: [1.35, 1.08, 0.88, 0.7][index],
			angle,
			speed: Math.min(MAX_SPEED, [targetSpeed * 1.18, 0.07 + random() * 0.09, 0.53 + random() * 0.16, 0.22 + random() * 0.16][index]),
			phase: random() * Math.PI * 2,
			offsetX: random() * 500,
			offsetY: random() * 500,
			blend: index === 2 ? "lighter" : "screen",
			noise,
			version: 0,
		});
	}

	return {
		layers,
		targetAngle,
		targetSpeed,
		targetPhase,
		phrase: PHRASES[Math.floor(random() * PHRASES.length)],
		background: palette.background,
		ink: palette.ink,
		seed,
	};
}

function nextTexture(layer, seed) {
	const random = mulberry32(seed);
	const index = NAMES.indexOf(layer.name);
	const choices = KINDS[index < 0 ? 3 : index];
	const noise = Object.assign({}, layer.noise, {
		kind: choices[Math.floor(random() * choices.length)],
		scale: Math.max(2, layer.noise.scale * (0.75 + random() * 0.65)),
		holes: Math.max(0.2, Math.min(0.68, layer.noise.holes + (random() - 0.5) * 0.12)),
		colorMode: random() > 0.72 ? "rgb" : layer.noise.colorMode,
	});
	return {
		canvas: generateTexture(noise, layer.color, seed, layer.b),
		noise,
	};
}

function statusFor(value) {
	if (value > 0.88) return "PHASE LOCK";
	if (value > 0.58) return "COHERENT";
	if (value > 0.2) return "FRAGMENTS";
	if (value > 0.055) return "TRACE SIGNAL";
	return "NO CARRIER";
}

if (typeof module !== "undefined")
	module.exports = { MAX_SPEED, createScene, nextTexture, statusFor };
