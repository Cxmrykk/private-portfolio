#include <lighting>

// The seabed: the old site's sand photo over rolling hills and dunes.
//
// Sand: the photo's mean colour (uSandMean) is divided out and the
// tuned SAND_TARGET substituted, so the texture adds detail without
// changing the grading. A noise-driven blend of randomly offset copies
// hides the tile grid (Quilez, "texture repetition"). It is sampled
// with textureGrad() using the derivatives of the un-offset
// coordinates, because the offsets jump between cells and implicit
// derivatives would draw seams there.

in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;

uniform sampler2D uSand;   // seamless sand photo, sRGB-decoded to linear, mipmapped
uniform vec3 uSandMean;    // mean linear colour of uSand

#define SAND_TILE      3.5   // metres covered by one texture tile
#define SAND_VARIATION 0.35  // tiles per cell of the anti-repetition noise

const vec3 SAND_TARGET = vec3(0.66, 0.62, 0.50);

vec3 sandAlbedo(vec2 p) {
  vec2 uv = p / SAND_TILE;
  vec2 duvdx = dFdx(uv);
  vec2 duvdy = dFdy(uv);

  float l = vnoise(uv * SAND_VARIATION) * 8.0;
  float f = fract(l);
  float ia = floor(l + 0.5);
  float ib = floor(l);
  f = min(f, 1.0 - f) * 2.0;

  vec2 offA = sin(vec2(3.0, 7.0) * ia);
  vec2 offB = sin(vec2(3.0, 7.0) * ib);

  vec3 a = textureGrad(uSand, uv + offA, duvdx, duvdy).rgb;
  vec3 b = textureGrad(uSand, uv + offB, duvdx, duvdy).rgb;
  vec3 tex = mix(a, b, smoothstep(0.2, 0.8, f - 0.1 * dot(a - b, vec3(1.0))));

  return tex / max(uSandMean, vec3(0.02)) * SAND_TARGET;
}

void main() {
  vec2 p = vWorld.xz;
  float dist = distance(uCam, vWorld);
  float fade = exp(-dist * 0.035);

  vec3 sand = sandAlbedo(p);

  vec4 broad = texture(uNoise, p * 0.021);
  vec4 medium = texture(uNoise, p * 0.11);

  vec3 N = normalize(vNormal);

  // Current ripples in the sand, bent by large-scale noise (lighting only).
  vec2 rippleDir = normalize(vec2(0.82, 0.57));
  float phase = dot(p, rippleDir) * 8.5 + broad.r * 16.0 + medium.a * 2.5;
  N.xz -= rippleDir * cos(phase) * 0.12 * fade;

  // Soft fine relief.
  const float e = 0.06;
  float a = texture(uNoise, p * 0.23).a;
  float ax = texture(uNoise, (p + vec2(e, 0.0)) * 0.23).a;
  float az = texture(uNoise, (p + vec2(0.0, e)) * 0.23).a;
  N.xz += vec2(a - ax, a - az) * 0.6 * fade;
  N = normalize(N);

  // A slow brightness drift so large stretches don't read as one tile.
  sand *= mix(0.86, 1.1, broad.a);

  outColor = vec4(shadeDiffuse(vWorld, N, sand, 0.0), dist);
}
