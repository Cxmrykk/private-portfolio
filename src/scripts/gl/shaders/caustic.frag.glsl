in vec2 vOrigin;
uniform float uCausticSize;
out vec4 outColor;

void main() {
  // Original area over refracted area. Averages to one over the tile.
  vec2 dx = dFdx(vOrigin);
  vec2 dy = dFdy(vOrigin);
  float ratio = abs(dx.x * dy.y - dx.y * dy.x) * uCausticSize * uCausticSize;
  outColor = vec4(min(ratio, 24.0), 0.0, 0.0, 1.0);
}
