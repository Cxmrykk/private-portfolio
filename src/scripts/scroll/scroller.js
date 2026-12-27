/* ============================================================
   SECTION SCROLLER — the scroll engine
   Owns the window scroll position while the page is driven by
   wheel / touch / keys (see inputs.js). Two kinds of motion:

     within   eased movement clamped to the active stop's range
              (sections.js); it can never leave the section
     hop      a timed glide to another stop, through the open
              water between sections; input is ignored meanwhile

   The water between stops is sized by sections.js (layoutGaps)
   on every refresh. When a resize changes it, the page is moved
   so the reader stays on the same spot of the same section.

   Anything else that scrolls the window (scrollbar drag, find in
   page, focus moving into view) is detected as an external
   scroll: the engine adopts that position, picks the nearest
   stop, and once things go quiet eases out of any gap between
   sections into the nearest one.

   Recognising our own scrolls: iOS WebKit can report a scroll
   position from a frame or two earlier, so every position written
   in the last RECENT_MS is remembered, and a scroll event counts
   as ours when it lies within the span of those writes (or of the
   hop in progress).

   Timing: the engine steps in the 'scroll' phase of the shared
   frame driver (../frame.js), so every scroll write lands in the
   same frame, just before the ocean draws the glass for it.
   ============================================================ */
import { getStops, layoutGaps, measureRanges, nearestStop, clamp } from './sections.js';
import { onFrame, wake } from '../frame.js';

const EASE_STEP  = 0.16;
const EASE_GLIDE = 0.075;
const HOP_MS = 1000;
const DIVE_HOP_MS = 1400;
const SYNC_TOLERANCE = 2;
const RECENT_MS = 400;
const SETTLE_MS = 350;

function easeInOutCubic(t){
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function createScroller(){
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let stops = getStops();
  layoutGaps(stops);
  let ranges = measureRanges(stops);

  let currentY = window.scrollY;
  let targetY = currentY;
  let written = currentY;
  let active = nearestStop(ranges, currentY).index;
  let easeK = EASE_STEP;

  const recentY = [];
  const recentT = [];

  let hop = null;
  let animating = false;
  let settleTimer = 0;

  function reduced(){ return motionQuery.matches; }

  function pruneRecent(now){
    let drop = 0;
    while (drop < recentT.length && now - recentT[drop] > RECENT_MS) drop++;
    if (drop){
      recentY.splice(0, drop);
      recentT.splice(0, drop);
    }
  }

  function write(y){
    written = y;
    const now = performance.now();
    pruneRecent(now);
    recentY.push(y);
    recentT.push(now);
    window.scrollTo(0, y);
  }

  function isOwnScroll(y){
    if (Math.abs(y - written) <= SYNC_TOLERANCE) return true;

    if (hop){
      const lo = Math.min(hop.from, hop.to), hi = Math.max(hop.from, hop.to);
      if (y >= lo - SYNC_TOLERANCE && y <= hi + SYNC_TOLERANCE) return true;
    }

    pruneRecent(performance.now());
    if (!recentY.length) return false;
    let lo = written, hi = written;
    for (let i = 0; i < recentY.length; i++){
      if (recentY[i] < lo) lo = recentY[i];
      if (recentY[i] > hi) hi = recentY[i];
    }
    return y >= lo - SYNC_TOLERANCE && y <= hi + SYNC_TOLERANCE;
  }

  function tick(now, dt){
    if (!animating) return false;

    if (hop){
      const t = hop.dur > 0 ? Math.min(1, Math.max(0, now - hop.t0) / hop.dur) : 1;
      currentY = hop.from + (hop.to - hop.from) * easeInOutCubic(t);
      if (t >= 1){
        active = hop.index;
        currentY = targetY = hop.to;
        hop = null;
      }
    } else {
      const k = reduced() ? 1 : 1 - Math.pow(1 - easeK, dt * 60);
      currentY += (targetY - currentY) * k;
      if (Math.abs(targetY - currentY) < 0.5) currentY = targetY;
    }

    if (currentY !== written) write(currentY);

    animating = hop !== null || currentY !== targetY;
    return animating;
  }

  function kick(){
    animating = true;
    wake();
  }

  onFrame('scroll', tick);

  function edgeY(index, edge){
    const r = ranges[index];
    return edge === 'end' ? r.end : r.start;
  }

  function refresh(clampNow = true){
    const prev = ranges[active];
    const offset = prev ? currentY - prev.start : 0;

    stops = getStops();
    const moved = layoutGaps(stops);
    ranges = measureRanges(stops);
    if (!ranges.length) return;
    active = Math.min(active, ranges.length - 1);

    if (hop){
      const r = ranges[hop.index];
      hop.to = hop.edge ? edgeY(hop.index, hop.edge) : clamp(hop.to, r.start, r.end);
      targetY = hop.to;
      if (moved){
        active = hop.index;
        currentY = hop.to;
        hop = null;
        write(currentY);
      }
      return;
    }

    const r = ranges[active];
    if (moved){
      currentY = targetY = clamp(r.start + offset, r.start, r.end);
      write(currentY);
      return;
    }
    if (!clampNow) return;

    const y = clamp(targetY, r.start, r.end);
    if (y !== targetY){
      targetY = y;
      easeK = EASE_STEP;
      kick();
    }
  }

  function startHop(index, y, edge){
    let dur = 0;
    if (!reduced()){
      dur = (active === 0 || index === 0) ? DIVE_HOP_MS : HOP_MS;
    }
    hop = { index, from: currentY, to: y, edge, t0: performance.now(), dur };
    targetY = y;
    kick();
  }

  function hopTo(index, edge = 'start'){
    refresh(false);
    if (index < 0 || index >= ranges.length) return false;
    const y = edgeY(index, edge);
    if (!hop && index === active && Math.abs(y - currentY) < 1) return false;
    startHop(index, y, edge);
    return true;
  }

  function hopBy(dir){
    if (hop) return false;
    return hopTo(active + dir, dir > 0 ? 'start' : 'end');
  }

  function jump(index, edge = 'start'){
    refresh(false);
    if (index < 0 || index >= ranges.length) return;
    hop = null;
    active = index;
    currentY = targetY = edgeY(index, edge);
    write(currentY);
  }

  function stopIndexFor(el){
    stops = getStops();
    const stop = el.closest('[data-stop]') || el.querySelector('[data-stop]');
    return stop ? stops.indexOf(stop) : -1;
  }

  function goTo(el, { instant = false } = {}){
    const i = stopIndexFor(el);
    if (i < 0) return false;
    if (instant){ jump(i, 'start'); return true; }
    return hopTo(i, 'start');
  }

  function atEdge(dir){
    if (!ranges.length) return true;
    const r = ranges[active];
    return dir > 0 ? targetY >= r.end - 0.5 : targetY <= r.start + 0.5;
  }

  function scrollBy(dy, ease = EASE_STEP){
    if (hop || !ranges.length) return;
    const r = ranges[active];
    targetY = clamp(targetY + dy, r.start, r.end);
    easeK = ease;
    kick();
  }

  function dragBy(dy){
    if (hop || !ranges.length) return;
    const r = ranges[active];
    targetY = clamp(targetY + dy, r.start, r.end);
    currentY = targetY;
    kick();
  }

  function glide(dist){
    scrollBy(dist, EASE_GLIDE);
  }

  function stop(){
    if (hop) return;
    targetY = currentY;
  }

  function settle(){
    if (hop) return;
    refresh(false);
    if (!ranges.length) return;
    const y = window.scrollY;
    const { index, distance } = nearestStop(ranges, y);
    active = index;
    if (distance <= 1) return;
    const r = ranges[index];
    startHop(index, clamp(y, r.start, r.end), null);
  }

  window.addEventListener('scroll', () => {
    const y = window.scrollY;
    if (isOwnScroll(y)) return;

    hop = null;
    animating = false;
    currentY = targetY = written = y;
    recentY.length = 0;
    recentT.length = 0;
    active = nearestStop(ranges, y).index;

    clearTimeout(settleTimer);
    settleTimer = setTimeout(settle, SETTLE_MS);
  }, { passive: true });

  window.addEventListener('resize', () => refresh());
  window.addEventListener('load', () => refresh());

  if ('ResizeObserver' in window){
    new ResizeObserver(() => refresh()).observe(document.body);
  }

  settle();

  return {
    count: () => ranges.length,
    isHopping: () => hop !== null,
    atEdge,
    scrollBy,
    dragBy,
    glide,
    stop,
    hopBy,
    hopTo,
    goTo
  };
}
