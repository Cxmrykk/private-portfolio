/* ============================================================
   ATMOSPHERE — the clear sky, computed on the CPU
   Single scattering with Rayleigh, Mie and ozone, lit by the sun
   and by the moon. The result is a latitude-longitude map (the
   mapping of envUV() in shaders/env.glsl) in half floats, which
   both renderers upload as uAtmo.

   Why not a shader: the maths subtracts planet-sized numbers, and
   the result must not depend on how a GPU rounds them. Here it
   runs in float64, so every device gets the same sky.

   Kept cheap enough to run whenever the sun or moon moves:
     - light reaching a point depends only on its height and the
       light's elevation there: one table, built once
     - along one row of the map (one elevation) the integral
       depends only on the azimuth to the light, and smoothly: it
       is solved at AZIMUTH_SAMPLES points and interpolated. The
       phase functions are evaluated per texel.

   Distances are in kilometres. The coefficients match lighting.js.
   ============================================================ */
import { smoothstep } from './core/math.js';
import { SUN_INTENSITY } from './lighting.js';

export const SKY_WIDTH = 128;
export const SKY_HEIGHT = 128;

const GROUND = 6360;
const TOP = 6460;
const ORIGIN = GROUND + 0.02;
const RAYLEIGH = [5.802e-3, 13.558e-3, 33.1e-3];
const MIE_SCATTER = 3.996e-3;
const MIE_EXTINCTION = 4.44e-3;
const OZONE = [0.65e-3, 1.881e-3, 0.085e-3];
const MIE_G = 0.78;

/* Small isotropic term in place of higher scattering orders */
const MULTIPLE = 0.022;

const VIEW_STEPS = 32;
const LIGHT_STEPS = 10;
const AZIMUTH_SAMPLES = 33;

/* Transmittance table: height x sine of the light's elevation, both
   spaced quadratically. Below MU_MIN every point is in shadow. */
const TABLE_H = 32;
const TABLE_MU = 192;
const MU_MIN = -0.2;

const HALF_ONE = 0x3c00;
const HALF_MAX = 0x7bff;

const ozoneDensity = (h) => Math.max(0, 1 - Math.abs(h - 25) / 15);

function exitDistance(radius, mu){
  const b = radius * mu;
  return -b + Math.sqrt(Math.max(0, b * b - radius * radius + TOP * TOP));
}

/* ---------- light transmittance ---------- */
function buildTable(){
  const table = new Float32Array(TABLE_H * TABLE_MU * 3);

  for (let i = 0; i < TABLE_H; i++){
    const radius = GROUND + (TOP - GROUND) * (i / (TABLE_H - 1)) ** 2;

    for (let j = 0; j < TABLE_MU; j++){
      const mu = MU_MIN + (1 - MU_MIN) * (j / (TABLE_MU - 1)) ** 2;

      /* Soft planet shadow, so twilight fades instead of cutting off */
      const closest = radius * Math.sqrt(Math.max(0, 1 - mu * mu));
      const shadow = mu < 0 ? smoothstep(GROUND - 12, GROUND + 6, closest) : 1;
      if (shadow <= 0) continue;

      const ds = exitDistance(radius, mu) / LIGHT_STEPS;
      let rayleigh = 0, mie = 0, ozone = 0;
      for (let k = 0; k < LIGHT_STEPS; k++){
        const s = ds * (k + 0.5);
        const r = Math.sqrt(radius * radius + s * s + 2 * s * radius * mu);
        const h = Math.max(0, r - GROUND);
        rayleigh += Math.exp(-h / 8) * ds;
        mie += Math.exp(-h / 1.2) * ds;
        ozone += ozoneDensity(h) * ds;
      }

      const o = (i * TABLE_MU + j) * 3;
      for (let c = 0; c < 3; c++){
        table[o + c] = shadow
          * Math.exp(-(RAYLEIGH[c] * rayleigh + MIE_EXTINCTION * mie + OZONE[c] * ozone));
      }
    }
  }
  return table;
}

/* ---------- phase functions ---------- */
function rayleighPhase(c){
  return 3 / (16 * Math.PI) * (1 + c * c);
}

function miePhase(c){
  const g2 = MIE_G * MIE_G;
  const d = 1 + g2 - 2 * MIE_G * c;
  return 3 / (8 * Math.PI) * ((1 - g2) * (1 + c * c)) / ((2 + g2) * d * Math.sqrt(d));
}

/* ---------- half floats ---------- */
const floatView = new Float32Array(1);
const bitsView = new Uint32Array(floatView.buffer);

/* For values >= 0 */
function toHalf(v){
  if (!(v > 0)) return 0;
  if (v >= 65504) return HALF_MAX;
  if (v < 6.103515625e-5) return Math.round(v * 16777216);   // subnormal
  floatView[0] = v;
  return ((bitsView[0] + 0x1000) >>> 13) - (112 << 10);
}

export class Atmosphere {
  constructor(){
    this.table = buildTable();

    /* RGBA half floats, bottom row first */
    this.data = new Uint16Array(SKY_WIDTH * SKY_HEIGHT * 4);

    /* One row of the map */
    this.row = new Float64Array(SKY_WIDTH * 3);
    this.radius = new Float64Array(VIEW_STEPS);
    this.distance = new Float64Array(VIEW_STEPS);
    this.tableRow = new Float64Array(VIEW_STEPS);
    this.rayleigh = new Float64Array(VIEW_STEPS * 3);   // scattering weights per step
    this.mie = new Float64Array(VIEW_STEPS * 3);
    this.multiple = [0, 0, 0];
    this.lit = new Float64Array(AZIMUTH_SAMPLES * 6);   // Rayleigh rgb, Mie rgb
  }

  /* sunDir, moonDir: unit vectors. moonLight: moon intensity per channel.
     Returns the map (the same array every time). */
  update(sunDir, moonDir, moonLight){
    const lights = [
      { dir: sunDir, color: [SUN_INTENSITY, SUN_INTENSITY, SUN_INTENSITY] },
      { dir: moonDir, color: moonLight }
    ].filter((l) => Math.max(l.color[0], l.color[1], l.color[2]) > 0);

    const half = SKY_HEIGHT / 2;
    for (let j = half; j < SKY_HEIGHT; j++){
      const v = 2 * (j + 0.5) / SKY_HEIGHT - 1;
      const y = Math.max(Math.sin(v * v * 0.5 * Math.PI), 0.0008);
      const across = Math.sqrt(1 - y * y);

      this.row.fill(0);
      this.marchView(y);
      for (const light of lights) this.addLight(light, y, across);
      this.writeRow(j);
    }

    /* Below the horizon the map repeats the horizon */
    const stride = SKY_WIDTH * 4;
    for (let j = 0; j < half; j++){
      this.data.copyWithin(j * stride, half * stride, (half + 1) * stride);
    }
    return this.data;
  }

  /* Everything along a view ray that does not depend on the light */
  marchView(y){
    const { radius, distance, tableRow, rayleigh, mie, multiple } = this;
    const range = exitDistance(ORIGIN, y);
    let depthR = 0, depthM = 0, depthO = 0;
    let previous = 0;
    multiple[0] = multiple[1] = multiple[2] = 0;

    for (let k = 0; k < VIEW_STEPS; k++){
      const f = (k + 1) / VIEW_STEPS;
      const t = range * f * f;
      const ds = t - previous;
      const mid = 0.5 * (t + previous);
      previous = t;

      const r = Math.sqrt(ORIGIN * ORIGIN + mid * mid + 2 * mid * ORIGIN * y);
      const h = Math.max(0, r - GROUND);
      const rhoR = Math.exp(-h / 8);
      const rhoM = Math.exp(-h / 1.2);
      const rhoO = ozoneDensity(h);

      radius[k] = r;
      distance[k] = mid;
      tableRow[k] = Math.sqrt(Math.min(1, h / (TOP - GROUND))) * (TABLE_H - 1);

      const midR = depthR + rhoR * ds * 0.5;
      const midM = depthM + rhoM * ds * 0.5;
      const midO = depthO + rhoO * ds * 0.5;
      depthR += rhoR * ds;
      depthM += rhoM * ds;
      depthO += rhoO * ds;

      for (let c = 0; c < 3; c++){
        const view = Math.exp(-(RAYLEIGH[c] * midR + MIE_EXTINCTION * midM + OZONE[c] * midO)) * ds;
        const wr = view * RAYLEIGH[c] * rhoR;
        const wm = view * MIE_SCATTER * rhoM;
        rayleigh[k * 3 + c] = wr;
        mie[k * 3 + c] = wm;
        multiple[c] += (wr + wm) * MULTIPLE;
      }
    }
  }

  /* Adds one light's scattering to the current row */
  addLight({ dir, color }, y, across){
    const { row, lit, multiple } = this;
    const flat = Math.hypot(dir[0], dir[2]);
    const azimuth = Math.atan2(dir[2], dir[0]);
    const multipleFade = smoothstep(-0.12, 0.25, dir[1]);

    for (let q = 0; q < AZIMUTH_SAMPLES; q++){
      const facing = -1 + 2 * q / (AZIMUTH_SAMPLES - 1);
      this.integrate(q * 6, dir[1], y * dir[1] + across * flat * facing);
    }

    for (let i = 0; i < SKY_WIDTH; i++){
      const a = ((i + 0.5) / SKY_WIDTH - 0.5) * 2 * Math.PI;
      const facing = Math.cos(a - azimuth);
      const angle = Math.max(-1, Math.min(1, y * dir[1] + across * flat * facing));
      const pr = rayleighPhase(angle);
      const pm = miePhase(angle);

      const q = (facing + 1) * 0.5 * (AZIMUTH_SAMPLES - 1);
      const q0 = Math.max(0, Math.min(AZIMUTH_SAMPLES - 2, Math.floor(q)));
      const f = q - q0;
      const s0 = q0 * 6, s1 = s0 + 6;

      for (let c = 0; c < 3; c++){
        const r = lit[s0 + c] + (lit[s1 + c] - lit[s0 + c]) * f;
        const m = lit[s0 + 3 + c] + (lit[s1 + 3 + c] - lit[s0 + 3 + c]) * f;
        row[i * 3 + c] += color[c] * (r * pr + m * pm + multiple[c] * multipleFade);
      }
    }
  }

  /* Light scattered along the view ray, before the phase functions.
     lightY: the light's height; angle: cosine between ray and light. */
  integrate(out, lightY, angle){
    const { table, radius, distance, tableRow, rayleigh, mie, lit } = this;
    for (let n = 0; n < 6; n++) lit[out + n] = 0;

    for (let k = 0; k < VIEW_STEPS; k++){
      const mu = (ORIGIN * lightY + distance[k] * angle) / radius[k];
      if (mu <= MU_MIN) continue;

      const u = Math.sqrt(Math.min(1, (mu - MU_MIN) / (1 - MU_MIN))) * (TABLE_MU - 1);
      const u0 = Math.min(TABLE_MU - 2, Math.floor(u));
      const fu = u - u0;
      const h0 = Math.min(TABLE_H - 2, Math.floor(tableRow[k]));
      const fh = tableRow[k] - h0;
      const a = (h0 * TABLE_MU + u0) * 3;
      const b = a + TABLE_MU * 3;

      for (let c = 0; c < 3; c++){
        const low = table[a + c] + (table[a + 3 + c] - table[a + c]) * fu;
        const high = table[b + c] + (table[b + 3 + c] - table[b + c]) * fu;
        const light = low + (high - low) * fh;
        lit[out + c] += light * rayleigh[k * 3 + c];
        lit[out + 3 + c] += light * mie[k * 3 + c];
      }
    }
  }

  writeRow(j){
    const { data, row } = this;
    let o = j * SKY_WIDTH * 4;
    for (let i = 0; i < SKY_WIDTH; i++){
      data[o++] = toHalf(row[i * 3]);
      data[o++] = toHalf(row[i * 3 + 1]);
      data[o++] = toHalf(row[i * 3 + 2]);
      data[o++] = HALF_ONE;
    }
  }
}
