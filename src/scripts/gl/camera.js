/* ============================================================
   CAMERA — the scroll-driven dive camera
   Same motion as the old site, in metres:
     - dive curve: plunge from 3.3 m above the water to 4 m below
       over the first 30% of the dive, then descend to 1.5 m above
       the seabed at the bottom of the page
     - drift forward at 0.78 m/s, a slow idle bob, sideways sway
       under water, mouse parallax (x shift, lift and pitch)
     - pitch as a ray shear (focal length 1.45): tilted slightly
       down at the surface, level from just before the Projects
       section to the bottom of the page. Below that point
       scrolling only lowers the camera; it never turns it.
   Near the surface the camera rides the swell: its height is taken
   relative to the (eased) water height under it, so big waves lift
   and drop the view like a boat instead of washing over the lens.
   The share fades out with depth. Both the easing rate and the
   fade depth grow with the wave scale, so a bigger sea keeps the
   same clearance above the water and the same cover below it.
   The seabed is followed smoothly (a few samples ahead, eased),
   and the camera never goes closer than 0.9 m to it.
   ============================================================ */
import { clamp, lerp, smoothstep, terrainHeight } from './core/math.js';

export const FOCAL_LENGTH = 1.45;
export const FOV = 2 * Math.atan(1 / FOCAL_LENGTH);

const SURFACE_HEIGHT = 3.3;
const PLUNGE_DEPTH = -4.0;
const ABOVE_FLOOR = 1.5;
const FLOOR_CLEARANCE = 0.9;
const DRIFT_SPEED = 0.78;
const FLOOR_RATE = 1.2;
const SWELL_RATE = 1.6;      // how quickly the camera follows the water height (wave scale 1)
const SWELL_FADE_DEPTH = 6;  // m below the surface where riding the swell has faded out (wave scale 1)
const LEVEL_DIVE = 0.25;     // dive value at which the camera is level; Projects starts just after
const FLOOR_SAMPLES = [[0, 0], [0, -4], [0, -8], [2, -2], [-2, -2], [0, 3]];

/* Phase 1 (0.0 - 0.3): plunge from 3.3 to -4.0
   Phase 2 (0.3 - 1.0): descend from -4.0 to 1.5 m above the seabed */
export function diveHeight(dive, floorY){
  const d = clamp(dive, 0, 1);
  if (d < 0.3){
    const t = d / 0.3;
    return SURFACE_HEIGHT - (SURFACE_HEIGHT - PLUNGE_DEPTH) * t * t;
  }
  const t = (d - 0.3) / 0.7;
  return lerp(PLUNGE_DEPTH, floorY + ABOVE_FLOOR, t);
}

/* Pitch, as a shear on (uv.x, uv.y + p, -1.45) view rays */
export function pitchShear(state){
  const d = clamp(state.dive, 0, 1);
  return lerp(-0.085 - state.scroll * 0.02, 0.0, smoothstep(0.0, LEVEL_DIVE, d))
       + state.mouseY * 0.035;
}

export function createCamera(){
  return {
    position: [0, SURFACE_HEIGHT, 0],
    forward: [0, 0, -1],
    right: [1, 0, 0],
    up: [0, 1, 0],
    fov: FOV,
    velocity: [0, 0, 0],
    pitch: 0,
    floorY: null,
    swellY: null
  };
}

/* state: { dive, clock, scroll, mouseX, mouseY, surfaceY } */
export function updateCamera(cam, state, waterDepth, dt, waveScale = 1){
  const d = clamp(state.dive, 0, 1);
  const sub = smoothstep(0.15, 0.60, d);
  const x = state.mouseX * 1.6 + Math.sin(state.clock * 0.23) * 0.6 * sub;
  const z = -state.clock * DRIFT_SPEED;
  const ease = (rate) => 1 - Math.exp(-dt * rate);

  let floor = -Infinity;
  for (const [ox, oz] of FLOOR_SAMPLES){
    floor = Math.max(floor, terrainHeight(x + ox, z + oz, waterDepth));
  }
  if (cam.floorY === null || !(dt > 0)) cam.floorY = floor;
  else cam.floorY += (floor - cam.floorY) * ease(FLOOR_RATE);

  const swell = Math.max(1, waveScale);
  const surface = Number.isFinite(state.surfaceY) ? state.surfaceY : 0;
  if (cam.swellY === null || !(dt > 0)) cam.swellY = surface;
  else cam.swellY += (surface - cam.swellY) * ease(SWELL_RATE * swell);

  const base = diveHeight(d, cam.floorY);
  const ride = smoothstep(-SWELL_FADE_DEPTH * swell, 0, base);
  let y = base + cam.swellY * ride
        + Math.sin(state.clock * 0.42) * 0.16
        + state.mouseY * 0.35;
  y = Math.max(y, terrainHeight(x, z, waterDepth) + FLOOR_CLEARANCE);

  const p = cam.position;
  if (dt > 0){
    cam.velocity[0] = (x - p[0]) / dt;
    cam.velocity[1] = (y - p[1]) / dt;
    cam.velocity[2] = (z - p[2]) / dt;
  } else {
    cam.velocity[0] = cam.velocity[1] = cam.velocity[2] = 0;
  }
  p[0] = x; p[1] = y; p[2] = z;

  const pitch = Math.atan(pitchShear(state) / FOCAL_LENGTH);
  cam.pitch = pitch;
  const sp = Math.sin(pitch), cp = Math.cos(pitch);
  cam.forward[0] = 0; cam.forward[1] = sp; cam.forward[2] = -cp;
  cam.right[0] = 1; cam.right[1] = 0; cam.right[2] = 0;
  cam.up[0] = 0; cam.up[1] = cp; cam.up[2] = sp;
  return cam;
}

