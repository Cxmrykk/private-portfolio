#include <globals>

// The sampling level depends only on distance and matches the mesh spacing there.
// Mesh, waterline and camera probe therefore all agree on where the surface is.
vec3 oceanDisplacement(vec2 q, float d) {
  float cell = max(d * uCellK, uLeafCell);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    float size = uLengths[i];
    float lod = max(0.0, log2(cell * uFftN / size));
    sum += textureLod(uDisp, vec3(q / size, float(i)), lod).xyz;
  }
  return sum;
}

// Height above a fixed world position. Undoes the horizontal displacement.
float oceanHeight(vec2 p, float d) {
  vec2 q = p;
  for (int i = 0; i < 4; i++) q = p - oceanDisplacement(q, d).xz;
  return oceanDisplacement(q, d).y;
}
