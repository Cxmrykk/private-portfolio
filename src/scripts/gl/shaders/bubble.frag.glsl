#include <globals>

// The old site's "Aero" bubble: ray-sphere test, refraction darkening,
// prismatic rim, softbox, razor highlight and an anamorphic streak.
// Drawn over the tone-mapped image with premultiplied blending:
//   rgb = w * emit         the bubble's own light
//   a   = w * (1 - refrK)  how much it darkens what is behind it

uniform vec3  uPhase;   // dayW, sunsetW, nightW
uniform float uWarp;    // the composite pass's underwater shimmer amplitude

flat in vec4  vBubble;
flat in float vFade;

out vec4 outColor;

void main() {
  vec2 uv = gl_FragCoord.xy * uInvRes;
  uv += uWarp * vec2(
    sin(uv.y * 17.0 + uTime * 1.4) + sin(uv.y * 41.0 - uTime * 2.1) * 0.4,
    cos(uv.x * 19.0 + uTime * 1.2)
  );
  vec3 rd = cameraRay(uv);
  vec3 R = normalize(uCamRight);
  vec3 U = normalize(uCamUp);

  vec3  V = vBubble.xyz;
  float radius = vBubble.w;

  float Z = dot(V, rd);
  if (Z < 0.1 || Z > 8.0) discard;

  vec3  perp = V - Z * rd;
  float dist = length(perp);

  // Depth of field (focal plane at 2.5 m)
  float blur = mix(0.001, 0.04, abs(Z - 2.5) * 0.15);
  if (dist >= radius + blur) discard;

  float alpha = 1.0 - smoothstep(radius - blur, radius + blur, dist);

  float nZ = sqrt(max(0.0, 1.0 - (dist / radius) * (dist / radius)));
  vec3  N = normalize(-perp - rd * (radius * nZ));

  float ndotv = max(dot(N, -rd), 0.0);
  float f = 1.0 - ndotv;

  float dayW = uPhase.x, sunsetW = uPhase.y, nightW = uPhase.z;
  vec3 hiCol = vec3(1.0) * dayW + vec3(1.0, 0.85, 0.6) * sunsetW + vec3(0.7, 0.9, 1.0) * nightW;

  // 1. Refraction darkening (diverging lens), applied by the blender
  float refrK = mix(0.4, 0.9, ndotv);

  // 2. Chromatic rim (prismatic TIR edge)
  vec3 ca = vec3(pow(f, 3.0), pow(f, 2.4), pow(f, 1.8));
  vec3 rimDark = mix(vec3(0.0, 0.1, 0.2), vec3(0.1, 0.02, 0.0), sunsetW);
  vec3 rimBright = mix(vec3(0.3, 0.8, 1.0), vec3(1.0, 0.5, 0.1), sunsetW);
  vec3 edgeCol = mix(rimBright * ca, rimDark, pow(f, 6.0));

  // 3. Studio softbox reflection (broad top highlight)
  float softbox = smoothstep(0.2, 0.9, dot(N, U)) * 0.5;

  // 4. Razor-sharp specular highlight (camera-space light, as before)
  vec3  lightDir = normalize(R * 0.4 + U * 0.8 + uCamFwd * 0.6);
  vec3  H = normalize(lightDir - rd);
  float ndh = max(dot(N, H), 0.0);
  float specMain = pow(ndh, 600.0) * 4.0;

  // 5. Anamorphic streak
  float flare = pow(ndh, 60.0) * pow(max(1.0 - abs(dot(N, R)), 0.0), 12.0) * 2.0;

  // 6. Bottom glow (internal bounce)
  float innerGlow = (1.0 - smoothstep(-0.8, 0.1, dot(N, U))) * 0.4;

  vec3 emit = edgeCol + (softbox + innerGlow + specMain + flare) * hiCol;

  float w = alpha * (1.0 - smoothstep(5.0, 8.0, Z)) * vFade;
  outColor = vec4(emit * w, w * (1.0 - refrK));
}
