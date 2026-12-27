#include <common>

// One radix-2 Stockham stage of the inverse FFT, in gather form.
// The output is already in natural order, so no bit reversal is needed.
uniform sampler2D uSource0;
uniform sampler2D uSource1;
uniform int uN;
uniform int uSpan;
uniform int uAxis;

layout(location = 0) out vec4 outField0;
layout(location = 1) out vec4 outField1;

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  int offset = (pixel.x / uN) * uN;
  ivec2 local = ivec2(pixel.x - offset, pixel.y);
  int index = uAxis == 0 ? local.x : local.y;

  int k = index & (uSpan - 1);
  int block = index / (2 * uSpan);
  int source = block * uSpan + k;
  float signValue = ((index / uSpan) & 1) == 0 ? 1.0 : -1.0;
  float angle = PI * float(k) / float(uSpan);
  vec2 w = vec2(cos(angle), sin(angle)) * signValue;

  ivec2 p0 = uAxis == 0 ? ivec2(offset + source, local.y) : ivec2(pixel.x, source);
  ivec2 p1 = p0 + (uAxis == 0 ? ivec2(uN / 2, 0) : ivec2(0, uN / 2));

  vec4 a0 = texelFetch(uSource0, p0, 0);
  vec4 b0 = texelFetch(uSource0, p1, 0);
  vec4 a1 = texelFetch(uSource1, p0, 0);
  vec4 b1 = texelFetch(uSource1, p1, 0);
  outField0 = a0 + vec4(cmul(w, b0.xy), cmul(w, b0.zw));
  outField1 = a1 + vec4(cmul(w, b1.xy), cmul(w, b1.zw));
}
