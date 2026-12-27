#include <common>

// One tiling texture reused everywhere:
// R soft fbm, G cell centres, B cell edges, A finer fbm.
in vec2 vUV;
out vec4 outColor;

float tiledHash(ivec2 p, int period, int seed) {
  p = ((p % period) + period) % period;
  return ihash(p + ivec2(seed * 131, seed * 57));
}

float tiledValue(vec2 p, int period, int seed) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  ivec2 c = ivec2(i);
  return mix(
    mix(tiledHash(c, period, seed), tiledHash(c + ivec2(1, 0), period, seed), f.x),
    mix(tiledHash(c + ivec2(0, 1), period, seed), tiledHash(c + ivec2(1, 1), period, seed), f.x),
    f.y
  );
}

float tiledFbm(vec2 uv, int period, int octaves, int seed) {
  float sum = 0.0;
  float weight = 0.0;
  float amplitude = 1.0;
  for (int i = 0; i < octaves; i++) {
    sum += amplitude * tiledValue(uv * float(period), period, seed + i);
    weight += amplitude;
    amplitude *= 0.52;
    period *= 2;
  }
  return saturate((sum / weight - 0.5) * 1.6 + 0.5);
}

vec2 tiledCells(vec2 uv, int period, int seed) {
  vec2 p = uv * float(period);
  ivec2 base = ivec2(floor(p));
  vec2 nearest = vec2(8.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 c = base + ivec2(x, y);
      vec2 jitter = vec2(tiledHash(c, period, seed), tiledHash(c, period, seed + 7));
      float d = length(vec2(c) + jitter - p);
      if (d < nearest.x) nearest = vec2(d, nearest.x);
      else if (d < nearest.y) nearest.y = d;
    }
  }
  return nearest;
}

void main() {
  float soft = tiledFbm(vUV, 4, 6, 1);
  float fine = tiledFbm(vUV, 9, 6, 11);

  vec2 warp = vec2(tiledFbm(vUV, 6, 4, 21), tiledFbm(vUV, 6, 4, 31)) - 0.5;
  vec2 cells = tiledCells(vUV, 14, 3);
  vec2 wide = tiledCells(vUV + warp * 0.07, 9, 4);
  vec2 narrow = tiledCells(vUV + warp * 0.05, 23, 5);

  float edges = (1.0 - smoothstep(0.0, 0.32, wide.y - wide.x)) * 0.6
              + (1.0 - smoothstep(0.0, 0.36, narrow.y - narrow.x)) * 0.4;

  outColor = vec4(soft, 1.0 - saturate(cells.x), edges, fine);
}
