#include <terrain>

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;

out vec3 vWorld;
out vec3 vNormal;
out vec3 vLocal;
out float vTint;

const int SCHOOL = 80;
const float AREA = 150.0;

void main() {
  int school = gl_InstanceID / SCHOOL;
  float s0 = ihash(ivec2(school, 901));
  float s1 = ihash(ivec2(school, 902));
  float s2 = ihash(ivec2(school, 903));
  float f0 = ihash(ivec2(gl_InstanceID, 11));
  float f1 = ihash(ivec2(gl_InstanceID, 12));
  float f2 = ihash(ivec2(gl_InstanceID, 13));
  float f3 = ihash(ivec2(gl_InstanceID, 14));

  // Schools circle fixed points that wrap around the camera.
  vec2 home = vec2(s0, s1) * AREA;
  home = uCam.xz + mod(home - uCam.xz + AREA * 0.5, AREA) - AREA * 0.5;
  float turn = school % 2 == 0 ? 1.0 : -1.0;
  float radius = 7.0 + 8.0 * s2 + (f1 - 0.5) * 5.5 + sin(uTime * 0.31 + f0 * TAU) * 0.6;
  float angle = turn * uTime * (0.12 + 0.05 * s1) + s0 * TAU + (f0 - 0.5) * 1.5
              + sin(uTime * 0.23 + f2 * TAU) * 0.05;
  vec2 around = vec2(cos(angle), sin(angle));
  vec2 heading = vec2(-around.y, around.x) * turn;
  vec2 xz = home + around * radius;

  float level = mix(terrainHeight(home) + 2.0, -2.5, 0.25 + 0.5 * s2);
  float y = level + (f2 - 0.5) * 3.2 + sin(uTime * 0.6 + f3 * TAU) * 0.35;
  y = min(max(y, terrainHeight(xz) + 0.6), -1.2);

  float size = mix(0.26, 0.48, f3) * mix(0.8, 1.5, s1);
  vec3 forward = vec3(heading.x, 0.0, heading.y);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 side = cross(forward, up);

  // The swimming wave grows from head to tail.
  float tail = sq(0.5 - aPos.x);
  float beat = uTime * (7.0 + 3.0 * f1) + f0 * TAU;
  float bend = sin(beat + aPos.x * 5.0) * 0.12 * tail;
  float bendSlope = cos(beat + aPos.x * 5.0) * 0.6 * tail;

  vec3 p = aPos + vec3(0.0, 0.0, bend);
  vec3 n = normalize(aNormal + vec3(-bendSlope * aNormal.z, 0.0, 0.0));
  vWorld = vec3(xz.x, y, xz.y) + (forward * p.x + up * p.y + side * p.z) * size;
  vNormal = forward * n.x + up * n.y + side * n.z;
  vLocal = aPos;
  vTint = s0;
  gl_Position = uViewProj * vec4(vWorld, 1.0);
}
