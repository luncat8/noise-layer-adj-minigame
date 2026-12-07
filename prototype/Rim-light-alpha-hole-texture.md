
## Rim light for an alpha-hole texture

Since the hole has no geometry, there's no normal or view angle to drive a Fresnel term. You have to find the hole's edge from the alpha texture itself. Pick the method based on how the rim should look.

> Shader code below is GLSL. Where you see `clamp(x, 0.0, 1.0)` an HLSL port can use `saturate(x)`.

### Option 1: Edge from alpha gradient (simplest, no bake)

Sample alpha around the pixel and measure how fast it changes. The rim is strongest where alpha drops from solid to hole.

```glsl
float a  = texture(tex, uv).a;
vec2  tx = 1.0 / vec2(textureSize(tex, 0));   // one texel in UV
float edge = 0.0;
edge += abs(a - texture(tex, uv + vec2( tx.x, 0.0)).a);
edge += abs(a - texture(tex, uv + vec2(-tx.x, 0.0)).a);
edge += abs(a - texture(tex, uv + vec2(0.0,  tx.y)).a);
edge += abs(a - texture(tex, uv + vec2(0.0, -tx.y)).a);
edge = clamp(edge, 0.0, 1.0);
```

This is a hand-rolled gradient magnitude, so it produces a narrow band (about 2 texels: 1 on each side of the edge) straddling **every** alpha edge — the hole *and* the outer silhouette of the sprite.

The same thing in one line using hardware derivatives:

```glsl
float edge = clamp(fwidth(a), 0.0, 1.0);   // ~1px, screen-consistent, free
```

Caveats:
- To make the rim *thicker*, don't just increase the tap radius. With implicit-LOD `texture()` the two samples are filtered over a footprint that grows with distance, so a fixed texel offset washes out and the rim fades on distant objects. Either use `fwidth` (stays ~1 px at all distances) or move to Option 2 for controlled thickness. Sampling the taps at an explicit higher mip (`textureLod(..., rimMip)`) gives a wider band but in *texel* space, so it thins as the object recedes.
- You can't separate the hole edge from the sprite's outer contour from alpha alone — locally both are just a 0↔1 step. If the texture has a transparent border, Option 1 lights that border too. Use a mask channel (Option 3) or keep the hole away from the texture border.

### Option 2: Inner-edge mask via blurred alpha (best look, cheap)

A blurred copy of alpha is *lower* than the sharp alpha just inside the solid edge, because the blur pulls in some of the hole. The difference traces a rim on the material side of the edge:

```glsl
float a       = texture(tex, uv).a;
float blurred = texture(tex, uv, rimBias).a;   // implicit LOD + bias, e.g. 1.5–3.0
float rim     = clamp(a - blurred, 0.0, 1.0);  // band on the SOLID side
```

Notes:
- **Sign matters.** `a - blurred` puts the band on the solid/material side. `blurred - a` puts it on the *hole* side — a different look (light leaking through), and one that is invisible under alpha-test or straight alpha blending, because alpha is 0 there. If you want that look, you must also raise the output alpha in that region (`outColor.a = max(base.a, rim)`), not gate it on `base.a > 0`.
- **Use a bias, not a fixed mip.** `texture(tex, uv, rimBias)` samples `rimBias` levels above whatever the implicit LOD is, so the band is a constant `~2^rimBias` *pixels* wide and stays robust at distance. A fixed `textureLod(tex, uv, rimMip)` fixes the width in *texels*, so the rim thins as the object recedes — and at distance the sharp sample can pick a coarser mip than `rimMip`, flipping the difference and making the rim vanish. Use a fixed mip only if you deliberately want object-space-consistent width on a static asset.
- Like Option 1, it fires on every alpha edge; the hole and the sprite's outer silhouette are indistinguishable. Pad the texture with opaque alpha before mip generation to avoid darkened/eroded borders, and use a mask channel if you need to isolate the hole.

### Option 3: Bake a mask (most control, zero runtime cost)

Precompute the rim in your texture tool or a script: blur the alpha, subtract, optionally add a distance falloff. Store it in a spare channel or a separate mask. Then the shader only does:

```glsl
vec3 col = base.rgb + rimColor * bakedRim * rimIntensity;
```

This is also the only option that cleanly separates the hole rim from the outer silhouette, since you author it by hand.

### Option 4: If the hole is actually a recess

If the hole should look like a real opening with depth, derive a normal from a height map around the hole and feed it into the usual Fresnel/rim term (`pow(1.0 - dot(N, V), p)`). This gives a view-dependent rim that moves with the camera, which the alpha-only methods can't do.

### Tips

- **Compositing:** a material-side rim (`a - blurred`, or `fwidth`) is naturally zero inside the hole, so it needs no masking. A hole-side glow has to be added to alpha as well, and cannot show through an alpha-test/cutout hole at all.
- `fwidth(a)` is the one-line equivalent of the 4-tap Option 1 and is the right tool for anti-aliased edges. It's ~1 px wide at any distance because it's driven by screen-space derivatives.
- **Cost:** `fwidth` version ≈ free (derivatives); Option 2 = 2 texture taps; 4-tap Option 1 = 5 taps; Option 3 = 0.
- Pad texture borders before generating mips, or blur/mip-based alphas will erode and darken the edges.