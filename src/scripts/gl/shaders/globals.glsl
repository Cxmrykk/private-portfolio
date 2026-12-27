#include <common>

// Per-frame uniforms shared by every pass. Unused ones are stripped at link time.
uniform float uTime;
uniform vec3 uCam;
uniform mat4 uView;
uniform mat4 uViewProj;
uniform vec3 uCamFwd;
uniform vec3 uCamRight; // scaled by tan(half horizontal fov)
uniform vec3 uCamUp;    // scaled by tan(half vertical fov)
uniform float uNear;
uniform vec2 uInvRes;
uniform float uSide;     // 1 above water, -1 below, 0 close to the surface
uniform float uSurfaceY; // water height at the camera

uniform vec3 uLengths;
uniform float uFftN;
uniform float uCellK;
uniform float uLeafCell;
uniform vec3 uMss;
uniform float uBaseMss;
uniform float uWaveHeight;
uniform float uWaterDepth;

uniform vec3 uSunDir;        // the sun itself
uniform vec3 uSunDiscColor;  // sunlight at sea level, for the disc and glints
uniform vec3 uMoonDir;
uniform vec3 uMoonDiscColor; // moonlight at sea level, for glints and the halo
uniform float uMoonVis;      // 0 until the night palette takes over
uniform float uNightW;       // night weight: stars, airglow, night grading
uniform vec3 uLightDir;      // key light (sun, or moon at night), kept above the horizon
uniform vec3 uSunColor;      // key light colour
uniform vec3 uSunWater;      // key light after refraction
uniform vec3 uSunWaterColor; // key light just below the surface
uniform vec3 uAbsorb;
uniform vec3 uScatter;
uniform float uCloudCover;
uniform vec2 uCloudDrift;

uniform sampler2DArray uDisp;  // xyz displacement, w = dDz/dx
uniform sampler2DArray uDeriv; // dDy/dx, dDy/dz, dDx/dx, dDz/dz
uniform sampler2DArray uFoam;
uniform sampler2D uEnv;
uniform sampler2D uAtmo;
uniform sampler2D uNoise;
uniform sampler2D uCaustic;

vec3 cameraRay(vec2 uv) {
  vec2 p = uv * 2.0 - 1.0;
  return normalize(uCamFwd + uCamRight * p.x + uCamUp * p.y);
}

// Night vision, applied to linear HDR light before the tone map: as
// the light fades the eye loses colour and its sensitivity shifts
// towards blue (the Purkinje effect). Used by the final pass and the
// glass, so both grade alike.
const float NIGHT_GRADE = 0.65;

vec3 nightGrade(vec3 c) {
  if (uNightW <= 0.0) return c;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 scotopic = l * vec3(0.62, 0.78, 1.0) * 1.08;
  return mix(c, scotopic, uNightW * NIGHT_GRADE);
}
