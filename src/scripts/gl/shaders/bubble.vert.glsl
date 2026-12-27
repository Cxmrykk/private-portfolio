#include <globals>

// One quad per bubble, facing the line of sight, sized to the sphere's
// silhouette plus its depth-of-field blur. Instance data from
// gl/bubble-field.js: xyz relative to the camera, w radius.
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aBubble;

uniform float uAmount;   // overall bubble visibility for the dive, 0..1

flat out vec4 vBubble;
flat out float vFade;

const float BLUR_MAX = 0.04;

void main() {
  vec3 rel = aBubble.xyz;
  float radius = aBubble.w;

  // Fade out at the cell's vertical boundaries to prevent popping.
  float life = smoothstep(-4.0, -3.0, rel.y) * (1.0 - smoothstep(3.0, 4.0, rel.y));
  // Bubbles stay under the water.
  float wet = 1.0 - smoothstep(-0.35, 0.0, uCam.y + rel.y - uSurfaceY);

  vBubble = aBubble;
  vFade = uAmount * life * wet;

  float L = length(rel);
  float reach = radius + BLUR_MAX + 0.002;
  if (vFade <= 0.001 || L <= reach + 0.1) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 a = rel / L;
  vec3 up = normalize(uCamUp);
  vec3 b1 = cross(a, up);
  b1 = length(b1) > 1e-3 ? normalize(b1) : normalize(uCamRight);
  vec3 b2 = cross(b1, a);
  float halfSize = reach * L / sqrt(max(L * L - reach * reach, 1e-4)) * 1.08;

  vec3 world = uCam + rel + (b1 * aCorner.x + b2 * aCorner.y) * halfSize;
  gl_Position = uViewProj * vec4(world, 1.0);
}
