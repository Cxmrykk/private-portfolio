#include <env>

// Single scattering with Rayleigh, Mie and ozone, lit by the sun and
// by the moon. Distances are in kilometres. The coefficients match
// gl/lighting.js.
in vec2 vUV;
uniform float uSunIntensity;
uniform vec3 uMoonLight;   // moon intensity per channel, 0 while it is hidden
out vec4 outColor;

const float GROUND = 6360.0;
const float TOP = 6460.0;
const vec3 RAYLEIGH = vec3(5.802e-3, 13.558e-3, 33.1e-3);
const float MIE_SCATTER = 3.996e-3;
const float MIE_EXTINCTION = 4.44e-3;
const vec3 OZONE = vec3(0.65e-3, 1.881e-3, 0.085e-3);

vec3 densities(float h) {
  return vec3(exp(-h / 8.0), exp(-h / 1.2), max(0.0, 1.0 - abs(h - 25.0) / 15.0));
}

vec3 extinction(vec3 depth) {
  return RAYLEIGH * depth.x + MIE_EXTINCTION * depth.y + OZONE * depth.z;
}

float exitDistance(vec3 o, vec3 d) {
  float b = dot(o, d);
  return -b + sqrt(max(0.0, b * b - dot(o, o) + TOP * TOP));
}

vec3 lightTransmittance(vec3 p, vec3 L) {
  float b = dot(p, L);
  float closest = sqrt(max(0.0, dot(p, p) - b * b));
  // Soft planet shadow, so twilight fades instead of cutting off.
  float shadow = b < 0.0 ? smoothstep(GROUND - 12.0, GROUND + 6.0, closest) : 1.0;
  if (shadow <= 0.0) return vec3(0.0);
  const int STEPS = 10;
  float ds = exitDistance(p, L) / float(STEPS);
  vec3 depth = vec3(0.0);
  for (int i = 0; i < STEPS; i++) {
    vec3 q = p + L * ds * (float(i) + 0.5);
    depth += densities(max(0.0, length(q) - GROUND)) * ds;
  }
  return exp(-extinction(depth)) * shadow;
}

float rayleighPhase(float c) {
  return 3.0 / (16.0 * PI) * (1.0 + c * c);
}

float miePhase(float c) {
  const float g = 0.78;
  return 3.0 / (8.0 * PI) * ((1.0 - g * g) * (1.0 + c * c))
       / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * c, 1.5));
}

void main() {
  vec3 d = envDirection(vUV);
  d = normalize(vec3(d.x, max(d.y, 0.0008), d.z));
  vec3 origin = vec3(0.0, GROUND + 0.02, 0.0);
  float range = exitDistance(origin, d);

  float cs = dot(d, uSunDir);
  float cm = dot(d, uMoonDir);
  float rS = rayleighPhase(cs), mS = miePhase(cs);
  float rM = rayleighPhase(cm), mM = miePhase(cm);
  bool moonLit = max(uMoonLight.r, max(uMoonLight.g, uMoonLight.b)) > 0.0;
  float sunMultiple = smoothstep(-0.12, 0.25, uSunDir.y);
  float moonMultiple = smoothstep(-0.12, 0.25, uMoonDir.y);

  const int STEPS = 32;
  vec3 depth = vec3(0.0);
  vec3 light = vec3(0.0);
  float previous = 0.0;
  for (int i = 1; i <= STEPS; i++) {
    float f = float(i) / float(STEPS);
    float t = range * f * f;
    float ds = t - previous;
    vec3 p = origin + d * 0.5 * (t + previous);
    previous = t;
    vec3 rho = densities(max(0.0, length(p) - GROUND));
    vec3 view = exp(-extinction(depth + rho * ds * 0.5));
    depth += rho * ds;

    vec3 rayleigh = RAYLEIGH * rho.x;
    float mie = MIE_SCATTER * rho.y;
    // Small isotropic term in place of higher scattering orders.
    vec3 multiple = (rayleigh + mie) * 0.022;

    vec3 sunL = (lightTransmittance(p, uSunDir) * (rayleigh * rS + mie * mS) + multiple * sunMultiple)
              * uSunIntensity;
    vec3 moonL = vec3(0.0);
    if (moonLit) {
      moonL = (lightTransmittance(p, uMoonDir) * (rayleigh * rM + mie * mM) + multiple * moonMultiple)
            * uMoonLight;
    }
    light += view * (sunL + moonL) * ds;
  }
  outColor = vec4(light, 1.0);
}
