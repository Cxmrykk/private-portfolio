#include <lod-vertex>
#include <ocean-sample>

out vec3 vWorld;
out vec2 vRest; // position before displacement, used for all map lookups

void main() {
  float d;
  vec2 q = lodVertex(d);
  vRest = q;
  vWorld = vec3(q.x, 0.0, q.y) + oceanDisplacement(q, d);
  gl_Position = uViewProj * vec4(vWorld, 1.0);
}
