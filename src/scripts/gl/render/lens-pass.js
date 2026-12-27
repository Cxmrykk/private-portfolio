/* ============================================================
   LENS PASS — draws the drops of gl/lens-water.js into the lens
   field (targets.lens): one quad per drop, added together, so
   neighbouring drops join like real water. The tone-map pass
   turns the field into refraction (shaders/lens-water.glsl).
   ============================================================ */
import { LENS_MAX_DROPS } from '../lens-water.js';

export class LensPass {
  constructor(gpu) {
    this.gpu = gpu;
    this.program = gpu.program('lens.vert', 'lens.frag');
    this.mesh = gpu.mesh({
      attributes: [
        { location: 0, size: 2, data: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]) },
        { location: 1, size: 4, data: new Float32Array(LENS_MAX_DROPS * 4), divisor: 1, dynamic: true },
        { location: 2, size: 4, data: new Float32Array(LENS_MAX_DROPS * 4), divisor: 1, dynamic: true },
      ],
      indices: new Uint16Array([0, 1, 2, 2, 1, 3]),
    });
  }

  /* lens: a LensWater */
  draw(target, lens) {
    const { gpu, mesh } = this;
    const { gl } = gpu;
    gpu.bind(target);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (lens.count <= 0) return;

    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffers[1]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, lens.shape, 0, lens.count * 4);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffers[2]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, lens.form, 0, lens.count * 4);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    this.program.use({ uAspect: target.width / target.height });
    mesh.draw(gl.TRIANGLES, lens.count);
    gl.disable(gl.BLEND);
  }
}
