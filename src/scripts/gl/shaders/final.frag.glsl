#include <globals>
#include <clouds>
#include <lens-water>

in vec2 vUV;
out vec4 outColor;
uniform sampler2D uHdr;
uniform sampler2D uBloom;
uniform float uBloomScale;  // 0.2 for the summed bloom chain; 1.0 when uBloom is the image itself
uniform float uExposure;

// Filmic curve fit by Krzysztof Narkowicz.
vec3 filmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec2 uv = vUV;
  float bloomShare = 0.07;
  float shade = 1.0;
  vec3 glint = vec3(0.0);

  if (uWet > 0.0) {
    // Water running off the lens after surfacing.
    LensSample lens = sampleLens(vUV);
    vec2 toUV = vec2(1.0 / uAspect, 1.0);
    uv = mirrorUV(vUV + lens.shift * toUV);

    float drop = lens.cover * lens.power;
    bloomShare += 0.22 * drop;             // the picture in a drop is slightly soft
    shade = 1.0 - 0.35 * lens.edge * drop; // light is lost at the steep outline

    // A drop gathers a wide view, so it can catch the sun or moon even
    // when they are outside the picture.
    if (drop > 0.0) {
      vec3 ray = cameraRay(vUV + lens.bend * toUV * 2.5);
      glint = uSunColor * pow(max(dot(ray, uLightDir), 0.0), 400.0)
            * cloudShadow(uCam.xz) * 0.35 * drop;
    }
  }

  vec3 color = textureLod(uHdr, uv, 0.0).rgb;
  vec3 bloom = textureLod(uBloom, uv, 0.0).rgb * uBloomScale;
  color = mix(color, bloom, bloomShare) * shade + glint;

  // Night vision: colour fades and shifts towards blue as light fades.
  color = nightGrade(color);

  vec2 p = vUV * 2.0 - 1.0;
  color *= 1.0 - 0.16 * dot(p, p) * 0.5;
  color = filmic(color * uExposure);
  color = pow(color, vec3(1.0 / 2.2));
  color += (gradientDither(gl_FragCoord.xy) - 0.5) / 255.0; // hides banding in the sky
  outColor = vec4(color, luminance(color)); // alpha = luma for FXAA
}
