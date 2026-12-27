#include <env>
#include <clouds>

// The sky: the atmosphere (lit by the sun and the moon, see
// atmosphere.frag), a faint airglow, the old site's stylised moon,
// stars, and the drifting cloud layer over all of them.
//
// By moonlight the atmosphere itself turns a deep blue, brightest
// around the moon and along the horizon; stars fade where the sky is
// bright, so a full moon washes out the faint ones near it.

// Stylised moon from the old site: a glossy, glowing orb ~3.6 degrees
// across, lit from the sun's direction so it shows its phase.
const float MOON_COS = 0.998;
const float MOON_CULL = 0.98;

const float STAR_SCALE = 220.0;
const float STAR_DENSITY = 0.035;

// Faint airglow: what is left on a moonless night.
const vec3 NIGHT_GLOW = vec3(0.0008, 0.0012, 0.0022);

// One star per occupied cell of a 3D grid around the camera.
vec3 starField(vec3 d, float pixelAngle) {
  vec3 p = d * STAR_SCALE;
  ivec3 c = ivec3(floor(p));
  float h = ihash3(c);
  if (h > STAR_DENSITY) return vec3(0.0);
  float rank = h / STAR_DENSITY;
  vec3 jitter = vec3(ihash3(c + ivec3(17, 0, 0)), ihash3(c + ivec3(0, 29, 0)), ihash3(c + ivec3(0, 0, 41)));
  vec3 star = normalize(vec3(c) + 0.2 + jitter * 0.6);
  float dist = length(d - star);
  float size = max(pixelAngle * 0.7, 0.0006);
  float mag = 0.15 + 2.2 * pow(1.0 - rank, 4.0);
  float twinkle = 0.75 + 0.25 * sin(uTime * (1.7 + 4.0 * rank) + rank * 61.0);
  vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.75), ihash3(c + ivec3(5, 7, 11)));
  float energy = sq(0.0006 / size);
  return tint * mag * twinkle * energy * exp(-dist * dist / (size * size));
}

// Moonlight strength relative to a full moon, from the key colour
float moonBrightness() {
  return min(1.0, luminance(uMoonDiscColor) * 1.4);
}

// A soft glow hugging the disc (the atmosphere supplies the wide halo)
vec3 moonHalo(vec3 d) {
  if (uMoonVis <= 0.0) return vec3(0.0);
  float glow = pow(max(dot(d, uMoonDir), 0.0), 900.0);
  return vec3(0.55, 0.7, 1.0) * glow * 0.25 * uMoonVis * moonBrightness();
}

// rgb: moon surface, a: coverage
vec4 moonDisc(vec3 d, vec3 sky) {
  float md = dot(d, uMoonDir);
  if (uMoonVis <= 0.0 || md < MOON_CULL) return vec4(0.0);

  float mask = smoothstep(MOON_COS - 0.0003, MOON_COS + 0.0003, md);

  // Reconstruct the moon's surface normal for smooth shading.
  vec3 delta = d - uMoonDir * md;
  float maxDelta = sqrt(max(0.0, 1.0 - MOON_COS * MOON_COS));
  vec3 normDelta = delta / max(maxDelta, 0.0001);
  float nz = sqrt(max(0.0, 1.0 - dot(normDelta, normDelta)));
  vec3 normal = normalize(normDelta + uMoonDir * nz);

  float diffuse = smoothstep(-0.08, 0.35, dot(normal, uSunDir));
  float fresnel = pow(1.0 - max(dot(normal, -d), 0.0), 3.0);

  vec3 lit = vec3(0.95, 0.97, 1.0) * 1.6 + vec3(0.35, 0.5, 0.7) * pow(diffuse, 2.0);
  vec3 dark = sky * 0.8 + vec3(0.002, 0.004, 0.008);   // earthshine, barely
  vec3 surface = mix(dark, lit, diffuse);
  surface += vec3(0.5, 0.75, 1.0) * fresnel * diffuse * 0.6;
  return vec4(surface, mask * uMoonVis);
}

// Radiance from the sky. direct > 0 adds the sun disc, the moon disc and
// the stars (the water adds its own sun; the environment map leaves them out).
// Clouds are drawn over all of them, so they hide the sun and the moon.
vec3 skyColor(vec3 d, float direct, float pixelAngle) {
  d = normalize(vec3(d.x, max(d.y, 0.0), d.z));
  vec3 sky = textureLod(uAtmo, envUV(d), 0.0).rgb;
  sky += NIGHT_GLOW * uNightW;
  sky += moonHalo(d);

  if (direct > 0.0) {
    vec4 moon = moonDisc(d, sky);
    // Stars fade where the sky is bright (near the moon, under a full moon).
    float washout = 1.0 - smoothstep(0.004, 0.05, luminance(sky));
    float starMask = uNightW * smoothstep(0.0, 0.1, d.y) * (1.0 - moon.a) * washout;
    if (starMask > 0.0) sky += starField(d, pixelAngle) * starMask;
    sky = mix(sky, moon.rgb, moon.a);
  }

  vec2 p = d.xz / (d.y + 0.09) * 1.9 + uCloudDrift;
  float density = cloudDensity(p);
  float towardLight = cloudDensity(p + uLightDir.xz * 0.16);
  float alpha = density * smoothstep(0.0, 0.16, d.y);

  // Clouds are lit by the key light (sun, or moon at night) on top and
  // by the sky below, so moonlit clouds get silver tops and dark bellies.
  vec3 zenith = textureLod(uAtmo, envUV(normalize(vec3(0.05, 1.0, 0.05))), 0.0).rgb + NIGHT_GLOW * uNightW;
  float facing = max(dot(d, uLightDir), 0.0);
  float lit = exp(-towardLight * 1.5 - density * 0.5);
  vec3 cloud = uSunColor * lit * (0.1 + 0.16 * pow(facing, 10.0)) + zenith * 0.75 + sky * 0.2;
  cloud *= mix(1.0, 0.62, uCloudCover * density);

  vec3 color = mix(sky, cloud, alpha * 0.94);
  if (direct > 0.0) {
    float offset = length(d - uSunDir);
    float disc = 1.0 - smoothstep(0.0062, 0.0078, offset);
    color += uSunDiscColor * disc * 14.0 * (1.0 - alpha);
  }
  return color;
}
