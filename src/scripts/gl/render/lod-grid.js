import { boxVisible } from '../core/math.js';
import { gridGeometry } from './geometry.js';

const CAPACITY = 4096;

/**
 * Quadtree of instanced patches with distance-based vertex morphing.
 *
 * A node of size s splits when it is closer than 2s, and a level stays in use up
 * to 4s. With those ratios neighbours differ by at most one level, and the finer
 * one is fully morphed to the coarser grid along the shared edge. No cracks.
 */
export class LodGrid {
  constructor(gpu, { cells, leaf, levels, rootRadius }) {
    this.gpu = gpu;
    this.cells = cells;
    this.top = levels - 1;
    this.rootSize = leaf * 2 ** this.top;
    this.rootRadius = rootRadius;
    this.nodes = new Float32Array(CAPACITY * 4);
    this.count = 0;
    const { vertices, indices } = gridGeometry(cells);
    this.mesh = gpu.mesh({
      attributes: [
        { location: 0, size: 2, data: vertices },
        { location: 1, size: 4, data: this.nodes, divisor: 1, dynamic: true },
      ],
      indices,
    });
  }

  select(camera, planes, { planeY, minY, maxY, margin }) {
    this.count = 0;
    this.planes = planes;
    this.cx = camera[0];
    this.cz = camera[2];
    this.height = camera[1] - planeY;
    this.minY = minY;
    this.maxY = maxY;
    this.margin = margin;
    this.planeY = planeY;

    const size = this.rootSize;
    const rx = Math.floor(this.cx / size);
    const rz = Math.floor(this.cz / size);
    for (let z = -this.rootRadius; z <= this.rootRadius; z++) {
      for (let x = -this.rootRadius; x <= this.rootRadius; x++) {
        this.visit((rx + x) * size, (rz + z) * size, size, this.top);
      }
    }

    const { gl } = this.gpu;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh.buffers[1]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.nodes, 0, this.count * 4);
  }

  visit(x, z, size, level) {
    const m = this.margin;
    if (!boxVisible(this.planes, x - m, this.minY, z - m, x + size + m, this.maxY, z + size + m)) return;
    const dx = Math.max(x - this.cx, 0, this.cx - x - size);
    const dz = Math.max(z - this.cz, 0, this.cz - z - size);
    const distance = Math.hypot(dx, dz, this.height);
    if (level > 0 && distance < 2 * size) {
      const half = size / 2;
      this.visit(x, z, half, level - 1);
      this.visit(x + half, z, half, level - 1);
      this.visit(x, z + half, half, level - 1);
      this.visit(x + half, z + half, half, level - 1);
      return;
    }
    if (this.count >= CAPACITY) return;
    const i = this.count * 4;
    this.nodes[i] = x;
    this.nodes[i + 1] = z;
    this.nodes[i + 2] = size;
    this.nodes[i + 3] = level === this.top ? 1e9 : 4 * size;
    this.count += 1;
  }

  get uniforms() {
    return { uGridCells: this.cells, uGridY: this.planeY };
  }

  draw() {
    this.mesh.draw(undefined, this.count);
  }
}
