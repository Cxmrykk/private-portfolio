#include <sky-color>

in vec2 vUV;
out vec4 outColor;

void main() {
  // Alpha carries view distance in every scene pass. The sky is effectively infinite.
  float pixelAngle = 2.0 * length(uCamUp) * uInvRes.y;
  outColor = vec4(skyColor(cameraRay(vUV), 1.0, pixelAngle), 60000.0);
}
