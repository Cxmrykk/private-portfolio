#include <common>

// Unpacks one cascade into displacement and derivative maps, and updates its foam.
// uWaveScale (the Wave Height slider) scales heights, slopes and stretch together.
uniform sampler2D uField0;
uniform sampler2D uField1;
uniform sampler2DArray uPreviousFoam;
uniform int uN;
uniform int uLayer;
uniform float uWaveScale;
uniform float uChoppiness;
uniform float uFoamThreshold;
uniform float uFoamGain;
uniform float uFoamKeep;

layout(location = 0) out vec4 outDisplacement;
layout(location = 1) out vec4 outDerivatives;
layout(location = 2) out vec4 outFoam;

void main() {
  ivec2 local = ivec2(gl_FragCoord.xy);
  ivec2 pixel = local + ivec2(uLayer * uN, 0);
  vec4 a = texelFetch(uField0, pixel, 0) * uWaveScale; // Dx, Dz, Dy, dDz/dx
  vec4 b = texelFetch(uField1, pixel, 0) * uWaveScale; // dDy/dx, dDy/dz, dDx/dx, dDz/dz

  float cross_ = a.w * uChoppiness;
  vec2 stretch = b.zw * uChoppiness;
  outDisplacement = vec4(a.x * uChoppiness, a.z, a.y * uChoppiness, cross_);
  outDerivatives = vec4(b.xy, stretch);

  // Where the Jacobian falls, the surface is being squeezed and the crest breaks.
  float jacobian = (1.0 + stretch.x) * (1.0 + stretch.y) - cross_ * cross_;
  float breaking = max(0.0, (1.0 - jacobian) - uFoamThreshold);
  float foam = texelFetch(uPreviousFoam, ivec3(local, uLayer), 0).r * uFoamKeep;
  foam = min(foam + breaking * uFoamGain, 1.0);
  outFoam = vec4(foam, 0.0, 0.0, 1.0);
}
