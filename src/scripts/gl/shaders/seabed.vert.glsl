#include <lod-vertex>
#include <terrain>

out vec3 vWorld;
out vec3 vNormal;

void main() {
  float d;
  vec2 q = lodVertex(d);
  float h = terrainHeight(q);
  float e = max(0.3, d * 0.008);
  float hx = terrainHeight(q + vec2(e, 0.0));
  float hz = terrainHeight(q + vec2(0.0, e));
  vNormal = normalize(vec3(h - hx, e, h - hz));
  vWorld = vec3(q.x, h, q.y);
  gl_Position = uViewProj * vec4(vWorld, 1.0);
}
