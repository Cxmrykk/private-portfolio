in vec3 vColor;
out vec4 outColor;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float soft = max(0.0, 1.0 - dot(p, p));
  outColor = vec4(vColor * soft * soft, 0.0);
}
