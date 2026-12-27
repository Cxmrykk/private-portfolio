#include <lighting>

in vec3 vWorld;
in vec3 vNormal;
in vec3 vLocal;
in float vTint;
out vec4 outColor;

void main() {
  vec3 V = normalize(uCam - vWorld);
  vec3 N = normalize(vNormal);
  if (dot(N, V) < 0.0) N = -N;

  vec3 back = mix(vec3(0.035, 0.08, 0.12), vec3(0.16, 0.1, 0.03), step(0.5, vTint));
  vec3 belly = mix(vec3(0.62, 0.68, 0.7), vec3(0.75, 0.55, 0.2), step(0.5, vTint));
  vec3 albedo = mix(belly, back, smoothstep(-0.03, 0.07, vLocal.y));
  albedo = mix(albedo, belly * 1.1, (1.0 - smoothstep(0.004, 0.014, abs(vLocal.y - 0.02))) * 0.5);

  float eye = length(vLocal.xy - vec2(0.405, 0.016));
  albedo = mix(albedo, vec3(0.01), 1.0 - smoothstep(0.013, 0.017, eye));

  vec3 color = shadeDiffuse(vWorld, N, albedo, 0.15);

  // Scales flash when a flank catches the light (not under cloud).
  vec3 H = normalize(V + uSunWater);
  float depth = max(-vWorld.y, 0.0);
  float flash = pow(max(dot(N, H), 0.0), 40.0) * 0.35 * cloudShadow(entryXZ(vWorld, depth));
  color += uSunWaterColor * flash * exp(-daylightExtinction() * depth / uSunWater.y);
  outColor = vec4(color, distance(uCam, vWorld));
}
