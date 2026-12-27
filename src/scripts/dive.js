/* ============================================================
   DIVE CONTROLLER — maps scroll position to dive progress
   The camera curve itself lives in gl/camera.js. This module owns
   the dive value (0 at the surface, 1 at the bottom of the page),
   eased in the 'camera' phase of the frame driver, after the
   scroller has written this frame's scroll position and before
   the ocean draws.

   The surface-break veil and body.is-underwater follow the
   camera's real depth below the waves, which the ocean reports
   every frame through setDepth(). Until it does (or if WebGL is
   unavailable) the depth is estimated from the dive curve over a
   flat seabed, so the CSS fallback still dives.
   ============================================================ */
import { diveHeight } from './gl/camera.js';
import { lerp } from './gl/core/math.js';
import { WATER } from './gl/quality.js';
import { onFrame, wake } from './frame.js';

export const Dive = (function () {
  const splash  = document.getElementById('splash');
  const body    = document.body;
  const shallowSlider = document.getElementById('ctrl-shallow');

  /* The first (surface-breaking) dive phase ends when this section
     reaches the top of the viewport. */
  const ANCHOR_ID = 'projects';

  /* Per-frame easing factor at 60 fps */
  const EASE = 0.085;

  let current = 0;
  let depth = -3.3;        // metres below the water surface (negative: above it)
  let external = false;    // the ocean is reporting the real depth
  let under = false;
  let splashKey = '';
  let anchorTop = window.innerHeight;
  let maxScroll = 1;
  let dirty = true;
  let started = false;
  const listeners = [];

  function getShallow() {
    return shallowSlider ? parseFloat(shallowSlider.value) / 100 : 0;
  }

  /* Estimate over a flat seabed, used until the ocean reports in */
  function estimatedDepth() {
    const floor = -lerp(WATER.deepDepth, WATER.reefDepth, getShallow());
    return -diveHeight(current, floor);
  }

  function applyVeil() {
    const camY = -depth;

    /* white-water veil while breaking the surface */
    if (splash) {
      const s = Math.max(0, 1 - Math.abs(camY) / 2.0);
      const key = (s * s * 0.7).toFixed(3);
      if (key !== splashKey) {
        splashKey = key;
        splash.style.opacity = key;
      }
    }

    /* hysteresis so the class does not flicker on the boundary */
    if (!under && camY < 0.15) { under = true;  body.classList.add('is-underwater'); }
    else if (under && camY > 0.9) { under = false; body.classList.remove('is-underwater'); }
  }

  function apply() {
    if (!external) depth = estimatedDepth();
    applyVeil();
    for (let i = 0; i < listeners.length; i++) listeners[i](current);
  }

  function measure() {
    const anchorEl = document.getElementById(ANCHOR_ID);
    anchorTop = anchorEl ? anchorEl.offsetTop : window.innerHeight;
    maxScroll = Math.max(1, document.body.scrollHeight - window.innerHeight);
    wake();
  }

  function targetFor(scrollY) {
    if (scrollY <= anchorTop) {
      /* Phase 1: top of page to the #projects section */
      return 0.3 * (scrollY / Math.max(1, anchorTop));
    }
    /* Phase 2: #projects section down to the absolute bottom footer */
    const remaining = scrollY - anchorTop;
    const totalRemaining = maxScroll - anchorTop;
    if (totalRemaining > 0) return 0.3 + 0.7 * Math.min(1, remaining / totalRemaining);
    return 0.3;
  }

  /* Frame driver, 'camera' phase */
  function update(now, dt) {
    if (!started) return false;

    const target = targetFor(window.scrollY);
    const before = current;
    const k = 1 - Math.pow(1 - EASE, dt * 60);
    current += (target - current) * k;
    if (Math.abs(target - current) < 0.0004) current = target;

    if (current !== before || dirty) {
      dirty = false;
      apply();
    }
    return current !== target;
  }

  onFrame('camera', update);

  window.addEventListener('scroll', wake, { passive: true });
  window.addEventListener('resize', measure);
  window.addEventListener('load', measure);

  if ('ResizeObserver' in window) {
    new ResizeObserver(() => measure()).observe(document.body);
  }

  if (shallowSlider) {
    shallowSlider.addEventListener('input', () => {
      dirty = true;
      wake();
    });
  }

  setTimeout(() => {
    measure();
    current = targetFor(window.scrollY);
    started = true;
    dirty = false;
    apply();
  }, 0);

  return {
    get value(){ return current; },
    get camY(){ return -depth; },
    onUpdate(fn){ listeners.push(fn); },
    /* metres below the surface, from the ocean (positive under water) */
    setDepth(d){
      if (!Number.isFinite(d)) return;
      external = true;
      depth = d;
      applyVeil();
    }
  };
})();
