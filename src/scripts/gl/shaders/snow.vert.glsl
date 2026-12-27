#include <ocean-sample>
#include <env>
#include <water-optics>

// Suspended particles in a box that wraps around the camera.
layout(location = 0) in vec4 aSeed;
uniform float uPixelScale;
out vec3 vColor;

const float BOX = 26.0;

void main() {
  vec3 drift = vec3(0.09, -0.035, 0.06) * uTime;
  drift += 0.16 * vec3(
    sin(uTime * 0.4 + aSeed.w * 40.0),
    sin(uTime * 0.31 + aSeed.x * 40.0),
    cos(uTime * 0.36 + aSeed.y * 40.0)
  );
  vec3 p = aSeed.xyz * BOX + drift;
  p = uCam + mod(p - uCam + BOX * 0.5, BOX) - BOX * 0.5;

  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = 1.0;
  vColor = vec3(0.0);

  float depth = oceanHeight(p.xz, 0.0) - p.y;
  if (depth < 0.05) return;

  float d = distance(p, uCam);
  gl_Position = uViewProj * vec4(p, 1.0);
  float diameter = mix(0.003, 0.011, aSeed.w * aSeed.w);
  float pixels = diameter * uPixelScale / max(d, 0.2);
  gl_PointSize = clamp(pixels, 1.3, 14.0);
  float coverage = min(1.0, sq(pixels / 1.3)); // dim instead of shrinking below a pixel

  vec3 ray = (p - uCam) / max(d, 1e-3);
  float phase = 0.05 + 0.5 * henyeyGreenstein(dot(ray, uSunWater), 0.6);
  vec3 light = uSunWaterColor * phase * exp(-daylightExtinction() * depth / uSunWater.y)
             + skyAmbient() * 0.3 * exp(-daylightExtinction() * 1.2 * depth);
  float fade = smoothstep(0.25, 0.9, d) * (1.0 - smoothstep(BOX * 0.36, BOX * 0.5, d));
  vColor = light * exp(-(uAbsorb + uScatter) * d) * fade * coverage * 0.4;
}

