/* ============================================================
   SHADER SOURCES — every *.glsl file in this folder, bundled raw
   #include <name> expands ./name.glsl once per shader (later
   includes of the same file are dropped). Defines are written
   after the header.
   ============================================================ */
const files = import.meta.glob('./*.glsl', { query: '?raw', import: 'default', eager: true });

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
`;

function resolve(name, seen) {
  const source = files[`./${name}.glsl`];
  if (source === undefined) throw new Error(`Shader file not found: ${name}.glsl`);
  return source.replace(/^[ \t]*#include <([\w.-]+)>[ \t]*\r?$/gm, (_, included) => {
    if (seen.has(included)) return '';
    seen.add(included);
    return resolve(included, seen);
  });
}

/** Full GLSL source for a shader. Each #include <name> is expanded once. */
export function shaderSource(name, defines = {}) {
  const lines = Object.entries(defines).map(([key, value]) => `#define ${key} ${value}`);
  return `${HEADER}${lines.join('\n')}\n${resolve(name, new Set())}`;
}
