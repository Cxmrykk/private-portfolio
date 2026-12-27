#include <env>
#include <water-optics>
#include <glass-tint>
#include <glass-lights>

// ============================================================
// GLASS — ray-traced glass panels over the finished ocean image
// Every panel is a solid slab: its DOM rounded rectangle, extruded
// to a thickness and rounded off at the front and back edges with
// a quarter-round bevel (a signed distance field, as in the glass
// demo). Per pixel:
//   front    the slab's surface under this pixel (analytic), seen
//            from an eye above the screen centre
//   reflect  Fresnel reflection of the sky / sea / studio lights,
//            plus the sun and moon as glints (the full scene model
//            on the bevels; one blurred lookup on the flat face,
//            where only 4% is reflected)
//   refract  the ray enters, is traced through the slab (sphere
//            tracing the SDF), refracts out with one index per
//            spectral sample (dispersion) or reflects internally,
//            up to BOUNCES times. Rays leaving the back see the
//            water a little behind the glass, projected back to the
//            screen.
// Rays start a quarter pixel inside the glass, well past the
// march's hit distance, so the trace never mistakes the surface it
// just entered for its exit. A ray that runs out of steps carries
// straight on rather than leaving a gap.
// Flat-face pixels take an exact shortcut: front plane to back
// plane, one lookup. Clear glass leaves the water behind it
// untouched apart from Fresnel loss; nothing is painted over it.
// The old site's layering is kept on top: cast shadow and rim
// caustic outside the panel, frost on gel buttons and dyed cards,
// season dyes and sheen.
// uLayerRender 0 writes the base canvas (image + low glass);
// 1 writes the transparent UI canvas (premultiplied alpha).
// ============================================================

in vec2 vUV;
out vec4 outColor;

uniform sampler2D uImage;     // display image, 3 mip levels
uniform float uImageLod;      // log2(image size / canvas size), <= 0
uniform int   uLayerRender;
uniform float uPx;            // canvas px per CSS px
uniform float uDive;
uniform vec3  uPrimaryCol;
uniform float uEnvLight;

uniform int  uGlassCount;
uniform vec4 uGlassRects[MAX_GLASS];   // x, y, w, h (canvas px, y up)
uniform vec4 uGlassParams[MAX_GLASS];  // radius, type, 0, opacity
uniform vec4 uGlassTints[MAX_GLASS];   // dye r, g, b, strength

#define GLASS_IOR   1.52
#define GLASS_F0    0.0426
#define DISPERSION  0.035
#define BOUNCES     2
#define SPECTRAL    3
#define MARCH_STEPS 32
#define MARCH_HIT   0.02     // px: the march has reached the surface
#define MARCH_MIN   0.05     // px: smallest march step
#define INSET       0.25     // px: how far inside the glass each ray starts
#define EYE_HEIGHT  2.0      // eye above the screen, in screen heights
#define BACKDROP_PX 40.0     // CSS px from the back face to the water it shows
#define REFLECT_SAT 0.6

vec3 gRight = vec3(1.0, 0.0, 0.0);
vec3 gUp = vec3(0.0, 1.0, 0.0);

/* glass space (x right, y up, z toward the viewer) → world */
vec3 toWorld(vec3 g) {
  return normalize(gRight * g.x + gUp * g.y - uCamFwd * g.z);
}

/* rounded-rect signed distance with outward gradient */
float sdRect(vec2 p, vec2 hs, float r, out vec2 grad) {
  vec2 q = abs(p) - hs + vec2(r);
  float d = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  vec2 s = sign(p);
  if (max(q.x, q.y) > 0.0) grad = s * normalize(max(q, 0.0));
  else grad = (q.x > q.y) ? vec2(s.x, 0.0) : vec2(0.0, s.y);
  return d;
}

float sdRect2(vec2 p, vec2 hs, float r) {
  vec2 q = abs(p) - hs + vec2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

/* g = (half width, half height, corner radius, thickness); front face at z = 0 */
float sdSlab(vec3 x, vec4 g, float bev) {
  float d2 = sdRect2(x.xy, g.xy, g.z);
  vec2 w = vec2(d2 + bev, abs(x.z + 0.5 * g.w) - (0.5 * g.w - bev));
  return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - bev;
}

vec3 slabNormal(vec3 x, vec4 g, float bev) {
  vec2 e = vec2(1.0, -1.0) * 0.25;
  return normalize(e.xyy * sdSlab(x + e.xyy, g, bev) + e.yyx * sdSlab(x + e.yyx, g, bev)
                 + e.yxy * sdSlab(x + e.yxy, g, bev) + e.xxx * sdSlab(x + e.xxx, g, bev));
}

struct View {
  vec2  center;    // panel centre, canvas px
  vec3  eye;       // eye position, canvas px
  float back;      // depth of the water plane (local z, < 0)
  float lod;       // frost level of every backdrop lookup
  float covered;   // share of this pixel already under another panel
  vec3  under;     // what is already composited here (nested glass)
  vec3  straight;  // the image straight behind this pixel, at lod
  float limit;     // largest backdrop shift, px
};

vec3 lookAround(vec3 g) {
  return toDisplay(sceneRadianceFast(toWorld(g)));
}

/* What a ray leaving the back of the glass at local q, direction r, sees */
vec3 backdrop(View v, vec3 q, vec3 r) {
  float t = (v.back - q.z) / min(r.z, -1e-3);
  vec3 h = q + r * t;
  vec3 hw = vec3(h.xy + v.center, h.z);
  float tau = v.eye.z / (v.eye.z - hw.z);
  vec2 s = v.eye.xy + (hw.xy - v.eye.xy) * tau;
  vec2 fc = gl_FragCoord.xy;
  s = fc + clamp(s - fc, vec2(-v.limit), vec2(v.limit));
  vec2 res = 1.0 / uInvRes;
  float off = length(max(max(-s, s - res), 0.0));
  vec3 img = textureLod(uImage, clamp(s * uInvRes, 0.5 * uInvRes, 1.0 - 0.5 * uInvRes), v.lod).rgb;
  img = mix(img, v.under + (img - v.straight), v.covered);
  if (off > 0.0) img = mix(img, lookAround(r), smoothstep(0.0, 40.0 * uPx, off));
  return img;
}

vec3 exitView(View v, vec3 q, vec3 r) {
  float into = smoothstep(0.0, 0.08, -r.z);
  vec3 c = into > 0.0 ? backdrop(v, q, r) : vec3(0.0);
  if (into < 1.0) c = mix(lookAround(r), c, into);
  return c;
}

/* Traces the refracted ray through the slab.
   trans: transmitted light (display), glow: light sources seen through
   the bevels (HDR), path: total length travelled inside (px). */
void traceSlab(View v, vec3 X, vec3 D, vec3 N, vec4 g, float bev, bool bevel, float blur2,
               out vec3 trans, out vec3 glow, out float path) {
  trans = vec3(0.0);
  glow = vec3(0.0);
  path = 0.0;
  vec3 dir = refract(D, N, 1.0 / GLASS_IOR);
  vec3 org = X - N * INSET;
  float thr = 1.0;

  for (int k = 0; k < BOUNCES; k++) {
    vec3 q = org;
    vec3 n2 = vec3(0.0, 0.0, -1.0);
    float l = 0.0;
    bool planar = false;

    if (!bevel && k == 0 && dir.z < -0.2) {
      l = (org.z + g.w) / -dir.z;
      q = org + dir * l;
      planar = sdRect2(q.xy, g.xy, g.z) + bev < 0.0;
    }
    if (!planar) {
      bool hit = false;
      l = 0.0;
      for (int m = 0; m < MARCH_STEPS; m++) {
        float d = -sdSlab(org + dir * l, g, bev);
        if (d < MARCH_HIT) { hit = true; break; }
        l += max(d, MARCH_MIN);
      }
      if (!hit) {
        /* Out of steps: carry straight on rather than leave a gap */
        trans += thr * exitView(v, org + dir * l, dir);
        path += l;
        break;
      }
      q = org + dir * l;
      n2 = slabNormal(q, g, bev);
    }
    path += l;

    vec3 outDir = refract(dir, -n2, GLASS_IOR);
    bool escapes = dot(outDir, outDir) > 0.0;
    float F2 = escapes
      ? GLASS_F0 + (1.0 - GLASS_F0) * pow(1.0 - clamp(dot(outDir, n2), 0.0, 1.0), 5.0)
      : 1.0;

    if (escapes) {
      vec3 seen;
      if (planar) {
        seen = exitView(v, q, outDir);
      } else {
        vec3 sum = vec3(0.0), ws = vec3(0.0);
        for (int s = 0; s < SPECTRAL; s++) {
          float w = (float(s) + 0.5) / float(SPECTRAL);
          vec3 x = (w - vec3(0.1, 0.5, 0.9)) / 0.28;
          vec3 wt = exp(-x * x);
          vec3 r = refract(dir, -n2, GLASS_IOR + DISPERSION * (2.0 * w - 1.0));
          sum += wt * (dot(r, r) > 0.0 ? exitView(v, q, normalize(r)) : exitView(v, q, outDir));
          ws += wt;
        }
        seen = sum / ws;
        float turn = length(outDir - D);
        glow += thr * (1.0 - F2) * glassSources(toWorld(outDir), blur2 * 1.5625)
              * smoothstep(0.02, 0.12, turn);
      }
      trans += thr * (1.0 - F2) * seen;
    }

    thr *= F2;
    if (planar || thr < 0.03) break;
    dir = reflect(dir, n2);
    org = q - n2 * INSET;
  }
}

/* Screen position of the key light (or the refracted light under water) */
vec2 lightScreenPos(vec2 res) {
  vec3 L = normalize(mix(uLightDir, uSunWater, uUnder));
  float z = max(dot(L, uCamFwd), 0.05);
  vec2 ndc = vec2(dot(L, gRight) / length(uCamRight), dot(L, gUp) / length(uCamUp)) / z;
  return (ndc * 0.5 + 0.5) * res;
}

/* tint:  the gel button's own dye gradient (type 1)
   thick: slab thickness, in bevel widths beyond one */
void material(float type, vec2 lu, out vec3 tint, out float tintW, out float frostLod,
              out float shadowW, out float bevK, out float thick) {
  tint = vec3(1.0);
  tintW = 0.0;
  if (type < 0.5) {
    frostLod = 0.0; shadowW = 0.22; bevK = 0.30; thick = 1.6;
  } else if (type < 1.5) {
    // Classic two-tone aqua gel: light upper half, deeper lower half.
    float y = clamp(lu.y, 0.0, 1.0);
    vec3 c1 = vec3(0.56, 0.86, 1.00), c2 = vec3(0.18, 0.65, 0.91);
    vec3 c3 = vec3(0.05, 0.46, 0.75), c4 = vec3(0.04, 0.37, 0.63);
    tint = y > 0.52 ? mix(c2, c1, (y - 0.52) / 0.48) : mix(c4, c3, y / 0.52);
    frostLod = 0.6; shadowW = 0.26; bevK = 0.50; thick = 1.2;
  } else if (type < 2.5) {
    frostLod = 0.0; shadowW = 0.16; bevK = 0.50; thick = 1.2;
  } else {
    frostLod = 0.0; shadowW = 0.08; bevK = 0.22; thick = 1.2;
  }
}

void main() {
  vec2 fc = gl_FragCoord.xy;
  vec2 res = 1.0 / uInvRes;
  vec2 texel = uInvRes;
  float margin = 28.0 * uPx;

  if (uLayerRender == 1) {
    bool near = false;
    for (int i = 0; i < MAX_GLASS; i++) {
      if (i >= uGlassCount) break;
      vec4 rect = uGlassRects[i];
      vec2 q = abs(fc - rect.xy - rect.zw * 0.5) - rect.zw * 0.5;
      if (max(q.x, q.y) < margin) { near = true; break; }
    }
    if (!near) discard;
  }

  gRight = normalize(uCamRight);
  gUp = normalize(uCamUp);

  float dive = clamp(uDive, 0.0, 1.0);
  float diveFade = smoothstep(0.0, 0.5, dive);
  float oShare = (uLayerRender == 0) ? 1.0 : 0.45;

  float shadowReach = 14.0 * uPx;
  float reach = shadowReach + 8.0 * uPx;

  /* Per-pixel lighting, set up on the first panel within reach */
  bool  perPixelReady = false;
  vec2  sunPx = vec2(0.0);
  vec3  sunCol = vec3(0.0);
  vec3  hiCol = vec3(0.0);
  float lightI = 0.0;
  float sunNear = 0.0;
  vec3  Hsun = vec3(0.0, 0.0, 1.0);
  vec3  Hsun2 = vec3(0.0, 0.0, 1.0);
  vec3  eye = vec3(0.0);

  vec3  col = vec3(0.0);
  float alpha = 0.0;
  float covered = 0.0;

  if (uLayerRender == 0) {
    col = textureLod(uImage, fc * texel, 0.0).rgb;
  }

  for (int i = 0; i < MAX_GLASS; i++) {
    if (i >= uGlassCount) break;
    vec4  rect = uGlassRects[i];
    float r    = uGlassParams[i].x;
    float type = uGlassParams[i].y;
    float op   = uGlassParams[i].w;
    vec3  dye  = uGlassTints[i].rgb;
    float tk   = uGlassTints[i].a;

    vec2 hs = rect.zw * 0.5;
    vec2 center = rect.xy + hs;
    vec2 p = fc - center;

    vec2 q = abs(p) - hs;
    if (max(q.x, q.y) > reach) continue;

    if (!perPixelReady) {
      perPixelReady = true;
      sunPx = lightScreenPos(res);
      sunCol = mix(uPrimaryCol, vec3(0.72, 0.95, 1.00) * uEnvLight, diveFade);
      hiCol = mix(sunCol, vec3(1.0), 0.7);
      lightI = uEnvLight;

      vec3 Ls  = normalize(vec3(sunPx - fc, 900.0 * uPx));
      Hsun     = normalize(Ls + vec3(0.0, 0.0, 1.0));
      vec3 Ls2 = normalize(vec3(fc - sunPx, 900.0 * uPx));
      Hsun2    = normalize(Ls2 + vec3(0.0, 0.0, 1.0));
      sunNear  = exp(-length(sunPx - fc) / (1100.0 * uPx));

      eye = vec3(res * 0.5, EYE_HEIGHT * res.y);
    }

    vec2  grad;
    float dist = sdRect(p, hs, r, grad);
    float inside = 1.0 - smoothstep(-0.5, 0.5, dist);
    float mask = inside * op;
    vec2  lu = (fc - rect.xy) / rect.zw;
    vec2  pn = p / hs;
    vec2  L2 = normalize(sunPx - center + vec2(0.0, 0.001));

    vec3 tint; float tintW, frostLod, shadowW, bevK, thick;
    material(type, lu, tint, tintW, frostLod, shadowW, bevK, thick);

    /* Gel buttons: the blue gradient is the glass's own dye */
    if (type > 0.5 && type < 1.5) {
      dye = tint;
      tk = 1.0;
    }

    float lI  = lightI;
    float bev = clamp(min(hs.x, hs.y) * bevK, 6.0 * uPx, 30.0 * uPx);

    /* Cast shadow and focused rim light, outside the panel only */
    if (shadowW > 0.0 && inside < 1.0) {
      vec2  gS;
      float dS = sdRect(p + L2 * 3.0 * uPx, hs, r, gS);
      float outsideW = op * (1.0 - inside);
      float shadow = (1.0 - smoothstep(-1.0, shadowReach, dS)) * shadowW * outsideW;
      float focus  = exp(-pow((dS - 5.0 * uPx) / (4.0 * uPx), 2.0))
                   * clamp(dot(gS, -L2), 0.0, 1.0) * shadowW * 0.9 * outsideW * lI;
      col *= tintShadow(shadow, dye, tk);
      col += sunCol * focus * tintSpill(dye, tk);
      if (uLayerRender == 1) alpha = shadow + alpha * (1.0 - shadow);
    }

    if (mask <= 0.0005) continue;

    /* ---- the front surface under this pixel ---- */
    float T = bev * (1.0 + thick);
    vec4  g = vec4(hs, r, T);
    float u = dist + bev;            // depth into the bevel band
    bool  bevel = u > 0.0;
    float s = clamp(u / bev, 0.0, 1.0);
    float face = 1.0 - s;

    vec3  N = vec3(0.0, 0.0, 1.0);
    float zf = 0.0;
    if (bevel) {
      float uu = min(u, bev * 0.995);
      float h = sqrt(max(bev * bev - uu * uu, 0.0));
      N = normalize(vec3(grad * uu, h));
      zf = h - bev;
    }
    vec3  D = normalize(vec3(fc, zf) - eye);
    float cosI = clamp(dot(-D, N), 0.0, 1.0);
    float F1 = GLASS_F0 + (1.0 - GLASS_F0) * pow(1.0 - cosI, 5.0);

    /* ---- transmission: traced through the slab ---- */
    float lod = max(tintFrostLod(frostLod, tk) * face + uImageLod, 0.0);
    vec3  straight = textureLod(uImage, fc * texel, lod).rgb;
    View  v = View(center, eye, -T - BACKDROP_PX * uPx, lod, covered, col, straight, 3.0 * bev);
    float blur2 = bevel ? 1.0 / (bev * bev) : 1e-4;

    vec3  trans, glowT;
    float path;
    traceSlab(v, vec3(p, zf), D, N, g, bev, bevel, blur2, trans, glowT, path);

    float wT = tintW, wO = (1.0 - tintW) * oShare;
    float srcA = wT + wO;
    vec3  body = (tint * wT + trans * wO) / srcA;

    body *= pow(vec3(0.985, 1.0, 0.995), vec3(path / T));   // faint green of real glass
    float extra = max(path / T - 1.0, 0.0);

    /* dyed glass: colourised face, in-scatter glow, absorbing long paths */
    body = tintBody(body, dye, tk, face, extra, lI);

    vec3  Nf    = normalize(vec3(pn * 0.10, 1.0));
    float sheen = pow(clamp(dot(Nf, Hsun), 0.0, 1.0), 6.0) * 0.16 * lI * (0.4 + 0.6 * sunNear) * face;
    body += hiCol * sheen;

    /* ---- reflection ---- */
    vec3 Rg = reflect(D, N);
    vec3 Rw = toWorld(Rg);
    vec3 env = bevel ? toDisplay(sceneRadiance(Rw, 0.5)) : toDisplay(sceneRadianceFast(Rw));
    env = mix(vec3(tintLuma(env)), env, REFLECT_SAT);
    env += studio(Rg) * (0.35 + 0.65 * uEnvLight);
    env = tintRim(env, dye, tk * s);

    vec3 color = mix(body, env, F1);
    vec3 spec = vec3(0.0);

    if (bevel) {
      float sil = exp(-pow((dist + 0.5 * uPx) / (0.8 * uPx), 2.0));
      color *= 1.0 - sil * 0.18;

      float ndh   = clamp(dot(N, Hsun),  0.0, 1.0);
      float ndh2  = clamp(dot(N, Hsun2), 0.0, 1.0);
      float specS = (pow(ndh, 90.0) * 1.10 + pow(ndh, 12.0) * 0.22 + pow(ndh, 3.0) * 0.06) * s;
      float specB = (pow(ndh2, 60.0) * 0.30 + pow(ndh2, 10.0) * 0.06) * s;
      spec = hiCol * (specS + specB) * lI * (0.45 + 0.55 * sunNear) * 0.5;

      /* ---- glints: the sun, moon and beams through and off the bevels ---- */
      vec3 glow = F1 * glassSources(Rw, blur2 * 4.0) + glowT * mix(vec3(1.0), dye, tk);
      vec3 gD = toDisplay(glow) * smoothstep(0.05, 0.3, s);
      spec += gD * (1.0 - clamp(color + spec, 0.0, 1.0));
    }

    if (uLayerRender == 0) {
      col = mix(col, color + spec, mask);
    } else {
      float sa = srcA * mask;
      vec3  sc = color * sa + spec * mask;
      col   = sc + col * (1.0 - sa);
      alpha = sa + alpha * (1.0 - sa);
    }
    if (type < 0.5 || type > 2.5) covered = max(covered, mask);
  }

  if (uLayerRender == 1) {
    alpha = clamp(max(alpha, max(col.r, max(col.g, col.b))), 0.0, 1.0);
    outColor = vec4(min(col, vec3(1.0)), alpha);
  } else {
    outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
}

