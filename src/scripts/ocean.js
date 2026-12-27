import { Dive } from './dive.js';
import { onFrame, wake } from './frame.js';
import { Renderer } from './gl/renderer.js';
import { CanvasBox } from './gl/canvas-box.js';
import { scanGlass, syncBlurLayer } from './gl/glass-scan.js';
import { pickTier } from './gl/quality.js';
import { FrameBuilder } from './ocean-frame.js';
import { loadSky } from './sky/sky-data.js';
import { createCelestial } from './sky/celestial.js';
import { setClockHour } from './clock-label.js';

/* ============================================================
   THE OCEAN — orchestrator
   Two WebGL2 contexts, each presenting its own canvas natively:
   the base canvas under the DOM (ocean + low glass) and the UI
   canvas above it (header and water controls glass, shaded only
   around its panels). Both simulate the same waves from the same
   spectrum and clock. Everything that depends on the frame alone
   (camera, sun and moon, exposure, bubbles, spectrum) is computed
   once here (ocean-frame.js) and handed to both.

   Timing: drawing happens in the 'render' phase of the frame
   driver, after the scroller and the dive controller. Shaders
   compile in the background where supported; the first frame is
   drawn once both contexts are ready and the sky data has loaded
   (or failed / timed out).

   Resolution governor: if frames run slower than ~45 fps for a
   second, the ocean's resolution steps down (to 40% at most); if
   they run at ~58+ fps for six seconds it steps back up, never
   above where it started. Add ?perf to the address to log the
   frame rate and the current scale to the console.

   Sky: Sydney's clock, its real sunrise / sunset and the moon's
   real phase (sky.json). The time slider pins the time of day for
   the visit; only Reset or a reload hands it back to the clock.

   Reduced motion: nothing animates; a frame is drawn only when an
   input changed.
   ============================================================ */

/* Absolute tolerance for "nothing changed" (px, seconds, 0..1 values) */
const SIG_EPS = 1e-3;

/* Base-canvas pixel budget and starting render scale */
const BASE_MAX_PIXELS = 1600 * 900;
const TOUCH_BASE_MAX_PIXELS = 1280 * 720;
const TOUCH_SCALE = 0.65;

/* Governor */
const SLOW_FRAME = 1 / 45;
const FAST_FRAME = 1 / 58;
const STEP_DOWN_AFTER = 1.0;   // s of slow frames
const STEP_UP_AFTER = 6.0;     // s of fast frames
const MIN_SCALE = 0.4;

export function initOcean(){
  const seaCanvas = document.getElementById('sea');
  const uiCanvas = document.getElementById('ui-glass');
  if (!seaCanvas || !uiCanvas){
    document.body.classList.add('no-webgl');
    return;
  }

  let ready = false;
  let failed = false;
  let forceNext = false;

  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const running = !reduced;
  const tier = pickTier(coarse);
  const startScale = coarse ? TOUCH_SCALE : (window.innerWidth > 1500 ? 0.7 : 0.8);
  const perfLog = /(?:^|[?&])perf(?:[=&]|$)/.test(window.location.search);

  const governor = { scale: startScale, ema: 1 / 60, slow: 0, fast: 0, logT: 0, frames: 0 };

  const seaBox = new CanvasBox(seaCanvas, requestRedraw);
  const uiBox = new CanvasBox(uiCanvas, requestRedraw);

  function makeBase(){
    return new Renderer(seaBox, {
      isUI: false, tier,
      maxPixels: coarse ? TOUCH_BASE_MAX_PIXELS : BASE_MAX_PIXELS,
      onAssetReady: requestRedraw
    });
  }
  function makeUI(){
    return new Renderer(uiBox, {
      isUI: true, tier, maxPixels: Infinity,
      onAssetReady: requestRedraw
    });
  }

  let base = null, ui = null;
  try {
    base = makeBase();
    ui = makeUI();
  } catch (err){
    console.warn('WebGL2 ocean unavailable; using the CSS fallback.', err);
    base?.dispose();
    document.body.classList.add('no-webgl');
    return;
  }

  /* Context loss: stop drawing; rebuild that context when restored */
  seaCanvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ready = false; });
  uiCanvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ready = false; });
  seaCanvas.addEventListener('webglcontextrestored', () => {
    try { base = makeBase(); requestRedraw(); } catch (err){ console.error(err); fail(); }
  });
  uiCanvas.addEventListener('webglcontextrestored', () => {
    try { ui = makeUI(); requestRedraw(); } catch (err){ console.error(err); fail(); }
  });

  /* Sydney's clock with the default sky until sky.json arrives */
  let celestial = createCelestial(null);
  let skyPending = true;

  const builder = new FrameBuilder(tier);
  const frame = builder.frame;

  const now0 = Date.now();
  const state = {
    clock: 0,                            // seconds of animation (waves, drift, bubbles)
    now: now0,                           // instant the sky is computed for (ms)
    dayTime: celestial.localHour(now0),  // Sydney local hour, 0..24 (the time slider)
    mouseX: 0, mouseY: 0,                // parallax, normalised -1..1
    scroll: 0, chop: 1.0, shallow: 0.0, dive: 0,
    surfaceY: 0                          // water height at the camera (read back)
  };

  const target = { x: 0, y: 0 };
  let shallowTarget = 0.0;
  let paused = false;

  let manualTimeOverride = false;
  const ctrlTime = document.getElementById('ctrl-time');
  let ctrlTimeValue = NaN;

  const blendTargets = [document.querySelector('.atmosphere'), document.getElementById('splash')].filter(Boolean);
  let blendKey = '';

  let sig = [], lastSig = [];
  let sigValid = false;

  function requestRedraw(){
    if (failed) return;
    forceNext = true;
    wake();
  }

  function fail(){
    failed = true;
    document.body.classList.add('no-webgl');
  }

  /* Steps the base resolution down when frames run slow, and back up
     (never past the start) when there is headroom. */
  function govern(dt){
    const g = governor;
    g.ema += (dt - g.ema) * 0.08;

    if (g.ema > SLOW_FRAME){ g.slow += dt; g.fast = 0; }
    else if (g.ema < FAST_FRAME){ g.fast += dt; g.slow = 0; }
    else { g.slow = 0; g.fast = 0; }

    if (g.slow > STEP_DOWN_AFTER && g.scale > MIN_SCALE){
      g.scale = Math.max(MIN_SCALE, g.scale * 0.85);
      g.slow = 0;
      g.ema = 1 / 60;
    } else if (g.fast > STEP_UP_AFTER && g.scale < startScale){
      g.scale = Math.min(startScale, g.scale * 1.08);
      g.fast = 0;
    }

    if (perfLog){
      g.frames++;
      g.logT += dt;
      if (g.logT >= 2){
        console.info(`[ocean] ${(g.frames / g.logT).toFixed(1)} fps · scale ${g.scale.toFixed(2)}`);
        g.frames = 0;
        g.logT = 0;
      }
    }
  }

  /* Same (linear) twilight ramps the CSS overlays have always used */
  function writeLightBlend(){
    const sunY = builder.astro.sun[1];
    const dayW = Math.max(0, Math.min(1, (sunY - 0.15) / (0.6 - 0.15)));
    const nightW = 1.0 - Math.max(0, Math.min(1, (sunY - (-0.30)) / (0.0 - (-0.30))));
    const sunsetW = Math.max(0, 1.0 - (dayW + nightW));
    const blend = (dayW + sunsetW).toFixed(3);
    if (blend === blendKey) return;
    blendKey = blend;
    for (const el of blendTargets) el.style.setProperty('--light-blend', blend);
  }

  function syncTimeSlider(){
    if (!ctrlTime) return;
    const v = Math.round(state.dayTime * 100);
    if (v === ctrlTimeValue) return;
    ctrlTimeValue = v;
    ctrlTime.value = v;
  }

  function syncClockLabel(){
    setClockHour(state.dayTime);
  }

  function signatureChanged(layers, dpr){
    const s = sig;
    let n = 0;
    s[n++] = state.clock; s[n++] = state.dayTime;
    s[n++] = state.mouseX; s[n++] = state.mouseY;
    s[n++] = state.scroll; s[n++] = state.chop; s[n++] = state.shallow; s[n++] = state.dive;
    s[n++] = state.surfaceY;
    s[n++] = window.innerWidth; s[n++] = window.innerHeight; s[n++] = dpr; s[n++] = governor.scale;

    const lists = [layers.base, layers.ui];
    for (let l = 0; l < 2; l++){
      const list = lists[l];
      s[n++] = list.length;
      for (let i = 0; i < list.length; i++){
        const it = list[i];
        const r = it.rect;
        s[n++] = r.left; s[n++] = r.top; s[n++] = r.width; s[n++] = r.height;
        s[n++] = it.op; s[n++] = it.z;
      }
    }
    s.length = n;

    if (!sigValid || lastSig.length !== n) return true;
    for (let i = 0; i < n; i++){
      if (Math.abs(s[i] - lastSig[i]) > SIG_EPS) return true;
    }
    return false;
  }

  function commitSignature(){
    const t = lastSig;
    lastSig = sig;
    sig = t;
    sigValid = true;
  }

  function render(dt, simDt, force){
    const layers = scanGlass();
    state.dive = Dive.value;
    const dpr = window.devicePixelRatio || 1;

    if (!signatureChanged(layers, dpr) && !force) return;
    commitSignature();

    const below = builder.prepare(state, celestial, dt, simDt, {
      settling: Math.abs(shallowTarget - state.shallow) > 1e-3,
      smooth: running
    });
    Dive.setDepth(below);

    syncBlurLayer(layers.ui);
    base.draw(frame, layers.base, Math.min(dpr, 1.5) * governor.scale);
    ui.draw(frame, layers.ui, Math.min(dpr, 1.5) * governor.scale);

    /* The probe reads back asynchronously; redraw once more when a
       static page learns the real water height. */
    const surface = base.surfaceHeight;
    if (Math.abs(surface - state.surfaceY) > SIG_EPS){
      state.surfaceY = surface;
      if (!running) requestRedraw();
    }
  }

  function syncScroll(){
    state.scroll = Math.min(window.scrollY / Math.max(window.innerHeight, 1), 1.5);
  }

  function followClock(){
    state.now = Date.now();
    state.dayTime = celestial.localHour(state.now);
    syncTimeSlider();
    syncClockLabel();
  }

  /* Advance the animated state by dt seconds; returns the simulation step */
  function advance(dt){
    let simDt = 0;
    if (!paused){
      state.clock += dt;
      simDt = dt;
      if (!manualTimeOverride) followClock();
    }

    const ease = (k) => 1 - Math.pow(1 - k, dt * 60);

    state.mouseX += (target.x - state.mouseX) * ease(0.045);
    state.mouseY += (target.y - state.mouseY) * ease(0.045);

    const sTarget = Math.min(window.scrollY / Math.max(window.innerHeight, 1), 1.5);
    state.scroll += (sTarget - state.scroll) * ease(0.08);
    state.shallow += (shallowTarget - state.shallow) * ease(0.04);
    if (Math.abs(shallowTarget - state.shallow) < 1e-4) state.shallow = shallowTarget;
    return simDt;
  }

  function onRender(now, dt){
    if (failed) return false;

    if (!ready){
      const b = base.status(), u = ui.status();
      if (b === 'failed' || u === 'failed'){ fail(); return false; }
      if (b !== 'ready' || u !== 'ready' || skyPending) return true;

      ready = true;
      syncScroll();
      render(dt, 0, true);
      forceNext = false;
      writeLightBlend();
      return running;
    }

    let simDt = 0;
    if (running){
      simDt = advance(dt);
      govern(dt);
    } else {
      syncScroll();
    }

    render(dt, simDt, forceNext);
    forceNext = false;
    writeLightBlend();
    return running;
  }

  syncClockLabel();

  loadSky().then((data) => {
    if (data) celestial = createCelestial(data);
    skyPending = false;
    if (!manualTimeOverride) followClock();
    requestRedraw();
  });

  onFrame('render', onRender);

  /* ---- pointer: camera parallax ---- */
  window.addEventListener('pointermove', (e) => {
    target.x = (e.clientX / window.innerWidth) * 2 - 1;
    target.y = -((e.clientY / window.innerHeight) * 2 - 1);
    if (!running){
      state.mouseX = target.x;
      state.mouseY = target.y;
      requestRedraw();
    }
  }, { passive: true });

  window.addEventListener('resize', requestRedraw);

  /* ---- water controls ---- */
  const ctrlChop = document.getElementById('ctrl-chop');
  const ctrlShallow = document.getElementById('ctrl-shallow');
  const ctrlPlay = document.getElementById('ctrl-play');
  const ctrlReset = document.getElementById('ctrl-reset');

  function setPaused(next){
    paused = next;
    if (!ctrlPlay) return;
    ctrlPlay.setAttribute('aria-pressed', String(paused));
    ctrlPlay.textContent = paused ? 'Resume' : 'Pause';
  }

  function resetSlider(input){
    if (!input) return;
    input.value = input.defaultValue;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  if (ctrlTime){
    syncTimeSlider();
    ctrlTime.addEventListener('input', (e) => {
      state.dayTime = parseFloat(e.target.value) / 100;
      ctrlTimeValue = Math.round(state.dayTime * 100);
      manualTimeOverride = true;
      syncClockLabel();
      requestRedraw();
    });
  }

  if (ctrlChop){
    ctrlChop.addEventListener('input', (e) => {
      state.chop = parseFloat(e.target.value) / 100;
      requestRedraw();
    });
  }

  if (ctrlShallow){
    ctrlShallow.addEventListener('input', (e) => {
      shallowTarget = parseFloat(e.target.value) / 100;
      if (!running || paused) state.shallow = shallowTarget;
      requestRedraw();
    });
  }

  if (ctrlPlay){
    ctrlPlay.addEventListener('click', () => {
      setPaused(!paused);
      requestRedraw();
    });
  }

  if (ctrlReset){
    ctrlReset.addEventListener('click', () => {
      setPaused(false);
      manualTimeOverride = false;
      followClock();
      resetSlider(ctrlChop);
      resetSlider(ctrlShallow);
      requestRedraw();
    });
  }
}

