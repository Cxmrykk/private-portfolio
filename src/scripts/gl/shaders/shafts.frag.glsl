#include <lighting>

// How much brighter or darker than average the light along each ray is.
// The caustic pattern is extruded along the refracted key-light direction,
// and goes dark where clouds block the light above.
in vec2 vUV;
out vec4 outColor;
uniform sampler2D uScene;

void main() {
  vec3 ray = cameraRay(vUV);
  float range = min(texture(uScene, vUV).a, 46.0);
  float jitter = gradientDither(gl_FragCoord.xy);
  float extinction = (uAbsorb.g + uScatter.g) * 1.1;
  float sum = 0.0;
  float weight = 1e-4;
  for (int i = 0; i < SHAFT_STEPS; i++) {
    float t = range * (float(i) + jitter) / float(SHAFT_STEPS);
    vec3 p = uCam + ray * t;
    float depth = max(uSurfaceY - p.y, 0.0);
    vec2 uv = causticUV(p, depth);
    float light = textureLod(uCaustic, uv, 2.5).r * 0.5
                + textureLod(uCaustic, uv * 0.31 + 0.3, 1.5).r * 0.5;
    light *= cloudShadow(entryXZ(p, depth));
    float w = exp(-extinction * t - depth * 0.05);
    sum += light * w;
    weight += w;
  }
  outColor = vec4(sum / weight, 0.0, 0.0, 1.0);
}
