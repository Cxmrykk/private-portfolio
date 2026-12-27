/* ============================================================
   QUALITY — render tiers and the sea's fixed conditions
   Both canvases run the same wave simulation, so they must use
   the same tier (the FFT size changes the waves themselves). The
   UI canvas trims the rest of its pipeline (see renderer.js).
   Touch devices (coarse pointer) get 'low'.
   Root patch size is always leaf * 2^(levels - 1) = 8192 m.
   envInterval: the sky map is re-rendered every N frames (and at
   once whenever the sun or moon moves); clouds drift slowly.
   ============================================================ */
export const QUALITY = Object.freeze({
  low: Object.freeze({
    fft: 128, cells: 16, leaf: 8, levels: 11,
    shaftSteps: 8, causticSize: 256, causticGrid: 96, snow: 800, envInterval: 8,
  }),
  standard: Object.freeze({
    fft: 128, cells: 24, leaf: 8, levels: 11,
    shaftSteps: 12, causticSize: 256, causticGrid: 128, snow: 1500, envInterval: 6,
  }),
});

export function pickTier(coarse){
  return coarse ? QUALITY.low : QUALITY.standard;
}

/* A strong, well-developed sea: long swell rolling in towards the
   camera, sharp crests and plenty of whitecaps, under broken cloud.
   The Wave Height slider multiplies waveScale: its middle (100, the
   default) is waveScale itself, its top is twice that.
   The Reef Proximity slider moves the seabed from deepDepth to
   reefDepth and clears the water. */
export const WATER = Object.freeze({
  windSpeed: 13,       // m/s
  windDirection: 200,  // degrees the wind blows towards, clockwise from -z (≈ towards the camera)
  fetch: 400,          // km
  swell: 0.85,
  spread: 0.12,
  waveScale: 1.5,      // wave size at the middle of the Wave Height slider
  choppiness: 1.3,
  foam: 1.4,
  clouds: 0.55,
  deepDepth: 26,       // m
  reefDepth: 9,
  deepTurbidity: 0.2,
  reefTurbidity: 0.05,
});

