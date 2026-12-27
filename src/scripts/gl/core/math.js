/* ============================================================
   MATH — scalar helpers, matrices, culling, noise and the seabed
   The noise and terrain below mirror shaders/common.glsl and
   shaders/terrain.glsl. Change both sides together, or the camera
   will follow the wrong seabed.
   Matrices are column-major Float32Array(16).
   ============================================================ */
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const normalize = (v) => {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
};

export function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

export function viewMatrix(position, right, up, forward) {
  return new Float32Array([
    right[0], up[0], -forward[0], 0,
    right[1], up[1], -forward[1], 0,
    right[2], up[2], -forward[2], 0,
    -dot(right, position), -dot(up, position), dot(forward, position), 1,
  ]);
}

export function multiply(a, b) {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[column * 4 + k];
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

/** Left, right, bottom, top and near planes. The far plane is never useful here. */
export function frustumPlanes(m) {
  const row = (i) => [m[i], m[i + 4], m[i + 8], m[i + 12]];
  const x = row(0);
  const y = row(1);
  const z = row(2);
  const w = row(3);
  const add = (a, b, s) => a.map((v, i) => v + s * b[i]);
  return [add(w, x, 1), add(w, x, -1), add(w, y, 1), add(w, y, -1), add(w, z, 1)];
}

export function boxVisible(planes, x0, y0, z0, x1, y1, z1) {
  for (const p of planes) {
    const x = p[0] > 0 ? x1 : x0;
    const y = p[1] > 0 ? y1 : y0;
    const z = p[2] > 0 ? z1 : z0;
    if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) return false;
  }
  return true;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ihash(x, y) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h & 0xffffff) / 16777215;
}

function vnoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  return lerp(
    lerp(ihash(ix, iy), ihash(ix + 1, iy), fx),
    lerp(ihash(ix, iy + 1), ihash(ix + 1, iy + 1), fx),
    fy,
  );
}

/* A sandy seabed: broad basins and rises, rolling hills and low dunes */
export function terrainHeight(x, z, waterDepth) {
  const amp = Math.min(waterDepth, 32);
  let h = -waterDepth;
  h += (vnoise(x * 0.006, z * 0.006) - 0.5) * 0.75 * amp;
  h += (vnoise(x * 0.021 + 17, z * 0.021 + 17) - 0.5) * 0.30 * amp;
  h += (vnoise(x * 0.07 + 41, z * 0.07 + 41) - 0.5) * 0.08 * amp;
  return Math.min(h, -3);
}
