#include <globals>

// Latitude-longitude map with extra resolution at the horizon.
vec2 envUV(vec3 d) {
  float azimuth = atan(d.z, abs(d.x) < 1e-6 ? 1e-6 : d.x) / TAU + 0.5;
  float elevation = asin(clamp(d.y, -1.0, 1.0)) / (0.5 * PI);
  return vec2(azimuth, 0.5 + 0.5 * sign(elevation) * sqrt(abs(elevation)));
}

vec3 envDirection(vec2 uv) {
  float azimuth = (uv.x - 0.5) * TAU;
  float v = uv.y * 2.0 - 1.0;
  float elevation = sign(v) * v * v * 0.5 * PI;
  return vec3(cos(elevation) * cos(azimuth), sin(elevation), cos(elevation) * sin(azimuth));
}

vec3 sampleEnv(vec3 d, float lod) {
  return textureLod(uEnv, envUV(d), lod).rgb;
}

vec3 skyAmbient() {
  return sampleEnv(normalize(vec3(0.1, 1.0, 0.1)), 5.0);
}
