import { lerp } from '../core/math.js';
import { LENGTHS } from './spectrum.js';

/* ============================================================
   WAVE SIM — GPU wave synthesis for one context
   Spectrum animation, inverse FFT, displacement / derivative and
   foam maps, three cascades. The spectrum is built on the CPU
   (once, shared by both contexts) and uploaded here.
   water.scale (the Wave Height slider) scales the waves in the
   assemble pass, so it needs no rebuild.
   ============================================================ */
export class WaveSim {
  constructor(gpu, size) {
    this.gpu = gpu;
    this.size = size;
    this.stages = Math.log2(size);
    this.waveHeight = 0;
    this.mss = [0, 0, 0];
    this.depth = 20;

    const atlas = { width: size * LENGTHS.length, height: size, format: 'RGBA32F', filter: 'nearest' };
    this.h0 = gpu.texture(atlas);
    this.work = [0, 1].map(() => {
      const textures = [gpu.texture(atlas), gpu.texture(atlas)];
      return { textures, target: gpu.framebuffer(textures) };
    });

    const maps = {
      width: size, height: size, layers: LENGTHS.length,
      wrapS: 'repeat', mips: true, anisotropic: true,
    };
    this.displacement = gpu.texture({ ...maps, format: 'RGBA16F' });
    this.derivatives = gpu.texture({ ...maps, format: 'RGBA16F' });
    this.foam = [0, 1].map(() => gpu.texture({ ...maps, format: 'R16F' }));
    this.foamIndex = 0;
    this.outputs = this.foam.map((foam) => LENGTHS.map((_, layer) => gpu.framebuffer([
      { texture: this.displacement, layer },
      { texture: this.derivatives, layer },
      { texture: foam, layer },
    ])));

    this.animateProgram = gpu.program('fullscreen.vert', 'wave-animate.frag');
    this.fftProgram = gpu.program('fullscreen.vert', 'wave-fft.frag');
    this.assembleProgram = gpu.program('fullscreen.vert', 'wave-assemble.frag');
  }

  uploadSpectrum({ data, mss, waveHeight, depth }) {
    this.h0.upload(data);
    this.mss = mss;
    this.waveHeight = waveHeight;
    this.depth = depth;
  }

  /* water: { scale, choppiness, foam } */
  update(time, dt, water) {
    const { gpu, size } = this;
    const { gl } = gpu;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    let current = 0;
    gpu.bind(this.work[current].target);
    this.animateProgram.use({
      uH0: this.h0, uN: size, uLengths: LENGTHS, uTime: time, uWaterDepth: this.depth,
    });
    gpu.fullscreen();

    for (let axis = 0; axis < 2; axis++) {
      for (let stage = 0; stage < this.stages; stage++) {
        const source = this.work[current].textures;
        current = 1 - current;
        gpu.bind(this.work[current].target);
        this.fftProgram.use({
          uSource0: source[0], uSource1: source[1], uN: size, uSpan: 1 << stage, uAxis: axis,
        });
        gpu.fullscreen();
      }
    }

    const previous = this.foam[this.foamIndex];
    this.foamIndex = 1 - this.foamIndex;
    const [field0, field1] = this.work[current].textures;
    const threshold = lerp(0.62, 0.2, water.foam / 2);
    for (let layer = 0; layer < LENGTHS.length; layer++) {
      gpu.bind(this.outputs[this.foamIndex][layer]);
      this.assembleProgram.use({
        uField0: field0,
        uField1: field1,
        uPreviousFoam: previous,
        uN: size,
        uLayer: layer,
        uWaveScale: water.scale,
        uChoppiness: water.choppiness,
        uFoamThreshold: layer === 2 ? threshold * 1.25 : threshold,
        uFoamGain: water.foam > 0 ? 22 * dt : 0,
        uFoamKeep: Math.exp(-dt * [0.32, 0.55, 1.1][layer]),
      });
      gpu.fullscreen();
    }
    this.displacement.generateMips();
    this.derivatives.generateMips();
    this.currentFoam.generateMips();
  }

  get currentFoam() {
    return this.foam[this.foamIndex];
  }
}
