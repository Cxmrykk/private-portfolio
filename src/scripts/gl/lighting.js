/* ============================================================
   LIGHTING — sun, moon and the key light, once per frame
   The moon is treated exactly like a much fainter sun: the same
   moonlight value lights the atmosphere (shaders/atmosphere.frag)
   and, once the sun has set, the water and seabed as the key
   light. Sky and sea therefore stay in proportion, as they do by
   day: the sea reflects a moonlit sky and is darker than it, and
   the moon's glitter path is the brightest thing on the water.
   Moonlight follows the phase (full moon brightest, none at new
   moon), and the night itself is held at a fixed exposure rather
   than adapted up towards daylight.

     uSunDir         true sun direction (atmosphere, disc)
     uSunDiscColor   sunlight at sea level (disc, glass glints)
     uMoonDir        moon direction
     uMoonDiscColor  moonlight at sea level (glass glints, halo)
     uMoonVis        moon disc visibility: hidden until the night
                     palette takes over, as on the old site
     uNightW         night weight (stars, airglow, night grading)
     uLightDir       key light, kept just above the horizon
     uSunColor       key light colour (sun or moon)
     uSunWater       key light refracted into the water
     uSunWaterColor  key light just below the surface

   The key light changes hands at sunY = -0.05, where the sun's
   colour has already faded out and the moon's has not yet faded
   in, so nothing pops.
   ============================================================ */
import { clamp, lerp, normalize, smoothstep } from './core/math.js';

export const SUN_INTENSITY = 22;

/* Full-moon light, in the same units as the sun (a stylised ~1/24 of
   it: dark enough to read as night once exposure is fixed). */
export const MOON_INTENSITY = 0.9;
const MOON_TINT = [0.82, 0.89, 1.0];

/* Exposure: adapted by day (capped), held fixed at night */
const DAY_EXPOSURE_MAX = 1.12;
const NIGHT_EXPOSURE = 0.6;

const IOR = 1.333;

const GROUND = 6360;
const TOP = 6460;
const RAYLEIGH = [5.802e-3, 13.558e-3, 33.1e-3];
const MIE = 4.44e-3;
const OZONE = [0.65e-3, 1.881e-3, 0.085e-3];

/* Old palette (primary light colour per phase) */
const DAY_L = [1.00, 0.97, 0.90];
const SET_L = [1.00, 0.45, 0.15];
const NIG_L = [0.50, 0.70, 1.00];

/* Fraction of light from this elevation that reaches sea level, per channel */
function transmittance(sinElevation) {
  const start = GROUND + 0.01;
  const b = start * sinElevation;
  const distance = -b + Math.sqrt(b * b - start * start + TOP * TOP);
  const steps = 48;
  let rayleigh = 0;
  let mie = 0;
  let ozone = 0;
  let previous = 0;
  for (let i = 1; i <= steps; i++) {
    const t = distance * (i / steps) ** 2;
    const mid = (t + previous) / 2;
    const ds = t - previous;
    previous = t;
    const height = Math.max(0, Math.sqrt(start * start + mid * mid + 2 * mid * b) - GROUND);
    rayleigh += Math.exp(-height / 8) * ds;
    mie += Math.exp(-height / 1.2) * ds;
    ozone += Math.max(0, 1 - Math.abs(height - 25) / 15) * ds;
  }
  return [0, 1, 2].map((c) => Math.exp(-(RAYLEIGH[c] * rayleigh + MIE * mie + OZONE[c] * ozone)));
}

function fresnelIntoWater(cosine) {
  const sinT2 = (1 - cosine * cosine) / (IOR * IOR);
  const cosT = Math.sqrt(1 - sinT2);
  const rs = (cosine - IOR * cosT) / (cosine + IOR * cosT);
  const rp = (IOR * cosine - cosT) / (IOR * cosine + cosT);
  return (rs * rs + rp * rp) / 2;
}

const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/* The old site's day / sunset / night weights. out = [dayW, sunsetW, nightW] */
export function phaseWeights(sunY, out = [0, 0, 0]) {
  const dayW = smoothstep(0.15, 0.60, sunY);
  const nightW = 1.0 - smoothstep(-0.30, 0.0, sunY);
  out[0] = dayW;
  out[1] = Math.max(0.0, 1.0 - (dayW + nightW));
  out[2] = nightW;
  return out;
}

export function createLighting() {
  return {
    uniforms: {
      uSunDir: [0, 1, 0], uMoonDir: [0, -1, 0],
      uSunDiscColor: [0, 0, 0], uMoonDiscColor: [0, 0, 0],
      uMoonVis: 0, uNightW: 0,
      uLightDir: [0, 1, 0], uSunColor: [0, 0, 0],
      uSunWater: [0, 1, 0], uSunWaterColor: [0, 0, 0],
    },
    moonLight: [0, 0, 0],
    exposure: 0.4,
    phase: [1, 0, 0],
    envLight: 1,
    primaryCol: [1, 1, 1],
  };
}

export function updateLighting(L, sunDir, moonDir, moonPhase, clouds) {
  const sunY = sunDir[1];
  const moonY = moonDir[1];

  /* ---- sun ---- */
  const sunFade = smoothstep(-0.035, 0.03, sunY);
  const sunColor = transmittance(Math.max(0, sunY)).map((t) => t * SUN_INTENSITY * sunFade);

  /* ---- moon: one light for the sky and the sea ---- */
  const illum = (1 - Math.cos(2 * Math.PI * moonPhase)) / 2;   // lit fraction, 1 at full moon
  const moonStrength = MOON_INTENSITY * Math.pow(illum, 1.3);   // brighter near full (opposition)
  const moonLight = MOON_TINT.map((t) => t * moonStrength);     // what the atmosphere scatters

  const moonUp = smoothstep(-0.03, 0.08, moonY);
  const moonKeyFade = 1 - smoothstep(-0.15, -0.05, sunY);       // 0 at the hand-over, 1 by -0.15
  const moonT = transmittance(Math.max(0, moonY));
  const moonColor = moonLight.map((v, i) => v * moonT[i] * moonUp * moonKeyFade);

  /* The disc keeps the old site's behaviour: hidden until the sky is dark */
  const moonVis = 1 - smoothstep(-0.25, -0.12, sunY);

  /* ---- key light ---- */
  const useMoon = sunY < -0.05;
  const keyDir = useMoon ? moonDir : sunDir;
  const keyColor = useMoon ? moonColor : sunColor;

  const light = normalize([keyDir[0], Math.max(0.06, keyDir[1]), keyDir[2]]);
  const cosT = Math.sqrt(1 - (1 - light[1] * light[1]) / (IOR * IOR));
  const water = normalize([light[0] / IOR, cosT, light[2] / IOR]);
  const entering = ((1 - fresnelIntoWater(light[1])) * light[1]) / water[1];
  const waterColor = keyColor.map((v) => v * entering);

  /* ---- old palette values for the glass and bubbles ---- */
  phaseWeights(sunY, L.phase);
  for (let i = 0; i < 3; i++) {
    L.primaryCol[i] = DAY_L[i] * L.phase[0] + SET_L[i] * L.phase[1] + NIG_L[i] * L.phase[2];
  }
  L.envLight = lerp(0.15, 1.0, smoothstep(-0.1, 0.2, sunY));

  /* ---- exposure: adapted by day, eased to a fixed night value ---- */
  const skyGlow = 1.6 * smoothstep(-0.18, 0.1, sunY);
  const illumination = luminance(sunColor) * Math.max(0.06, sunY) * (1 - 0.5 * clouds ** 2) + skyGlow;
  const dayExposure = Math.min(0.35 * clamp(Math.pow(12 / (illumination + 0.5), 0.4), 0.9, 3.2), DAY_EXPOSURE_MAX);
  L.exposure = lerp(dayExposure, NIGHT_EXPOSURE, L.phase[2]);

  const u = L.uniforms;
  u.uSunDir = [sunDir[0], sunDir[1], sunDir[2]];
  u.uMoonDir = [moonDir[0], moonDir[1], moonDir[2]];
  u.uSunDiscColor = sunColor;
  u.uMoonDiscColor = moonColor;
  u.uMoonVis = moonVis;
  u.uNightW = L.phase[2];
  u.uLightDir = light;
  u.uSunColor = keyColor;
  u.uSunWater = water;
  u.uSunWaterColor = waterColor;
  L.moonLight = moonLight;
  return L;
}

/* Absorption and scattering per metre, from open ocean to coastal water */
export function waterOptics(turbidity) {
  const mix = (a, b) => a.map((v, i) => lerp(v, b[i], turbidity));
  return {
    uAbsorb: mix([0.33, 0.058, 0.028], [0.42, 0.11, 0.17]),
    uScatter: mix([0.01, 0.014, 0.017], [0.05, 0.075, 0.055]),
  };
}
