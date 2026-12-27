#include <globals>

layout(location = 0) in vec2 aGrid;
layout(location = 1) in vec4 aNode; // x, z, size, range

uniform float uGridCells;
uniform float uGridY;

// World xz of this vertex, morphed towards the next coarser grid near the range limit.
vec2 lodVertex(out float d) {
  float cell = aNode.z / uGridCells;
  vec2 q = aNode.xy + aGrid * cell;
  float h = uCam.y - uGridY;
  d = length(vec3(q - uCam.xz, h));
  float morph = saturate((d / aNode.w - 0.86) / 0.13);
  q -= mod(aGrid, 2.0) * cell * morph;
  d = length(vec3(q - uCam.xz, h));
  return q;
}
