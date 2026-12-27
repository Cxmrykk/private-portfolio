#include <ocean-sample>

in vec2 vUV;
out vec4 outColor;

void main() {
  outColor = vec4(oceanHeight(uCam.xz, 0.0), vUV, 1.0);
}
