in vec2 vUV;
out vec4 outColor;
uniform sampler2D uSource;
uniform vec2 uTexel;

vec3 tap(vec2 offset) {
  return min(texture(uSource, vUV + offset * uTexel).rgb, vec3(60.0));
}

void main() {
  vec3 center = tap(vec2(0.0)) * 4.0;
  vec3 corners = tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0));
  outColor = vec4((center + corners) / 8.0, 1.0);
}
