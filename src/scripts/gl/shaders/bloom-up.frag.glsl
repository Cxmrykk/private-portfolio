in vec2 vUV;
out vec4 outColor;
uniform sampler2D uSource;
uniform vec2 uTexel;

vec3 tap(float x, float y) {
  return texture(uSource, vUV + vec2(x, y) * uTexel).rgb;
}

void main() {
  vec3 sum = tap(0.0, 0.0) * 4.0;
  sum += (tap(-1.0, 0.0) + tap(1.0, 0.0) + tap(0.0, -1.0) + tap(0.0, 1.0)) * 2.0;
  sum += tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0);
  outColor = vec4(sum / 16.0, 1.0);
}
