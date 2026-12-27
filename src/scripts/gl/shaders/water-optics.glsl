#include <globals>

float henyeyGreenstein(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}

// Attenuation of daylight. Forward-scattered light mostly keeps going down.
vec3 daylightExtinction() {
  return uAbsorb + 0.4 * uScatter;
}

/**
 * Light scattered towards the viewer along a path of length s that starts
 * at the given depth. Solved analytically for exponentially decaying daylight.
 */
vec3 waterInscatter(float depth, vec3 dir, float s, float shaft, vec3 ambient) {
  vec3 sigma = uAbsorb + uScatter;

  vec3 beamK = daylightExtinction() / uSunWater.y;
  vec3 x = max(sigma - beamK * dir.y, 0.15 * sigma);
  float phase = 0.65 / (4.0 * PI) + 0.35 * henyeyGreenstein(dot(dir, uSunWater), 0.7);
  vec3 sun = uSunWaterColor * phase * exp(-beamK * depth) * (1.0 - exp(-x * s)) / x;

  vec3 diffuseK = daylightExtinction() * 1.2;
  x = max(sigma - diffuseK * dir.y, 0.15 * sigma);
  vec3 sky = ambient * 0.5 * exp(-diffuseK * depth) * (1.0 - exp(-x * s)) / x;

  return uScatter * (sun * shaft + sky) * 1.6; // 1.6 stands in for multiple scattering
}

// Unpolarised reflectance. eta = n_incident / n_transmitted.
float fresnelDielectric(float c, float eta) {
  float sinT2 = eta * eta * (1.0 - c * c);
  if (sinT2 >= 1.0) return 1.0;
  float t = sqrt(1.0 - sinT2);
  float rs = (eta * c - t) / (eta * c + t);
  float rp = (c - eta * t) / (c + eta * t);
  return 0.5 * (rs * rs + rp * rp);
}
