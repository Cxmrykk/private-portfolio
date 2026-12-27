/* ============================================================
   OCEAN FRAME — everything both canvases share for one frame
   Built once per drawn frame from the page state, then handed to
   the base and UI renderers unchanged:

     camera       scroll-driven dive camera, riding the swell near
                  the surface (gl/camera.js)
     light        sun / moon key light and sky uniforms (gl/lighting.js)
     skyMap       the clear sky, recomputed when the sun or moon
                  moves (gl/atmosphere.js; skyVersion bumps)
     water        depth, turbidity, wave scale (Wave Height slider)
     spectrum     the wave spectrum, built on the CPU once and
                  uploaded to both contexts (version bumps on rebuild)
     exposure     eye adaptation, eased over time
     lens         water running off the lens after surfacing
                  (gl/lens-water.js)
     bubbles      camera-relative bubble instances (gl/bubble-field.js)

   The spectrum depends on the seabed depth (Reef Proximity). It is
   rebuilt only once the slider has settled, so dragging it does not
   rebuild every frame.
   ============================================================ */
import { lerp, smoothstep } from './gl/core/math.js';
import { createCamera, updateCamera } from './gl/camera.js';
import { createLighting, updateLighting, waterOptics } from './gl/lighting.js';
import { Atmosphere } from './gl/atmosphere.js';
import { createBubbleBuffer, updateBubbles } from './gl/bubble-field.js';
import { LensWater } from './gl/lens-water.js';
import { buildSpectrum, gaussianNoise } from './gl/render/spectrum.js';
import { WATER } from './gl/quality.js';

/* Waves start developed, well away from t = 0 */
const WAVE_T0 = 40;

const EXPOSURE_RATE = 2.2;
const SKY_EPS = 2e-4;

export class FrameBuilder {
  constructor(tier){
    this.size = tier.fft;
    this.noise = gaussianNoise(this.size);
    this.camera = createCamera();
    this.lighting = createLighting();
    this.atmosphere = new Atmosphere();
    this.lens = new LensWater();
    this.astro = { sun: [0, 1, 0], moon: [0, -1, 0], phase: 0.5 };
    this.lastSky = new Float64Array(9).fill(NaN);
    this.wasUnder = false;

    this.frame = {
      waveTime: WAVE_T0, simDt: 0, realDt: 0,
      camera: this.camera,
      side: 1, surfaceY: 0, under: 0,
      light: this.lighting.uniforms,
      skyMap: this.atmosphere.data,
      skyVersion: 0,
      water: {
        depth: WATER.deepDepth, scale: WATER.waveScale, choppiness: WATER.choppiness, foam: WATER.foam,
        clouds: WATER.clouds, baseMss: 0, optics: waterOptics(WATER.deepTurbidity)
      },
      spectrum: { data: null, mss: [0, 0, 0], waveHeight: 0, depth: NaN, version: -1 },
      cloudDrift: [0, 0],
      exposure: null,
      lens: this.lens,
      phase: [1, 0, 0], envLight: 1, primaryCol: [1, 1, 1],
      bubbles: createBubbleBuffer(), bubbleCount: 0, bubbleAmount: 0,
      scroll: 0, dive: 0
    };

    this.buildSpectrum(WATER.deepDepth);
  }

  buildSpectrum(depth){
    const result = buildSpectrum(this.size, this.noise, { ...WATER, waterDepth: depth });
    const s = this.frame.spectrum;
    s.data = result.data;
    s.mss = result.mss;
    s.waveHeight = result.waveHeight;
    s.depth = depth;
    s.version += 1;
  }

  skyMoved(){
    const a = this.astro, m = this.lighting.moonLight, last = this.lastSky;
    const v = [a.sun[0], a.sun[1], a.sun[2], a.moon[0], a.moon[1], a.moon[2], m[0], m[1], m[2]];
    let moved = false;
    for (let i = 0; i < 9; i++){
      if (!(Math.abs(v[i] - last[i]) <= SKY_EPS)){ moved = true; break; }
    }
    if (moved) for (let i = 0; i < 9; i++) last[i] = v[i];
    return moved;
  }

  /* Returns the camera's depth below the water surface (m). */
  prepare(state, celestial, dt, simDt, { settling, smooth }){
    const f = this.frame;
    const L = this.lighting;

    /* ---- sky ---- */
    celestial.write(state.now, state.dayTime, this.astro);
    updateLighting(L, this.astro.sun, this.astro.moon, this.astro.phase, WATER.clouds);
    f.light = L.uniforms;
    if (this.skyMoved()){
      f.skyMap = this.atmosphere.update(this.astro.sun, this.astro.moon, L.moonLight);
      f.skyVersion += 1;
    }
    f.phase = L.phase;
    f.envLight = L.envLight;
    f.primaryCol = L.primaryCol;

    /* ---- water ---- */
    const depth = lerp(WATER.deepDepth, WATER.reefDepth, state.shallow);
    const turbidity = lerp(WATER.deepTurbidity, WATER.reefTurbidity, state.shallow);
    if (!settling && Math.abs(depth - f.spectrum.depth) > 0.05) this.buildSpectrum(depth);
    const w = f.water;
    const scale = state.chop * WATER.waveScale;
    w.depth = depth;
    w.scale = scale;
    /* Past the slider's middle waves grow taller but not choppier: the
       sideways motion is held, or crests would fold through themselves. */
    w.choppiness = WATER.choppiness * WATER.waveScale / Math.max(scale, WATER.waveScale);
    w.optics = waterOptics(turbidity);
    w.baseMss = (0.0012 + WATER.windSpeed * 0.00025) * (0.25 + 0.75 * Math.min(scale, 1.2));

    /* ---- camera ---- */
    updateCamera(this.camera, state, depth, dt, scale);
    const cam = this.camera.position;
    const height = cam[1] - state.surfaceY;
    const band = 2 + Math.hypot(...this.camera.velocity) * 0.12;
    f.side = height > band ? 1 : height < -band ? -1 : 0;
    f.surfaceY = state.surfaceY;
    const below = state.surfaceY - cam[1];
    f.under = smoothstep(-0.2, 0.2, below);

    /* ---- exposure: eyes adapt, brighter in dim light and at depth ---- */
    const under = below > 0;
    const boost = under ? 1.5 * (1 + Math.min(below, 45) * 0.06) : 1;
    const exposureTarget = L.exposure * boost;
    if (f.exposure === null || !smooth) f.exposure = exposureTarget;
    else f.exposure += (exposureTarget - f.exposure) * (1 - Math.exp(-dt * EXPOSURE_RATE));

    /* ---- water running off the lens after surfacing ----
       Runs on real time, so it also clears while the sea is paused. */
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    if (under || !smooth) this.lens.clear();
    else if (this.wasUnder) this.lens.start(aspect);
    this.wasUnder = under;
    this.lens.update(dt, aspect);

    /* ---- bubbles ---- */
    f.bubbleCount = updateBubbles(state.clock, this.camera, f.bubbles);
    f.bubbleAmount = smoothstep(0.10, 0.32, Math.min(Math.max(state.dive, 0), 1));

    /* ---- clouds drift with the wind ---- */
    const heading = (WATER.windDirection * Math.PI) / 180;
    const drift = (0.004 + WATER.windSpeed * 0.0012) * simDt;
    f.cloudDrift[0] -= Math.sin(heading) * drift;
    f.cloudDrift[1] += Math.cos(heading) * drift;

    f.waveTime = state.clock + WAVE_T0;
    f.simDt = simDt;
    f.realDt = dt;
    f.scroll = state.scroll;
    f.dive = state.dive;
    return below;
  }
}
