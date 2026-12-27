// A drop's share of the lens field. Shares are added, and the water's
// outline is where the sum passes LENS_EDGE (lens-water.glsl).
//   r  field, 1 at the centre of a single drop
//   g  field * radius         gives the local drop size
//   b  field * optical power  gives how domed the drop still is
in vec2 vLocal;
flat in vec4 vShape;
flat in vec4 vForm;
out vec4 outColor;

// The field reaches zero at this many radii. At one radius it equals
// (1 - 1 / SUPPORT^2)^2 = LENS_EDGE.
const float SUPPORT = 1.5;

void main() {
  float v = vLocal.y / (vLocal.y > 0.0 ? vForm.x : vForm.y);
  float width = 1.0 - vForm.z * smoothstep(0.0, 1.2, v); // the tail tapers
  vec2 q = vec2(vLocal.x / width, v);

  // Real contact lines are never perfect ellipses.
  q += 0.13 * vec2(sin(q.y * 2.3 + vShape.w), sin(q.x * 2.1 + vShape.w * 1.7));

  float u = dot(q, q) / (SUPPORT * SUPPORT);
  if (u >= 1.0) discard;
  float field = (1.0 - u) * (1.0 - u);
  outColor = vec4(field, field * vShape.z, field * vForm.w, 0.0);
}
