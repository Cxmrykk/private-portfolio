#include <env>
#include <water-optics>
#include <clouds>

in vec3 vWorld;
in vec2 vRest;
out vec4 outColor;

uniform sampler2D uScene; // opaque scene, alpha = distance from the camera

// Ceiling and gain of the sun's (or moon's) glitter on the waves: a
// bright path that still leaves the water readable around it.
#define GLITTER_MAX  3.0
#define GLITTER_GAIN 0.6

// Mean sand colour, matches SAND_TARGET in seabed.frag.
const vec3 SAND_MEAN = vec3(0.66, 0.62, 0.50);

struct Surface {
  vec3 normal;
  float foam;
  float slopeVariance; // variance of waves too small to resolve at this distance
};

Surface readSurface(float dist) {
  vec2 dx = dFdx(vRest);
  vec2 dy = dFdy(vRest);
  float major = max(length(dx), length(dy));
  float minor = min(length(dx), length(dy));
  float footprint = max(minor, major / 8.0); // matches 8x anisotropic filtering

  vec2 slope = vec2(0.0);
  vec2 stretch = vec2(0.0);
  float shear = 0.0;
  float foam = 0.0;
  float lost = 0.0;
  for (int i = 0; i < 3; i++) {
    float size = uLengths[i];
    vec3 uvw = vec3(vRest / size, float(i));
    vec4 g = texture(uDeriv, uvw);
    slope += g.xy;
    stretch += g.zw;
    shear += texture(uDisp, uvw).w;
    foam += texture(uFoam, uvw).r * (i == 2 ? 0.6 : 1.0);
    float lod = max(0.0, log2(max(footprint * uFftN / size, 1e-6)));
    lost += uMss[i] * (1.0 - exp(-lod * 0.5));
  }

  // Gusts roughen patches of water, which also hides tiling from high up.
  float gust = texture(uNoise, vRest * 0.00083).r * 0.6 + texture(uNoise, vRest * 0.0031).a * 0.4;
  slope *= mix(0.72, 1.22, gust);
  lost *= mix(0.55, 1.4, gust);

  vec3 tx = vec3(1.0 + stretch.x, slope.x, shear);
  vec3 tz = vec3(shear, slope.y, 1.0 + stretch.y);
  vec3 n = cross(tz, tx);
  if (n.y < 0.02) n = vec3(-slope.x, 1.0, -slope.y); // folded crest

  // Break the foam coverage into streaks and bubbles.
  vec2 web = vRest + slope * 0.4;
  float pattern = texture(uNoise, web * 0.085).b * 0.55
                + texture(uNoise, web * 0.31 + 0.2).b * 0.3
                + texture(uNoise, web * 0.9).g * 0.25;
  foam = saturate(foam);
  float detailed = smoothstep(0.0, 0.4, foam * 1.35 - (1.0 - pattern) * 0.8);
  float far = smoothstep(60.0, 500.0, dist);
  foam = mix(detailed, foam * 0.55, far);

  return Surface(normalize(n), foam, uBaseMss + lost);
}

// Beckmann-averaged Fresnel fit: rough water reflects less at grazing angles.
float roughFresnel(float nv, float sigma) {
  return 0.02 + 0.98 * pow(1.0 - nv, 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));
}

vec3 sunGlitter(vec3 N, vec3 V, float nv, float a2) {
  vec3 H = normalize(V + uLightDir);
  float nh = saturate(dot(N, H));
  float nl = saturate(dot(N, uLightDir));
  float q = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * q * q);
  float visibility = 0.5 / max(mix(2.0 * nl * nv, nl + nv, sqrt(a2)), 1e-3);
  float F = 0.02 + 0.98 * pow(1.0 - saturate(dot(V, H)), 5.0);
  return uSunColor * min(D * visibility * F * nl, GLITTER_MAX) * GLITTER_GAIN;
}

// The seabed as it looks on average, lit like shadeDiffuse in lighting.glsl.
vec3 averageSeabed(float shadow, vec3 ambient) {
  vec3 K = daylightExtinction();
  vec3 beam = uSunWaterColor * shadow * uSunWater.y * exp(-K * uWaterDepth / uSunWater.y) / PI;
  vec3 diffuse = (ambient * 0.8 + uSunWaterColor * 0.035) * exp(-K * 1.2 * uWaterDepth);
  return SAND_MEAN * (beam + diffuse);
}

vec3 shadeAbove(Surface s, vec3 V, float dist, vec3 ambient) {
  vec3 N = s.normal;
  float nv = dot(N, V);
  if (nv < 0.02) {
    N = normalize(N + V * (0.03 - nv));
    nv = max(dot(N, V), 0.02);
  }
  float a2 = clamp(s.slopeVariance, 0.0008, 0.2);
  float sigma = sqrt(a2);
  float F = roughFresnel(nv, sigma);
  float shadow = cloudShadow(vWorld.xz);

  // Reflection
  vec3 R = reflect(-V, N);
  float occlusion = mix(0.45, 1.0, smoothstep(-0.35, 0.08, R.y));
  R = normalize(vec3(R.x, abs(R.y) + sigma * 0.35 * (1.0 - nv), R.z));
  float lod = clamp(log2(1.0 + sigma * 160.0) - 0.5, 0.0, 5.0);
  vec3 reflected = sampleEnv(R, lod) * occlusion;

  // Refraction: look up the opaque scene behind the surface, shifted by the slope.
  vec2 uv = gl_FragCoord.xy * uInvRes;
  vec4 behind = texture(uScene, uv);
  float thickness = max(behind.a - dist, 0.0);
  vec2 shift = (mat3(uView) * vec3(N.x, 0.0, N.z)).xy * min(thickness, 6.0) * 0.12 / (1.0 + dist * 0.1);
  vec2 bentUV = clamp(uv + shift, vec2(0.001), vec2(0.999));
  vec4 bent = texture(uScene, bentUV);
  if (bent.a < dist) { // do not smear things in front of the water
    bent = behind;
    bentUV = uv;
  }
  vec3 T = refract(-V, N, 1.0 / IOR);

  // That lookup follows the straight line of sight, which near eye level
  // crosses the far edge of the seabed and would draw a horizon line inside
  // the wave. The refracted ray really heads down into the water, so towards
  // the horizon the lookup gives way to an average seabed below this point.
  vec3 seen = cameraRay(bentUV);
  float trust = smoothstep(0.04, 0.16, min(V.y, -seen.y)) * (1.0 - step(50000.0, bent.a));
  float seenDrop = max(vWorld.y - (uCam.y + seen.y * bent.a), 0.0);
  float openDrop = max(vWorld.y + uWaterDepth, 0.5);
  float path = min(mix(openDrop, seenDrop, trust) / max(-T.y, 0.05), 1000.0);
  vec3 ground = mix(averageSeabed(shadow, ambient), bent.rgb, trust);
  vec3 body = ground * exp(-(uAbsorb + uScatter) * path)
            + waterInscatter(0.0, T, path, shadow, ambient);

  // Light passing through thin crests towards the viewer.
  vec3 tint = uScatter / (uAbsorb * 0.5 + uScatter);
  float crest = saturate(vWorld.y / max(uWaveHeight, 0.4) + 0.35);
  float through = pow(saturate(dot(uLightDir, -V)), 4.0) * pow(0.5 - 0.5 * dot(uLightDir, N), 3.0);
  body += uSunWaterColor * tint * crest * (through * 0.9 * shadow + 0.012 * nv * nv);

  vec3 color = mix(body, reflected, F) + sunGlitter(N, V, nv, a2) * shadow;

  float nl = saturate(dot(normalize(mix(N, vec3(0.0, 1.0, 0.0), 0.4)), uLightDir));
  vec3 foamColor = 0.82 * (uSunColor * nl * shadow / PI + ambient);
  color = mix(color, foamColor, s.foam * 0.92);

  // Haze, reaching the horizon colour before the mesh ends.
  vec3 horizon = sampleEnv(normalize(vec3(-V.x, 0.015, -V.z)), 1.0);
  float haze = 1.0 - exp(-pow(dist / 8500.0, 1.5));
  return mix(color, horizon, haze);
}

vec3 shadeBelow(Surface s, vec3 V, float dist, vec3 ambient) {
  vec3 N = -s.normal;
  float nv = dot(N, V);
  if (nv < 0.02) {
    N = normalize(N + V * (0.03 - nv));
    nv = max(dot(N, V), 0.02);
  }
  float F = fresnelDielectric(nv, IOR);
  float shadow = cloudShadow(vWorld.xz);
  vec3 foamGlow = (uSunWaterColor * 0.12 * shadow + ambient * 0.4) * vec3(0.75, 0.95, 1.0);

  // Snell's window: the whole sky squeezed into a cone overhead. Only the
  // sky map is used: everything in the opaque scene (seabed, fish) is under
  // water, so it can never be seen through the surface from below.
  vec3 window = vec3(0.0);
  if (F < 1.0) {
    vec3 T = refract(-V, N, IOR);
    // Rays leaving downwards meet the next waves: darker, with no hard edge.
    float open = mix(0.55, 1.0, smoothstep(-0.35, 0.05, T.y));
    T = normalize(vec3(T.x, max(T.y, 0.0), T.z));
    window = sampleEnv(T, 0.5) * open;
    float offset = length(T - uLightDir);
    window += uSunColor * shadow * (exp(-offset * offset / 0.0016) * 9.0 + exp(-offset * offset / 0.03) * 0.35);
  }

  // Total internal reflection: the water column and an average seabed.
  vec3 R = reflect(-V, N);
  R = normalize(vec3(R.x, min(R.y, -0.04), R.z));
  float path = min(uWaterDepth / -R.y, 400.0);
  vec3 K = daylightExtinction();
  vec3 floorLight = uSunWaterColor * shadow * uSunWater.y * exp(-K * uWaterDepth / uSunWater.y) / PI
                  + ambient * 0.7 * exp(-K * 1.2 * uWaterDepth);
  vec3 mirrored = waterInscatter(0.0, R, path, shadow, ambient)
                + vec3(0.42, 0.36, 0.26) * floorLight * exp(-(uAbsorb + uScatter) * path);

  vec3 color = mix(window, mirrored, F);
  return mix(color, foamGlow, s.foam * 0.8); // the composite pass adds the fog
}

void main() {
  vec3 toCamera = uCam - vWorld;
  float dist = length(toCamera);
  vec3 V = toCamera / dist;
  Surface s = readSurface(dist);
  vec3 ambient = skyAmbient();

  // Facing is unreliable on folded crests, so use it only close to the surface.
  bool below = uSide < -0.5 || (uSide < 0.5 && !gl_FrontFacing);
  vec3 color = below ? shadeBelow(s, V, dist, ambient) : shadeAbove(s, V, dist, ambient);
  outColor = vec4(max(color, vec3(0.0)), dist);
}
