#include <globals>

// A sandy seabed: broad basins and rises, rolling hills and low dunes.
// Mirrored by terrainHeight() in core/math.js.
float terrainHeight(vec2 p) {
  float amp = min(uWaterDepth, 32.0);
  float h = -uWaterDepth;
  h += (vnoise(p * 0.006) - 0.5) * 0.75 * amp;
  h += (vnoise(p * 0.021 + 17.0) - 0.5) * 0.30 * amp;
  h += (vnoise(p * 0.07 + 41.0) - 0.5) * 0.08 * amp;
  return min(h, -3.0);
}
