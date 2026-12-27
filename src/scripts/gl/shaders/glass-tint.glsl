// ============================================================
// DYED GLASS — Funky Seasons tint for any glass panel
// Pure absorption turns orange or pink glass over a blue ocean
// into mud and goes black at night, so the face is treated like
// dyed opal: a luminance-preserving colourise plus an in-scatter
// glow. The traced path length adds real Beer-Lambert absorption
// wherever light travels further than the slab is thick (bevels,
// internal bounces), so edges read deeper and more saturated.
// dye = linear 0..1 colour, tk = strength (0 = clear, no-op).
// ============================================================

#define TINT_FROST        1.4   // extra frost mip levels on the face
#define TINT_FACE         0.62  // colourise weight
#define TINT_GLOW         0.12  // in-scatter glow of the dye
#define TINT_GLOW_FLOOR   0.35  // share of the glow kept in darkness
#define TINT_SHADE        0.10  // darken the face a touch for text contrast
#define TINT_RIM_DEPTH    1.25  // Beer-Lambert per extra slab thickness
#define TINT_RIM_GLOW     0.35  // dye share of the reflective rim
#define TINT_SHADOW_PASS  0.55  // how much dyed light leaks into the shadow
#define TINT_SPILL        1.35  // brightness of the coloured rim caustic

float tintLuma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

float tintFrostLod(float frostLod, float tk) {
  return max(frostLod, TINT_FROST * tk);
}

/* extraPath = traced path / slab thickness - 1 (>= 0) */
vec3 tintBody(vec3 body, vec3 dye, float tk, float face, float extraPath, float lI) {
  if (tk <= 0.0) return body;
  float dl = max(tintLuma(dye), 0.05);
  vec3 dyed = dye * (tintLuma(body) / dl);
  vec3 b = mix(body, dyed, TINT_FACE * tk);
  b += dye * TINT_GLOW * tk * (TINT_GLOW_FLOOR + (1.0 - TINT_GLOW_FLOOR) * lI);
  b *= 1.0 - TINT_SHADE * tk * face;
  vec3 T = pow(max(dye, vec3(0.02)), vec3(TINT_RIM_DEPTH * extraPath));
  return mix(b, b * T, tk);
}

vec3 tintRim(vec3 rimC, vec3 dye, float tk) {
  if (tk <= 0.0) return rimC;
  float dl = max(tintLuma(dye), 0.05);
  vec3 jewel = dye * (tintLuma(rimC) / dl) * 1.15;
  return mix(rimC, jewel, TINT_RIM_GLOW * tk);
}

vec3 tintShadow(float shadow, vec3 dye, float tk) {
  vec3 block = mix(vec3(1.0), vec3(1.0) - dye * TINT_SHADOW_PASS, tk);
  return vec3(1.0) - shadow * block;
}

vec3 tintSpill(vec3 dye, float tk) {
  return mix(vec3(1.0), dye * TINT_SPILL, tk);
}
