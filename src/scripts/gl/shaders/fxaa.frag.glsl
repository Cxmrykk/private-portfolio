#include <globals>

// Compact edge-directed anti-aliasing after Timothy Lottes' FXAA.
in vec2 vUV;
out vec4 outColor;
uniform sampler2D uImage;

void main() {
  vec4 center = texture(uImage, vUV);
  float nw = texture(uImage, vUV + vec2(-1.0, 1.0) * uInvRes).a;
  float ne = texture(uImage, vUV + vec2(1.0, 1.0) * uInvRes).a;
  float sw = texture(uImage, vUV + vec2(-1.0, -1.0) * uInvRes).a;
  float se = texture(uImage, vUV + vec2(1.0, -1.0) * uInvRes).a;
  float low = min(center.a, min(min(nw, ne), min(sw, se)));
  float high = max(center.a, max(max(nw, ne), max(sw, se)));
  if (high - low < max(0.03, high * 0.11)) {
    outColor = vec4(center.rgb, 1.0);
    return;
  }

  // Blur along the edge, perpendicular to the luma gradient.
  vec2 gradient = vec2((ne + se) - (nw + sw), (nw + ne) - (sw + se));
  vec2 dir = vec2(-gradient.y, gradient.x);
  float reduce = max((nw + ne + sw + se) * 0.03125, 0.0078125);
  float scale = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
  dir = clamp(dir * scale, vec2(-8.0), vec2(8.0)) * uInvRes;

  vec4 inner = 0.5 * (texture(uImage, vUV + dir * (1.0 / 3.0 - 0.5))
                    + texture(uImage, vUV + dir * (2.0 / 3.0 - 0.5)));
  vec4 outer = inner * 0.5 + 0.25 * (texture(uImage, vUV - dir * 0.5) + texture(uImage, vUV + dir * 0.5));
  outColor = vec4(outer.a < low || outer.a > high ? inner.rgb : outer.rgb, 1.0);
}
