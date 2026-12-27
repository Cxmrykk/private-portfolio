#include <env>
#include <water-optics>
#include <ocean-sample>
#include <clouds>

// Adds water between the camera and the scene, for submerged pixels only.
in vec2 vUV;
out vec4 outColor;
uniform sampler2D uScene;
uniform sampler2D uShafts;

void main() {
  float submerged = uSide < -0.5 ? 1.0 : 0.0;
  float depth = max(uSurfaceY - uCam.y, 0.0);
  float waterline = 1.0;

  if (abs(uSide) < 0.5) {
    // Compare this pixel's point on the near plane with the water height there.
    vec2 p = vUV * 2.0 - 1.0;
    vec3 lens = uCam + (uCamFwd + uCamRight * p.x + uCamUp * p.y) * uNear;
    float gap = oceanHeight(lens.xz, 0.0) - lens.y;
    submerged = smoothstep(-0.0006, 0.0006, gap);
    depth = max(gap, 0.0);
    float edge = abs(gap) / (length(uCamUp) * uNear);
    waterline = mix(0.5, 1.0, smoothstep(0.0, 0.022, edge)); // dark meniscus
  }

  vec2 uv = vUV;
  uv += submerged * 0.0016 * vec2(
    sin(vUV.y * 17.0 + uTime * 1.4) + sin(vUV.y * 41.0 - uTime * 2.1) * 0.4,
    cos(vUV.x * 19.0 + uTime * 1.2)
  );
  vec4 scene = texture(uScene, clamp(uv, vec2(0.001), vec2(0.999)));
  vec3 color = scene.rgb;

  if (submerged > 0.0) {
    vec3 ray = cameraRay(uv);
    vec2 texel = uInvRes * 2.0;
    float shaft = 0.25 * (
      texture(uShafts, uv + texel * vec2(0.75, 0.25)).r +
      texture(uShafts, uv + texel * vec2(-0.25, 0.75)).r +
      texture(uShafts, uv + texel * vec2(-0.75, -0.25)).r +
      texture(uShafts, uv + texel * vec2(0.25, -0.75)).r);
    // The shaft pass already darkens beams under cloud; this keeps the
    // overall in-scatter in step with the sky directly overhead.
    float overhead = mix(1.0, cloudShadow(uCam.xz), 0.5);
    shaft = clamp(1.0 + (shaft - 1.0) * 2.4, 0.15, 5.0) * overhead;

    float path = min(scene.a, 1000.0);
    vec3 fogged = color * exp(-(uAbsorb + uScatter) * path)
                + waterInscatter(depth, ray, path, shaft, skyAmbient());
    color = mix(color, fogged, submerged);
  }
  color *= waterline;

  if (any(isnan(color)) || any(isinf(color))) color = vec3(0.0);
  outColor = vec4(min(color, vec3(2000.0)), 1.0);
}

