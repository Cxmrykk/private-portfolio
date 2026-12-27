const float PI = 3.14159265359;
const float TAU = 6.28318530718;
const float G = 9.81;
const float IOR = 1.333;

float saturate(float x) { return clamp(x, 0.0, 1.0); }
float sq(float x) { return x * x; }
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
float luminance(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Integer hash, so JavaScript can reproduce it exactly (see core/math.js).
float ihash(ivec2 p) {
  uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  return float(h & 0xffffffu) / 16777215.0;
}

float ihash3(ivec3 p) {
  uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u + uint(p.z) * 2246822519u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  return float(h & 0xffffffu) / 16777215.0;
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  ivec2 c = ivec2(i);
  return mix(
    mix(ihash(c), ihash(c + ivec2(1, 0)), f.x),
    mix(ihash(c + ivec2(0, 1)), ihash(c + ivec2(1, 1)), f.x),
    f.y
  );
}

float gradientDither(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}
