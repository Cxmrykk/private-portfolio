// One quad per drop on the lens. Instance data from gl/lens-water.js,
// in screen heights with y pointing down.
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aShape; // x, y, radius, seed
layout(location = 2) in vec4 aForm;  // extent up, extent down (in radii), tail narrowing, optical power

uniform float uAspect;

out vec2 vLocal;                     // position in radii, y up
flat out vec4 vShape;
flat out vec4 vForm;

// Kernel radius (SUPPORT in lens.frag) plus room for the uneven outline.
const float QUAD = 1.5 * 1.15;

void main() {
  vLocal = aCorner * QUAD * vec2(1.0, aCorner.y > 0.0 ? aForm.x : aForm.y);
  vShape = aShape;
  vForm = aForm;
  vec2 p = vec2(aShape.x, 1.0 - aShape.y) + vLocal * aShape.z;
  gl_Position = vec4(vec2(p.x / uAspect, p.y) * 2.0 - 1.0, 0.0, 1.0);
}
