// owns: webgl draw of the world — layer tiles + hidden-text effect
// edit for: shaders, uniforms, texture uploads

const TEXT_W = 2048;
const TEXT_H = 640;

function createRenderer(canvas) {
	const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false });
	if (!gl) return null;

	const VS = `attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

	const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uPix, uRes, uMask;
uniform float uDpr, uFade, uShadow, uCount;
uniform vec3 uBg, uInk;
uniform sampler2D uNoise, uText, uT0, uT1, uT2, uT3, uT4, uT5;
uniform vec4 uA[${MAX_LAYERS}]; // offset.xy, 1 / tile size on screen, opacity
uniform vec4 uL[${MAX_LAYERS}]; // phase error.xy, coherence, seed
uniform vec2 uB[${MAX_LAYERS}]; // beat phase, beat depth

// The word sits a little above centre.
float glyph(vec2 p) { return texture2D(uText, (p + vec2(0.0, uRes.y * 0.06)) / uMask + 0.5).a; }

// How much of the hidden word this layer carries at pixel p.
// The word is looked up through the layer's phase error: scrambled by noise
// that rides along with the layer, smeared along the error vector, and crossed
// by interference fringes that widen and slow as the error shrinks. With zero
// error every lookup lands on the same spot and the glyphs are crisp.
float carried(vec2 p, vec2 uv, vec4 L, vec2 B) {
  if (L.z < 0.004) return 0.0;
  float reach = uMask.x * 0.16; // lookups spread in proportion to the word's size
  vec2 n = (texture2D(uNoise, uv * 0.83 + L.w).rg - 0.5) * 2.0
         + (texture2D(uNoise, uv * 2.9 - L.w).ba - 0.5) * 0.8;
  vec2 q = p + n * length(L.xy) * reach;
  float m = 0.0;
  for (int k = 0; k < 5; k++) m += glyph(q + L.xy * (float(k) * 0.25 - 0.5) * reach);
  float fringe = 0.5 + 0.5 * cos(dot(p, L.xy) * 0.25 + B.x);
  return m * 0.2 * L.z * mix(1.0, fringe, B.y);
}

void layer(sampler2D T, vec4 A, vec4 L, vec2 B, vec2 p, inout vec3 col) {
  vec2 uv = (p - A.xy) * A.z;
  // Everything already drawn is one step deeper now: fade it.
  col = mix(col, uBg, uFade);
  // Soft shadow of this layer on what lies below (blur via mip bias).
  col *= 1.0 - uShadow * A.w * texture2D(T, uv - vec2(7.0, 11.0) * A.z, 2.5).a;
  vec4 s = texture2D(T, uv) * A.w; // premultiplied
  // The word recolours this layer's material and partly fills its holes, so
  // the letters are literally built from the textures at every depth. The
  // material keeps its own light and dark, so it still reads as that layer.
  float t = carried(p, uv, L, B);
  float lum = dot(s.rgb, vec3(0.3, 0.59, 0.11)) / max(s.a, 0.001);
  vec3 ink = min(uInk * mix(0.72, 1.18, lum), 1.0);
  float fill = (1.0 - s.a) * t * 0.32;
  col = mix(s.rgb, ink * s.a, t * 0.92) + uInk * fill + col * (1.0 - s.a - fill);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uPix.y - gl_FragCoord.y) / uDpr - 0.5 * uRes;
  vec3 col = uBg;
  if (uCount > 5.5) layer(uT5, uA[5], uL[5], uB[5], p, col);
  if (uCount > 4.5) layer(uT4, uA[4], uL[4], uB[4], p, col);
  if (uCount > 3.5) layer(uT3, uA[3], uL[3], uB[3], p, col);
  if (uCount > 2.5) layer(uT2, uA[2], uL[2], uB[2], p, col);
  if (uCount > 1.5) layer(uT1, uA[1], uL[1], uB[1], p, col);
  if (uCount > 0.5) layer(uT0, uA[0], uL[0], uB[0], p, col);
  col *= 1.0 - 0.3 * smoothstep(0.3, 0.9, length(p / uRes));
  col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

	const compile = (type, src) => {
		const s = gl.createShader(type);
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
		return s;
	};
	const prog = gl.createProgram();
	gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
	gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
	gl.linkProgram(prog);
	if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
		console.error(gl.getProgramInfoLog(prog));
		return null;
	}
	gl.useProgram(prog);

	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	const a = gl.getAttribLocation(prog, "a");
	gl.enableVertexAttribArray(a);
	gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);

	const locs = new Map();
	const U = (name) => {
		if (!locs.has(name)) locs.set(name, gl.getUniformLocation(prog, name));
		return locs.get(name);
	};

	const texture = (unit, repeat, mip) => {
		const t = gl.createTexture();
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, t);
		const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		return t;
	};

	for (let i = 0; i < MAX_LAYERS; i++) gl.uniform1i(U("uT" + i), i);
	gl.uniform1i(U("uNoise"), MAX_LAYERS);
	gl.uniform1i(U("uText"), MAX_LAYERS + 1);

	// Stand-in for unused layer slots.
	const blank = texture(0, true, false);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

	// Scramble noise: all four channels are data, so no premultiply here.
	texture(MAX_LAYERS, true, false);
	gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, carrier(256));

	// The hidden word, rasterised once per change.
	const textTex = texture(MAX_LAYERS + 1, false, false);
	const tc = document.createElement("canvas");
	tc.width = TEXT_W;
	tc.height = TEXT_H;
	let shown = null;
	let shownRaw = null;
	const drawText = (s) => {
		shown = s;
		const c = tc.getContext("2d");
		const font = (px) => `900 ${px}px "Arial Black", "Helvetica Neue", Arial, system-ui, sans-serif`;
		c.clearRect(0, 0, TEXT_W, TEXT_H);
		c.font = font(430);
		const w = c.measureText(s).width;
		c.font = font(430 * Math.min(1, (TEXT_W - 170) / (w || 1)));
		c.textAlign = "center";
		c.textBaseline = "middle";
		c.fillStyle = "#fff";
		c.fillText(s, TEXT_W / 2, TEXT_H / 2 + 12);
		gl.activeTexture(gl.TEXTURE0 + MAX_LAYERS + 1);
		gl.bindTexture(gl.TEXTURE_2D, textTex);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tc);
	};

	const tiles = new Map();
	const A = new Float32Array(MAX_LAYERS * 4);
	const L = new Float32Array(MAX_LAYERS * 4);
	const B = new Float32Array(MAX_LAYERS * 2);
	const tint = new Float32Array(3);
	const rgb = (h) => {
		const n = parseInt(h.slice(1), 16) || 0;
		tint[0] = ((n >> 16) & 255) / 255;
		tint[1] = ((n >> 8) & 255) / 255;
		tint[2] = (n & 255) / 255;
		return tint;
	};

	// Drop textures of layers that no longer exist; one callback, no per-frame
	// closure. Deletion during forEach is safe for Maps.
	let curLayers = null;
	const dropStale = (t, c) => {
		for (let i = 0; i < curLayers.length; i++) if (curLayers[i].canvas === c) return;
		gl.deleteTexture(t);
		tiles.delete(c);
	};

	return {
		render(w) {
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			const cw = canvas.clientWidth;
			const ch = canvas.clientHeight;
			const pw = Math.max(1, Math.round(cw * dpr));
			const ph = Math.max(1, Math.round(ch * dpr));
			if (canvas.width !== pw || canvas.height !== ph) {
				canvas.width = pw;
				canvas.height = ph;
			}
			gl.viewport(0, 0, pw, ph);

			if (w.text !== shownRaw) {
				shownRaw = w.text;
				drawText(w.text.trim().toUpperCase());
			}

			curLayers = w.layers;
			tiles.forEach(dropStale);

			const tol = (w.tol * Math.PI) / 180;
			let n = 0;
			for (let i = 0; i < w.layers.length; i++) {
				const l = w.layers[i];
				if (!l.visible || n >= MAX_LAYERS) continue;
				let t = tiles.get(l.canvas);
				if (!t) {
					t = texture(n, true, true);
					tiles.set(l.canvas, t);
					l.dirty = true;
				}
				gl.activeTexture(gl.TEXTURE0 + n);
				gl.bindTexture(gl.TEXTURE_2D, t);
				if (l.dirty) {
					// Premultiplied upload: filtering and mipmaps then blend coverage,
					// not colour, so hole borders never pick up a dark or bright fringe.
					gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
					gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, l.canvas);
					gl.generateMipmap(gl.TEXTURE_2D);
					l.dirty = false;
				}
				A[n * 4] = l.ox;
				A[n * 4 + 1] = l.oy;
				A[n * 4 + 2] = 1 / (SPAN * l.scale);
				A[n * 4 + 3] = l.opacity;
				L[n * 4] = l.ex;
				L[n * 4 + 1] = l.ey;
				L[n * 4 + 2] = l.coh;
				L[n * 4 + 3] = (l.id * 0.618 + 0.17) % 1;
				B[n * 2] = l.phase;
				B[n * 2 + 1] = Math.min(1, (Math.hypot(l.ex, l.ey) / tol) * 1.2) * 0.6;
				n++;
			}
			for (let i = n; i < MAX_LAYERS; i++) {
				gl.activeTexture(gl.TEXTURE0 + i);
				gl.bindTexture(gl.TEXTURE_2D, blank);
			}

			const mw = Math.min(cw * 0.92, 1280);
			gl.uniform2f(U("uPix"), pw, ph);
			gl.uniform2f(U("uRes"), cw, ch);
			gl.uniform2f(U("uMask"), mw, (mw * TEXT_H) / TEXT_W);
			gl.uniform1f(U("uDpr"), dpr);
			gl.uniform1f(U("uFade"), w.fade);
			gl.uniform1f(U("uShadow"), w.shadow);
			gl.uniform1f(U("uCount"), n);
			const bg = rgb(w.bg);
			gl.uniform3f(U("uBg"), bg[0], bg[1], bg[2]);
			const ink = rgb(w.ink);
			gl.uniform3f(U("uInk"), ink[0], ink[1], ink[2]);
			gl.uniform4fv(U("uA[0]"), A);
			gl.uniform4fv(U("uL[0]"), L);
			gl.uniform2fv(U("uB[0]"), B);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		},
	};
}

if (typeof module !== "undefined") module.exports = { createRenderer };
