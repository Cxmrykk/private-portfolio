#include <env>
#include <water-optics>
#include <clouds>

const float CAUSTIC_FOCUS = 6.0;

// Where the beam through P entered the water, in caustic tile units.
vec2 causticUV(vec3 P, float depth) {
  return (P.xz + uSunWater.xz / uSunWater.y * depth) / uLengths.y;
}

// Where the beam through P crossed the surface, world xz.
vec2 entryXZ(vec3 P, float depth) {
  return P.xz + uSunWater.xz / uSunWater.y * depth;
}

vec3 causticLight(vec3 P, float depth) {
  vec2 uv = causticUV(P, depth);
  float blur = log2(1.0 + abs(depth - CAUSTIC_FOCUS) * 0.12) * 1.2;
  vec2 split = vec2(0.0011, 0.0007);
  vec3 c = vec3(
    texture(uCaustic, uv + split, blur).r,
    texture(uCaustic, uv, blur).r,
    texture(uCaustic, uv - split, blur).r
  );
  return mix(vec3(1.0), c, smoothstep(0.0, 1.5, depth));
}

// Diffuse shading that works on both sides of the surface. Direct
// key light is blocked where clouds pass over its entry point.
vec3 shadeDiffuse(vec3 P, vec3 N, vec3 albedo, float translucency) {
  vec3 ambient = skyAmbient();
  float depth = max(-P.y, 0.0);
  float below = 1.0 - smoothstep(-0.25, 0.25, P.y);
  float shadow = cloudShadow(entryXZ(P, depth));

  float airLight = max(dot(N, uLightDir), 0.0);
  vec3 air = uSunColor * airLight * shadow / PI + ambient * (0.65 + 0.35 * N.y);

  vec3 K = daylightExtinction();
  float facing = dot(N, uSunWater);
  float waterLight = max(facing, 0.0) + translucency * max(-facing, 0.0);
  vec3 beam = uSunWaterColor * shadow * exp(-K * depth / uSunWater.y) * causticLight(P, depth);
  vec3 diffuse = ambient * 0.8 + uSunWaterColor * 0.035;
  vec3 water = beam * waterLight / PI + diffuse * exp(-K * 1.2 * depth) * (0.7 + 0.3 * N.y);

  return albedo * mix(air, water, below);
}

