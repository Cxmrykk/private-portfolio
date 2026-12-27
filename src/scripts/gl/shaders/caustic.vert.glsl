#include <globals>

// Refracts a grid through the surface onto the focal plane of one repeating tile.
// The grid overhangs the tile, so light crossing the border is not lost.
layout(location = 0) in vec2 aGrid;
uniform float uGridCells;
out vec2 vOrigin;

// Keep in sync with CAUSTIC_FOCUS in lighting.glsl (fragment-only, so not included).
const float FOCUS_DEPTH = 6.0;

void main() {
  vec2 s = aGrid / uGridCells * 1.5 - 0.25;
  vec2 slope = textureLod(uDeriv, vec3(s, 1.0), 0.5).xy
             + textureLod(uDeriv, vec3(s * uLengths.y / uLengths.z, 2.0), 2.0).xy;
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec3 bent = refract(-uLightDir, n, 1.0 / IOR);
  vec3 flatRay = refract(-uLightDir, vec3(0.0, 1.0, 0.0), 1.0 / IOR);
  vec2 shift = bent.xz / max(-bent.y, 0.2) - flatRay.xz / max(-flatRay.y, 0.2);
  vOrigin = s;
  vec2 p = s + shift * FOCUS_DEPTH / uLengths.y;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
