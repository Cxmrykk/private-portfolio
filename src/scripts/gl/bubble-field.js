/* ============================================================
   BUBBLE FIELD — per-frame bubble positions on the CPU
   The same field as the old site: 40 bubbles rising through an
   8 m cell that wraps around the camera, with a helical wobble
   and buoyancy that grows with size. Each instance is
   (camera-relative x, y, z, radius); the bubble pass
   (shaders/bubble.vert.glsl) builds a quad around each one and
   shades it with the old "Aero" bubble optics.

   Bubbles behind the camera or nearer than the shader's near
   plane are dropped. Computing in float64 and sending small
   camera-relative values avoids float32 drift as the clock grows.
   ============================================================ */
import { lerp } from './core/math.js';

export const BUBBLE_COUNT = 40;
export const BUBBLE_STRIDE = 4;

const CELL = 8.0;
const HALF = 4.0;
const Z_NEAR = 0.1;
const BLUR_MAX = 0.04;

const seeds = new Float64Array(BUBBLE_COUNT * 4);
for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();

/* GLSL mod(v + 4, 8) - 4: wraps into [-4, 4) */
function wrap(v){
  const x = v + HALF;
  return x - CELL * Math.floor(x / CELL) - HALF;
}

export function createBubbleBuffer(){
  return new Float32Array(BUBBLE_COUNT * BUBBLE_STRIDE);
}

/* Writes the visible bubbles to the front of `out`; returns how many */
export function updateBubbles(clock, camera, out){
  const ro = camera.position;
  const f = camera.forward;
  let count = 0;

  for (let i = 0; i < BUBBLE_COUNT; i++){
    const s = i * 4;
    const h1 = seeds[s], h2 = seeds[s + 1], h3 = seeds[s + 2], h4 = seeds[s + 3];

    const radius = lerp(0.015, 0.08, h2 * h2);
    const speed = 0.8 + radius * 15.0;

    const cyc = clock * 1.5 + h1 * 20.0;
    const wobbleX = Math.sin(cyc) * radius * 1.2;
    const wobbleZ = Math.cos(cyc) * radius * 1.2;

    const px = (h3 - 0.5) * 8.0 + wobbleX;
    const py = clock * speed + h1 * 50.0;
    const pz = (h4 - 0.5) * 8.0 + wobbleZ;

    const vx = wrap(px - ro[0]);
    const vy = wrap(py - ro[1]);
    const vz = wrap(pz - ro[2]);

    const len = Math.hypot(vx, vy, vz);
    const reach = radius + BLUR_MAX;
    if (len <= Z_NEAR + reach) continue;
    if (vx * f[0] + vy * f[1] + vz * f[2] < Z_NEAR - reach) continue;

    const j = count * BUBBLE_STRIDE;
    out[j] = vx;
    out[j + 1] = vy;
    out[j + 2] = vz;
    out[j + 3] = radius;
    count++;
  }
  return count;
}
