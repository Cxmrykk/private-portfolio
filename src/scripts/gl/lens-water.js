/* ============================================================
   LENS WATER — the water left on the lens after surfacing
   Simulated once per frame on the CPU and drawn by both contexts
   (render/lens-pass.js, shaders/lens-water.glsl), so the two
   canvases always show the same drops.

   Units: screen heights and seconds. x runs right from 0 to the
   aspect ratio, y runs DOWN from 0 (top) to 1 (bottom).

     sheet    the film that covers the lens at first. Its upper
              edge is a row of columns, each receding at its own
              speed and held together by surface tension. As it
              thins it slows down (draining film: thickness goes
              with 1 / sqrt(t), distance travelled with log t).
     beads    left behind by the receding edge. Weight grows with
              r^3 but grip only with r, so small beads stay put and
              big ones run.
     runners  sliding drops. Their speed follows their size, grip
              varies along the glass (stick-slip), they wander,
              lean towards beads just below and swallow what they
              touch, conserving volume.
     trails   a runner leaves a thin thread that breaks up into
              small beads, which costs it some volume.
     leaving  beads still waiting are fed by the last of the film
              until they are heavy enough to run off the bottom.
              Tiny ones dry with their outline pinned: they flatten
              and lose their optical power, they do not shrink.
   ============================================================ */
import { lerp, smoothstep } from './core/math.js';

export const LENS_MAX_DROPS = 800;
export const LENS_COLUMNS = 48;      // must be 4 * the size of uFilmFront

const TRAIL_LIMIT = 700;             // no new trail beads above this many drops

/* Sheet */
const FRONT_SLOW = 0.42;             // screen heights per second
const FRONT_FAST = 0.95;
const FRONT_TENSION = 6;             // 1/s, evens out neighbouring columns
const FRONT_END = 1.08;
const BEAD_DENSITY = 150;            // beads per square screen height

/* Drops */
const R_MIN = 0.003;
const R_RANGE = 0.021;
const R_MAX = 0.03;
const R_SMALL = 0.0078;              // below this a resting bead dries instead of running
const R_CRITICAL = 0.0105;           // a bead larger than this overcomes its grip
const SLIDING_GRIP = 0.7;            // grip of a moving drop relative to a resting one
const SPEED_GAIN = 2600;
const SPEED_MAX = 1.3;
const SPEED_RATE = 9;                // 1/s
const SEEP_RATE = 0.005;             // radius gained per second while being fed

/* Trails */
const TRAIL_MIN_SPEED = 0.06;
const TRAIL_LOSS = 0.3;              // share of a bead's volume taken from the runner

const STEP = 1 / 75;
const MAX_STEPS = 4;

const rand = (a, b) => a + (b - a) * Math.random();
const cube = (x) => x * x * x;

function makeDrop(x, y, r){
  return {
    x, y, r,
    shown: r * 0.5,                  // drawn radius, eased towards r
    vx: 0, vy: 0,
    moving: false,
    optical: 1,                      // 1 full dome .. 0 dried flat
    hold: 0, dry: 1,                 // seconds before drying starts, and that it takes
    release: 0,                      // time from which the film feeds this bead
    thread: 0, halfLength: 0,        // trail beads: 1 = still a thread, 0 = round
    seed: rand(0, Math.PI * 2),
    grip: rand(0.75, 1.25),
    roll: rand(0.04, 0.16),          // distance until the grip changes
    bendA: rand(9, 16), bendB: rand(23, 38),
    untilTrail: 0,
    shift: 0,                        // sideways move still owed after a merge
    parent: null,                    // the drop this one is flowing into
    dead: false
  };
}

export class LensWater {
  constructor(){
    this.active = false;
    this.t = 0;
    this.aspect = 1;
    this.drops = [];

    this.front = new Float32Array(LENS_COLUMNS).fill(2);
    this.frontSpeed = new Float32Array(LENS_COLUMNS);
    this.film = [0, 0, 0];           // flow distance, strength, 1 while the sheet exists

    /* Instance data: (x, y, radius, seed) and (up, down, narrow, optical) */
    this.shape = new Float32Array(LENS_MAX_DROPS * 4);
    this.form = new Float32Array(LENS_MAX_DROPS * 4);
    this.count = 0;
  }

  /* The lens has just broken the surface */
  start(){
    this.active = true;
    this.t = 0;
    this.drops.length = 0;
    this.count = 0;

    const a = rand(0, Math.PI * 2), b = rand(0, Math.PI * 2);
    for (let i = 0; i < LENS_COLUMNS; i++){
      const n = 0.5 + 0.3 * Math.sin(i * 0.35 + a) + 0.2 * Math.sin(i * 0.9 + b);
      this.frontSpeed[i] = lerp(FRONT_SLOW, FRONT_FAST, n);
      this.front[i] = -rand(0.04, 0.08);
    }
    this.film[0] = 0;
    this.film[1] = 0;
    this.film[2] = 1;
  }

  clear(){
    if (!this.active) return;
    this.active = false;
    this.drops.length = 0;
    this.count = 0;
    this.film[2] = 0;
  }

  update(dt, aspect){
    if (!this.active) return;
    this.aspect = aspect;

    if (dt > 0){
      const steps = Math.min(MAX_STEPS, Math.max(1, Math.ceil(dt / STEP)));
      for (let i = 0; i < steps; i++) this.step(dt / steps);
    }

    if (this.film[2] === 0 && this.drops.length === 0){
      this.clear();
      return;
    }
    this.writeInstances();
  }

  step(dt){
    this.t += dt;
    if (this.film[2] > 0) this.stepFilm(dt);

    const { drops } = this;
    const n = drops.length;          // trail beads added below wait for the next step
    for (let i = 0; i < n; i++){
      const d = drops[i];
      if (d.dead) continue;
      if (d.parent) this.stepAbsorbed(d, dt);
      else this.stepDrop(d, dt);
    }

    let kept = 0;
    for (let i = 0; i < drops.length; i++){
      if (!drops[i].dead) drops[kept++] = drops[i];
    }
    drops.length = kept;
  }

  /* ---------- the sheet ---------- */
  stepFilm(dt){
    const { front, frontSpeed, film, t } = this;
    const last = LENS_COLUMNS - 1;
    const columnWidth = this.aspect / last;
    const ramp = smoothstep(0, 0.35, t);
    let lowest = Infinity;

    for (let i = 0; i <= last; i++){
      const before = front[i];
      const left = front[Math.max(0, i - 1)];
      const right = front[Math.min(last, i + 1)];
      const pull = (left + right - 2 * before) * FRONT_TENSION;
      const moved = Math.max(0, (frontSpeed[i] * ramp + pull) * dt);
      front[i] = before + moved;
      lowest = Math.min(lowest, front[i]);

      if (front[i] > 0 && front[i] < 1 && Math.random() < moved * columnWidth * BEAD_DENSITY){
        this.leaveBead((i + rand(-0.5, 0.5)) * columnWidth, front[i] - rand(0, 0.015));
      }
    }

    film[0] = 0.42 * Math.log(1 + t / 0.16);
    film[1] = smoothstep(0, 0.1, t) / Math.sqrt(1 + t / 0.45);
    if (lowest > FRONT_END) film[2] = 0;
  }

  leaveBead(x, y){
    if (this.drops.length >= LENS_MAX_DROPS) return;
    const d = makeDrop(x, y, R_MIN + R_RANGE * Math.pow(Math.random(), 5));
    d.hold = rand(1.2, 4.5);
    d.dry = rand(1.5, 3);
    d.release = this.t + rand(0.6, 5);
    if (d.r > R_CRITICAL){
      d.moving = true;
      d.vy = 0.25;
    }
    this.drops.push(d);
  }

  /* ---------- drops ---------- */
  stepAbsorbed(d, dt){
    const p = d.parent;
    if (p.dead){ d.dead = true; return; }
    const k = 1 - Math.exp(-dt * 22);
    d.x += (p.x - d.x) * k;
    d.y += (p.y - d.y) * k;
    d.shown *= Math.exp(-dt * 14);
    if (d.shown < 0.0012) d.dead = true;
  }

  stepDrop(d, dt){
    const { t } = this;
    d.shown += (d.r - d.shown) * (1 - Math.exp(-dt * 18));
    if (d.thread > 0) d.thread = d.thread < 0.01 ? 0 : d.thread * Math.exp(-dt * 5);

    /* Tiny resting beads dry in place */
    if (!d.moving && d.r < R_SMALL){
      if (d.hold > 0) d.hold -= dt;
      else {
        d.optical -= dt / d.dry;
        if (d.optical <= 0) d.dead = true;
      }
      return;
    }

    /* The last of the film gathers in waiting beads until they run */
    if (t > d.release && d.r < R_CRITICAL * 1.35) d.r += SEEP_RATE * dt;

    /* The glass lets go more easily as time passes */
    const grip = d.grip * lerp(1, 0.45, smoothstep(5, 8, t));

    if (!d.moving){
      if (d.r <= R_CRITICAL * grip) return;
      d.moving = true;
      d.grip = rand(0.7, 1.1);
    }

    d.optical += (1 - d.optical) * (1 - Math.exp(-dt * 10));

    const hold = R_CRITICAL * SLIDING_GRIP * grip;
    const terminal = Math.min(SPEED_MAX, Math.max(0, SPEED_GAIN * (d.r * d.r - hold * hold)));
    d.vy += (terminal - d.vy) * (1 - Math.exp(-dt * SPEED_RATE));

    if (terminal === 0 && d.vy < 0.01){
      d.moving = false;
      d.vx = d.vy = 0;
      d.release = t + rand(0.2, 1.4);
      return;
    }

    const lean = this.collide(d);
    if (d.parent) return;            // it flowed into a larger drop

    const wander = 0.08 * (Math.sin(d.y * d.bendA + d.seed) + Math.sin(d.y * d.bendB + d.seed * 2));
    d.vx += ((wander + lean) * d.vy - d.vx) * (1 - Math.exp(-dt * 8));

    const owed = d.shift * (1 - Math.exp(-dt * 12));
    d.shift -= owed;
    d.x += d.vx * dt + owed;

    const travelled = d.vy * dt;
    d.y += travelled;

    d.roll -= travelled;
    if (d.roll <= 0){
      d.roll = rand(0.04, 0.16);
      d.grip = rand(0.7, 1.3);
    }

    if (d.vy > TRAIL_MIN_SPEED){
      d.untilTrail -= travelled;
      if (d.untilTrail <= 0) this.leaveTrail(d);
    }

    if (d.y > 1 + d.r * 5) d.dead = true;
  }

  /* A stretch of the thread behind a runner. A thread breaks up at a
     spacing of several times its own thickness. */
  leaveTrail(d){
    const u = Math.random();
    const r = Math.max(0.0026, d.r * lerp(0.16, 0.34, u * u));
    const spacing = r * rand(4, 9);
    d.untilTrail = spacing;
    if (this.drops.length >= TRAIL_LIMIT) return;

    const bead = makeDrop(d.x + rand(-0.15, 0.15) * d.r, d.y - d.r * 1.3 - spacing * 0.3, r);
    bead.shown = r;
    bead.thread = 1;
    bead.halfLength = spacing * 0.62;
    bead.hold = rand(0.3, 1.4);
    bead.dry = rand(0.8, 2);
    bead.release = this.t + rand(0.5, 2);
    this.drops.push(bead);

    d.r = Math.cbrt(Math.max(cube(d.r) - cube(r) * TRAIL_LOSS, 1e-9));
  }

  /* Merges the runner with whatever it touches ahead of it. Returns how
     strongly it leans towards the nearest bead below. */
  collide(d){
    const { drops } = this;
    let lean = 0;
    let nearest = Infinity;

    for (let i = 0; i < drops.length; i++){
      const o = drops[i];
      if (o === d || o.dead || o.parent) continue;
      const dy = o.y - d.y;
      if (dy < -0.3 * d.r || dy > 6 * d.r + o.r) continue;
      const dx = o.x - d.x;
      const reach = (d.r + o.r) * 0.9;
      const gap2 = dx * dx + dy * dy;

      if (gap2 < reach * reach){
        if (o.r > d.r){
          this.absorb(o, d);
          return 0;
        }
        this.absorb(d, o);
        continue;
      }
      if (dy > 0 && Math.abs(dx) < 3 * d.r && gap2 < nearest){
        nearest = gap2;
        lean = 0.35 * Math.max(-1, Math.min(1, dx / (dy + d.r)));
      }
    }
    return lean;
  }

  absorb(big, small){
    const mb = cube(big.r), ms = cube(small.r);
    const share = ms / (mb + ms);
    big.shift += (small.x - big.x) * share;
    big.vy = lerp(big.vy, small.vy, share);
    big.r = Math.min(R_MAX, Math.cbrt(mb + ms));
    big.moving = big.moving || small.moving;
    big.thread = 0;
    small.parent = big;
    small.moving = false;
  }

  /* ---------- instance data ---------- */
  writeInstances(){
    const { drops, shape, form } = this;
    const n = Math.min(drops.length, LENS_MAX_DROPS);

    for (let i = 0; i < n; i++){
      const d = drops[i];
      let radius, up, down, narrow;

      if (d.thread > 0){
        radius = d.shown * lerp(1, 0.5, d.thread);
        up = down = lerp(d.shown, Math.max(d.halfLength, d.shown), d.thread) / radius;
        narrow = 0;
      } else {
        /* Resting drops sag a little; running ones grow a tail */
        const weight = d.shown / 0.012;
        radius = d.shown * (1 - 0.12 * Math.min(d.vy * 1.5, 1));
        up = 1 + 0.3 * Math.min(weight * weight, 1.5) + Math.min(d.vy * 2.2, 1.8);
        down = 1;
        narrow = 0.15 * Math.min(weight, 1) + 0.45 * Math.min(d.vy * 2, 1);
      }

      const j = i * 4;
      shape[j] = d.x;
      shape[j + 1] = d.y;
      shape[j + 2] = radius;
      shape[j + 3] = d.seed;
      form[j] = up;
      form[j + 1] = down;
      form[j + 2] = narrow;
      form[j + 3] = Math.max(0, Math.min(1, d.optical));
    }
    this.count = n;
  }
}
