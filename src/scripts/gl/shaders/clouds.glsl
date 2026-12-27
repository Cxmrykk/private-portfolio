#include <globals>

// ============================================================
// CLOUDS — the cloud layer, shared by the sky and every pass the
// sun or moon lights.
//   cloudDensity     coverage at a sky-plane coordinate (the sky)
//   cloudShadow      share of the key light (sun or moon) that
//                    reaches world position xz past the clouds:
//                    1 in the clear, CLOUD_SHADOW_FLOOR under
//                    thick cloud. Ambient light is untouched, so
//                    blocked patches simply lose their direct light.
// The shadow follows the key light through the same drifting layer
// the sky draws, laid on a plane CLOUD_SHADOW_HEIGHT metres up so
// the patches are a few hundred metres across.
// ============================================================

const float CLOUD_SHADOW_HEIGHT = 180.0;
const float CLOUD_SHADOW_FLOOR = 0.12;

float cloudThreshold() {
  return mix(0.84, 0.22, uCloudCover);
}

float cloudDensity(vec2 p) {
  float n = texture(uNoise, p * 0.045).r * 0.56
          + texture(uNoise, p * 0.13 + 0.37).a * 0.29
          + texture(uNoise, p * 0.47 + 0.11).r * 0.15;
  float threshold = cloudThreshold();
  return smoothstep(threshold, threshold + 0.26, n);
}

// Explicit level, safe in loops and branches; two octaves, softened.
float cloudShadow(vec2 xz) {
  vec3 L = uLightDir;
  vec2 p = L.xz / (L.y + 0.09) * 1.9 + xz * (1.9 / CLOUD_SHADOW_HEIGHT) + uCloudDrift;
  float n = textureLod(uNoise, p * 0.045, 1.0).r * 0.66
          + textureLod(uNoise, p * 0.13 + 0.37, 1.0).a * 0.34;
  float threshold = cloudThreshold();
  float density = smoothstep(threshold - 0.04, threshold + 0.3, n);
  return mix(1.0, CLOUD_SHADOW_FLOOR, density);
}
