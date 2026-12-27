import { mulberry32 } from '../core/math.js';

/** Flat grid with integer coordinates 0..cells. Triangles face +y. */
export function gridGeometry(cells) {
  const side = cells + 1;
  const vertices = new Float32Array(side * side * 2);
  const IndexArray = side * side > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArray(cells * cells * 6);
  let v = 0;
  for (let z = 0; z < side; z++) {
    for (let x = 0; x < side; x++) {
      vertices[v++] = x;
      vertices[v++] = z;
    }
  }
  let i = 0;
  for (let z = 0; z < cells; z++) {
    for (let x = 0; x < cells; x++) {
      const a = z * side + x;
      const b = a + side;
      indices[i++] = a;
      indices[i++] = b;
      indices[i++] = a + 1;
      indices[i++] = a + 1;
      indices[i++] = b;
      indices[i++] = b + 1;
    }
  }
  return { vertices, indices };
}

/** Unit-length fish pointing along +x. */
export function fishGeometry() {
  const stations = [
    [0.5, 0.004, 0.004], [0.43, 0.062, 0.036], [0.3, 0.125, 0.062], [0.1, 0.155, 0.07],
    [-0.1, 0.118, 0.052], [-0.26, 0.058, 0.026], [-0.37, 0.026, 0.011],
  ];
  const ring = 10;
  const positions = [];
  const normals = [];
  const indices = [];
  for (const [x, h, w] of stations) {
    for (let s = 0; s < ring; s++) {
      const angle = (s / ring) * Math.PI * 2;
      const c = Math.cos(angle);
      const d = Math.sin(angle);
      positions.push(x, c * h, d * w);
      const ny = c / h;
      const nz = d / w;
      const length = Math.hypot(ny, nz);
      normals.push(0, ny / length, nz / length);
    }
  }
  for (let r = 0; r < stations.length - 1; r++) {
    for (let s = 0; s < ring; s++) {
      const a = r * ring + s;
      const b = r * ring + ((s + 1) % ring);
      indices.push(a, a + ring, b, b, a + ring, b + ring);
    }
  }
  const fin = (points) => {
    const base = positions.length / 3;
    for (const [x, y] of points) {
      positions.push(x, y, 0);
      normals.push(0, 0, 1);
    }
    for (let i = 1; i < points.length - 1; i++) indices.push(base, base + i, base + i + 1);
  };
  fin([[-0.35, 0], [-0.53, 0.155], [-0.46, 0], [-0.53, -0.155]]); // tail
  fin([[0.14, 0.145], [-0.1, 0.225], [-0.16, 0.09]]); // dorsal
  fin([[0.02, -0.14], [-0.09, -0.2], [-0.12, -0.1]]); // anal
  return {
    attributes: [
      { location: 0, size: 3, data: new Float32Array(positions) },
      { location: 1, size: 3, data: new Float32Array(normals) },
    ],
    indices: new Uint16Array(indices),
  };
}

export function particleGeometry(count) {
  const random = mulberry32(77);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  return { attributes: [{ location: 0, size: 4, data: seeds }], vertexCount: count };
}

/** One quad per bubble; instance data (xyz rel. camera, radius) is rewritten each frame. */
export function bubbleGeometry(count) {
  return {
    attributes: [
      { location: 0, size: 2, data: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]) },
      { location: 1, size: 4, data: new Float32Array(count * 4), divisor: 1, dynamic: true },
    ],
    indices: new Uint16Array([0, 1, 2, 2, 1, 3]),
  };
}
