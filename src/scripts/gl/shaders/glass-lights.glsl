#include <env>
#include <water-optics>
#include <clouds>

// ============================================================
// GLASS LIGHTS — what the glass reflects and refracts that is
// not on screen
//   sceneRadiance      what the camera would see along a world
//                      direction: sky above the horizon, the sea's
//                      reflection below it, the water column (and
//                      Snell's window) from under water. HDR.
//   sceneRadianceFast  one blurred sky lookup and a flat water tint:
//                      for flat faces (4% reflection) and rays that
//                      leave the glass sideways, where detail is
//                      invisible. HDR.
//   glassSources       the sun, the moon and their glitter paths,
//                      and the refracted key light under water, as
//                      lobes widened by the bevel's footprint,
//                      dimmed while a cloud covers the light. HDR.
//   studio             a soft top box and two strip lights in glass
//                      space, the studio rig of the glass demo.
//                      Display units, dimmed with the light at night.
//   toDisplay          the scene's own night grade and tone map, so
//                      HDR light lands in the same display space as
//                      the image.
// ============================================================

uniform float uExposure;
uniform float uUnder;    // 0 in air, 1 under water

/* Mean brightness of the underwater beams; used flat, so the glass
   shows no texture */
#define SHAFT_GLINT 1.45

vec3 filmicCurve(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 toDisplay(vec3 hdr) {
  return pow(filmicCurve(nightGrade(max(hdr, 0.0)) * uExposure), vec3(1.0 / 2.2));
}

vec3 seaBelowHorizon(vec3 d, float lod) {
  float c = clamp(-d.y, 0.02, 1.0);
  float F = fresnelDielectric(c, 1.0 / IOR);
  vec3 sky = sampleEnv(vec3(d.x, -d.y, d.z), lod + 1.0);
  vec3 tint = uScatter / (uAbsorb * 0.5 + uScatter);
  vec3 body = (uSunWaterColor * 0.04 * max(uSunWater.y, 0.0) + skyAmbient() * 0.12) * tint;
  return mix(body, sky, F);
}

vec3 underwaterView(vec3 d, float lod) {
  float depth = max(uSurfaceY - uCam.y, 0.0);
  vec3 col = waterInscatter(depth, d, 300.0, 1.0, skyAmbient());
  if (d.y > 0.55) {
    vec3 t = refract(d, vec3(0.0, -1.0, 0.0), IOR);
    if (dot(t, t) > 0.0) {
      vec3 sky = sampleEnv(normalize(t), lod) * exp(-(uAbsorb + uScatter) * depth / d.y);
      col += sky * smoothstep(0.62, 0.72, d.y);
    }
  }
  return col;
}

vec3 sceneRadiance(vec3 d, float lod) {
  vec3 above = d.y >= 0.0 ? sampleEnv(d, lod) : seaBelowHorizon(d, lod);
  if (uUnder <= 0.0) return above;
  return mix(above, underwaterView(d, lod), uUnder);
}

vec3 sceneRadianceFast(vec3 d) {
  vec3 above = sampleEnv(vec3(d.x, abs(d.y), d.z), 2.5) * (d.y < 0.0 ? 0.25 : 1.0);
  if (uUnder <= 0.0) return above;
  vec3 water = (skyAmbient() * 0.5 + uSunWaterColor * 0.03) * uScatter / (uAbsorb + uScatter);
  return mix(above, water, uUnder);
}

/* Gaussian lobe around a direction; c = cos(angle to the source).
   var0 is the source's own angular variance, blur2 the variance swept
   by one pixel of bevel. Energy is conserved as the lobe widens. */
float lobe(float c, float var0, float blur2) {
  float v = var0 + blur2;
  return exp(-(1.0 - c) / v) * sqrt(var0 / v);
}

vec3 bodyWithGlitter(vec3 d, float blur2, vec3 dir, vec3 col, float core, float coreVar, float halo, float haloVar) {
  float c = dot(d, dir);
  vec3 L = col * (core * lobe(c, coreVar, blur2) + halo * lobe(c, haloVar, blur2));
  if (dir.y > 0.0) {
    // Rough water smears the mirror image into a tall, narrow column.
    vec3 e = vec3(1.0, 0.45, 1.0);
    float cg = dot(normalize(d * e), normalize(vec3(dir.x, -dir.y, dir.z) * e));
    float glit = fresnelDielectric(max(dir.y, 0.02), 1.0 / IOR);
    L += col * glit * 3.0 * lobe(cg, 1.0 / 60.0, blur2);
  }
  return L;
}

vec3 glassSources(vec3 d, float blur2) {
  vec3 L = vec3(0.0);
  float covered = cloudShadow(uCam.xz);
  float air = 1.0 - uUnder;
  if (air > 0.001) {
    L += bodyWithGlitter(d, blur2, uSunDir, uSunDiscColor * air * covered, 1.6, 1.0 / 1500.0, 0.025, 1.0 / 30.0);
    if (max(uMoonDiscColor.r, max(uMoonDiscColor.g, uMoonDiscColor.b)) > 0.0) {
      L += bodyWithGlitter(d, blur2, uMoonDir, uMoonDiscColor * air * covered, 4.0, 1.0 / 2000.0, 0.2, 1.0 / 100.0);
    }
  }
  if (uUnder > 0.001) {
    float depth = max(uSurfaceY - uCam.y, 0.0);
    vec3 col = uSunWaterColor * exp(-daylightExtinction() * depth / max(uSunWater.y, 0.3))
             * SHAFT_GLINT * uUnder * covered;
    float c = dot(d, uSunWater);
    L += col * (lobe(c, 1.0 / 70.0, blur2) * 1.2 + lobe(c, 1.0 / 6.0, blur2) * 0.12);
  }
  return L;
}

/* A rectangular soft light centred on direction c (from the glass demo) */
float softPanel(vec3 d, vec3 c, vec2 size, float feather) {
  float k = dot(d, c);
  if (k < 0.05) return 0.0;
  vec3 u0 = abs(c.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 r = normalize(cross(u0, c));
  vec3 u = cross(c, r);
  vec2 q = abs(vec2(dot(d, r), dot(d, u)) / k) - size;
  return 1.0 - smoothstep(-feather, feather, max(q.x, q.y));
}

/* g: glass-space direction (x right, y up, z toward the viewer).
   Dimmed at night so the rims never outshine a moonlit scene. */
vec3 studio(vec3 g) {
  vec3 s = vec3(1.0) * 0.30 * softPanel(g, normalize(vec3(0.0, 1.0, 0.45)), vec2(0.9, 0.3), 0.1);
  s += vec3(0.5, 0.7, 1.0) * 0.12 * softPanel(g, normalize(vec3(-0.9, 0.15, 0.4)), vec2(0.1, 0.9), 0.04);
  s += vec3(1.0, 0.6, 0.3) * 0.10 * softPanel(g, normalize(vec3(0.8, -0.1, 0.6)), vec2(0.1, 0.8), 0.04);
  return s * mix(1.0, 0.35, uNightW);
}
