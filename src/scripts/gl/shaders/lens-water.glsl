#include <globals>

// ============================================================
// LENS WATER — refraction by the water on the lens
//   drops  read from the lens field (lens.frag). The field's slope
//          is the slope of the drop's surface, and a drop is a
//          strong lens, so it shows a small upside-down picture.
//   sheet  the draining film: vertical streaks carried down with
//          the flow, below an uneven receding edge with a thicker
//          rim. Its motion comes from gl/lens-water.js.
// Shifts are in screen heights, y up.
// ============================================================

uniform sampler2D uLens;
uniform float uWet;            // 1 while there is water on the lens
uniform float uAspect;
uniform float uLensReach;      // largest shift; small where little of the image is drawn
uniform vec3 uFilm;            // flow distance, strength, 1 while the sheet exists
uniform vec4 uFilmFront[12];   // 48 columns: where the sheet starts, from the top

const float LENS_EDGE = 0.3086;    // see SUPPORT in lens.frag
const float LENS_REFRACT = 0.25;
const int FILM_LAST = 47;

struct LensSample {
  vec2 shift;    // where to look, relative to this pixel
  vec2 bend;     // the same before limiting, for highlights
  float cover;   // 1 inside a drop
  float power;   // how domed the drop is, 0 when dried flat
  float edge;    // 1 at a drop's outline, 0 inside
};

float filmColumn(int i) {
  i = clamp(i, 0, FILM_LAST);
  return uFilmFront[i >> 2][i & 3];
}

// Quadratic B-spline through the columns, so the edge has no corners.
float filmFront(float x) {
  float c = x / uAspect * float(FILM_LAST);
  float i = floor(c + 0.5);
  float f = c - i;
  int k = int(i);
  float front = filmColumn(k - 1) * 0.5 * sq(0.5 - f)
              + filmColumn(k) * (0.75 - f * f)
              + filmColumn(k + 1) * 0.5 * sq(0.5 + f);
  return front + (vnoise(vec2(x * 38.0, 3.7)) - 0.5) * 0.02;
}

// p: x right, y down, in screen heights.
float filmHeight(vec2 p) {
  float s = p.y - filmFront(p.x);
  if (s <= 0.0) return 0.0;
  float flow = uFilm.x;
  float strength = uFilm.y;

  float broad = vnoise(vec2(p.x * 9.0, (p.y - flow) * 2.2));
  float streaks = vnoise(vec2(p.x * 21.0 + broad * 1.5, (p.y - flow * 1.35) * 4.5) + 17.0);
  float ripples = vnoise(vec2(p.x * 45.0, (p.y - flow * 1.7) * 14.0) + 41.0);
  float body = broad * 0.010 + streaks * 0.0045 + ripples * 0.0012;

  float rim = exp(-sq((s - 0.014) / 0.010)) * smoothstep(0.0, 0.008, s);
  return strength * smoothstep(0.0, 0.10, s) * body
       + (0.4 + 0.6 * strength) * rim * 0.0022;
}

vec2 filmShift(vec2 uv) {
  const float e = 0.0015;
  vec2 p = vec2(uv.x * uAspect, 1.0 - uv.y);
  float h = filmHeight(p);
  float hx = filmHeight(p + vec2(e, 0.0));
  float hy = filmHeight(p + vec2(0.0, e));
  // Fades in with the sheet, so surfacing never starts with a jump.
  return vec2(hx - h, h - hy) / e * smoothstep(0.0, 0.3, uFilm.y);
}

LensSample sampleLens(vec2 uv) {
  vec4 c = textureLod(uLens, uv, 0.0);
  float left = textureLod(uLens, uv - vec2(uInvRes.x, 0.0), 0.0).r;
  float right = textureLod(uLens, uv + vec2(uInvRes.x, 0.0), 0.0).r;
  float below = textureLod(uLens, uv - vec2(0.0, uInvRes.y), 0.0).r;
  float above = textureLod(uLens, uv + vec2(0.0, uInvRes.y), 0.0).r;
  vec2 gradient = vec2(right - left, above - below) * 0.5 / vec2(uInvRes.x * uAspect, uInvRes.y);

  // Outline, about a pixel and a half wide at any drop size.
  float perPixel = length(gradient) * uInvRes.y;
  float cover = saturate((c.r - LENS_EDGE) / max(perPixel * 1.5, 0.004) + 0.5);
  float size = c.g / max(c.r, 1e-4);
  float power = saturate(c.b / max(c.r, 1e-4));

  vec2 bend = gradient * size * power * LENS_REFRACT;
  if (uFilm.z > 0.0 && cover < 1.0) bend = mix(filmShift(uv), bend, cover);
  else bend *= cover;

  vec2 shift = bend / (1.0 + length(bend) / uLensReach);
  float edge = 1.0 - smoothstep(0.0, 0.35, c.r - LENS_EDGE);
  return LensSample(shift, bend, cover, power, edge);
}

// Folds coordinates past the border back into the image.
vec2 mirrorUV(vec2 uv) {
  return clamp(1.0 - abs(1.0 - abs(uv)), vec2(0.001), vec2(0.999));
}
