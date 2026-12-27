#include <sky-color>

in vec2 vUV;
out vec4 outColor;

void main() {
  outColor = vec4(skyColor(envDirection(vUV), 0.0, 0.0), 1.0);
}
