/** Reads the water height at the camera without stalling the GPU. */
export class SurfaceProbe {
  constructor(gpu) {
    const { gl } = gpu;
    this.gpu = gpu;
    this.height = 0;
    this.sync = null;
    this.result = new Float32Array(4);
    this.target = gpu.framebuffer([gpu.texture({ width: 1, height: 1, format: 'RGBA32F', filter: 'nearest' })]);
    this.program = gpu.program('fullscreen.vert', 'probe.frag');
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 16, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gpu.track({
      destroy: () => {
        gl.deleteBuffer(this.buffer);
        if (this.sync) gl.deleteSync(this.sync);
      },
    });
  }

  update(uniforms) {
    const { gpu } = this;
    const { gl } = gpu;
    if (this.sync) {
      const status = gl.clientWaitSync(this.sync, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(this.sync);
      this.sync = null;
      if (status !== gl.WAIT_FAILED) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.result);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        if (Number.isFinite(this.result[0])) this.height = this.result[0];
      }
    }
    gpu.bind(this.target);
    this.program.use(uniforms);
    gpu.fullscreen();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }
}
