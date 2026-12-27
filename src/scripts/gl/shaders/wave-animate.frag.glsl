#include <common>

// Advances the spectrum in time and forms every field the surface needs.
// All fields are real after the transform, so two fit in one complex value.
uniform sampler2D uH0;
uniform int uN;
uniform vec3 uLengths;
uniform float uTime;
uniform float uWaterDepth;

layout(location = 0) out vec4 outField0;
layout(location = 1) out vec4 outField1;

vec2 pack(vec2 a, vec2 b) {
  return a + vec2(-b.y, b.x);
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  int cascade = pixel.x / uN;
  ivec2 m = ivec2(pixel.x - cascade * uN, pixel.y);
  ivec2 s = ivec2(m.x < uN / 2 ? m.x : m.x - uN, m.y < uN / 2 ? m.y : m.y - uN);
  vec2 k = vec2(s) * TAU / uLengths[cascade];
  float kl = length(k);
  if (kl < 1e-5) {
    outField0 = vec4(0.0);
    outField1 = vec4(0.0);
    return;
  }

  vec4 h0 = texelFetch(uH0, pixel, 0);
  float omega = sqrt(G * kl * tanh(min(kl * uWaterDepth, 10.0)));
  float phase = omega * uTime;
  vec2 e = vec2(cos(phase), -sin(phase)); // waves travel along +k
  vec2 h = cmul(h0.xy, e) + cmul(h0.zw, vec2(e.x, -e.y));
  vec2 ih = vec2(-h.y, h.x);
  vec2 dir = k / kl;

  vec2 dx = ih * dir.x;
  vec2 dz = ih * dir.y;
  vec2 dzdx = -h * k.x * dir.y;
  vec2 dydx = ih * k.x;
  vec2 dydz = ih * k.y;
  vec2 dxdx = -h * k.x * dir.x;
  vec2 dzdz = -h * k.y * dir.y;

  outField0 = vec4(pack(dx, dz), pack(h, dzdx));
  outField1 = vec4(pack(dydx, dydz), pack(dxdx, dzdz));
}
