import { mulberry32 } from '../core/math.js';

const G = 9.81;

/**
 * Tile sizes in metres. The second is four times the third, so the caustic pass
 * can combine both on one repeating tile.
 */
export const LENGTHS = [331, 57, 14.25];

// Each cascade owns a separate wavenumber band, so no wave is counted twice.
const CUTS = [0, ((2 * Math.PI) / LENGTHS[1]) * 6, ((2 * Math.PI) / LENGTHS[2]) * 6, Infinity];

const LANCZOS = [
  676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012,
  9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** log of the gamma function, for x >= 0.5. */
function logGamma(x) {
  const z = x - 1;
  let sum = 0.99999999999980993;
  for (let i = 0; i < LANCZOS.length; i++) sum += LANCZOS[i] / (z + i + 1);
  const t = z + LANCZOS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

/** cos^2s(theta / 2), normalised so it integrates to one over the circle. */
function longuetHiggins(s, theta) {
  const norm = Math.exp(logGamma(s + 1) - logGamma(s + 0.5)) / (2 * Math.sqrt(Math.PI));
  return norm * Math.pow(Math.abs(Math.cos(theta / 2)), 2 * s);
}

function directionalSpread(omega, peak, theta, params) {
  const ratio = omega / peak;
  const shape = omega <= peak
    ? 6.97 * Math.pow(ratio, 4.06)
    : 9.77 * Math.pow(ratio, -2.33 - 1.45 * ((params.windSpeed * peak) / G - 1.17));
  const swell = 16 * Math.tanh(peak / omega) * params.swell * params.swell;
  const directed = longuetHiggins(shape + swell, theta);
  return directed * (1 - params.spread) + params.spread / (2 * Math.PI);
}

function tma(omega, peak, alpha, depth) {
  const sigma = omega <= peak ? 0.07 : 0.09;
  const r = Math.exp(-((omega - peak) ** 2) / (2 * sigma * sigma * peak * peak));
  const jonswap = ((alpha * G * G) / omega ** 5)
    * Math.exp(-1.25 * (peak / omega) ** 4)
    * Math.pow(3.3, r);
  const wh = Math.min(2, omega * Math.sqrt(depth / G));
  const attenuation = wh <= 1 ? 0.5 * wh * wh : 1 - 0.5 * (2 - wh) ** 2;
  return jonswap * attenuation;
}

/** Fixed Gaussian noise, so moving a slider reshapes the same sea. */
export function gaussianNoise(size) {
  const random = mulberry32(20417);
  const count = size * size * LENGTHS.length * 2;
  const noise = new Float32Array(count);
  for (let i = 0; i < count; i += 2) {
    const radius = Math.sqrt(-2 * Math.log(Math.max(1e-9, random())));
    const angle = 2 * Math.PI * random();
    noise[i] = radius * Math.cos(angle);
    noise[i + 1] = radius * Math.sin(angle);
  }
  return noise;
}

/**
 * Builds the initial spectrum atlas, 3N x N texels of (h0(k), conj(h0(-k))).
 * Also returns the significant wave height and mean square slope per cascade.
 */
export function buildSpectrum(size, noise, params) {
  const cascades = LENGTHS.length;
  const depth = params.waterDepth;
  const fetch = params.fetch * 1000;
  const alpha = 0.076 * Math.pow(params.windSpeed ** 2 / (fetch * G), 0.22);
  const peak = 22 * Math.cbrt((G * G) / (params.windSpeed * fetch));
  const heading = (params.windDirection * Math.PI) / 180;
  const windAngle = Math.atan2(-Math.cos(heading), Math.sin(heading));

  const data = new Float32Array(size * cascades * size * 4);
  const mss = [0, 0, 0];
  let variance = 0;
  const h0 = new Float32Array(size * size * 2);

  for (let c = 0; c < cascades; c++) {
    const dk = (2 * Math.PI) / LENGTHS[c];
    h0.fill(0);
    for (let n = 0; n < size; n++) {
      if (n === size / 2) continue;
      const kz = (n < size / 2 ? n : n - size) * dk;
      for (let m = 0; m < size; m++) {
        if (m === size / 2) continue;
        const kx = (m < size / 2 ? m : m - size) * dk;
        const k = Math.hypot(kx, kz);
        if (k < 1e-6 || k < CUTS[c] || k >= CUTS[c + 1]) continue;

        const a = k * depth;
        const b = Math.tanh(a);
        const omega = Math.sqrt(G * k * b);
        const groupSpeed = (0.5 * G * (b + a * (1 - b * b))) / omega;
        const theta = Math.atan2(kz, kx) - windAngle;
        const density = (tma(omega, peak, alpha, depth)
          * directionalSpread(omega, peak, theta, params)
          * groupSpeed) / k;
        const energy = density * Math.exp(-k * k * 1e-4) * dk * dk;
        if (!(energy > 0)) continue;

        variance += energy;
        mss[c] += energy * k * k;
        const amplitude = 0.5 * Math.sqrt(energy);
        const i = (n * size + m) * 2;
        const j = (c * size * size + n * size + m) * 2;
        h0[i] = noise[j] * amplitude;
        h0[i + 1] = noise[j + 1] * amplitude;
      }
    }
    for (let n = 0; n < size; n++) {
      for (let m = 0; m < size; m++) {
        const i = (n * size + m) * 2;
        const mirror = (((size - n) % size) * size + ((size - m) % size)) * 2;
        const out = (n * size * cascades + c * size + m) * 4;
        data[out] = h0[i];
        data[out + 1] = h0[i + 1];
        data[out + 2] = h0[mirror];
        data[out + 3] = -h0[mirror + 1];
      }
    }
  }
  return { data, mss, waveHeight: 4 * Math.sqrt(variance) };
}
