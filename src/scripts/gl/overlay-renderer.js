/* ============================================================
   OVERLAY RENDERER — the UI canvas above the page
   Draws only the glass of the header and the water controls. It
   does not simulate or render the ocean: each frame it copies the
   base canvas's finished image (drawn moments before, in the same
   task) into a texture and refracts that. Its own small sky map
   supplies reflections, refreshed every few frames.

   Only the pixels around the panels are shaded (scissor boxes from
   glass-pack.js); everything else stays transparent.
   ============================================================ */
import { Gpu } from './core/gl.js';
import { MAX_GLASS, createGlassPack, packGlass } from './render/glass-pack.js';
import { cameraUniforms, glassUniforms } from './render/frame-uniforms.js';
import { SUN_INTENSITY } from './lighting.js';

const ENV_INTERVAL = 6;
const BOX_PAD = 3;
const IMAGE_LEVELS = 3;

export class OverlayRenderer {
  constructor(box, { maxPixels = Infinity } = {}) {
    this.box = box;
    this.maxPixels = maxPixels;
    this.gpu = new Gpu(box.canvas, { alpha: true });
    this.initialized = false;
    this.failed = false;
    this.skyVersion = -1;
    this.envFrame = 0;
    this.image = null;
    this.pack = createGlassPack();

    try {
      this.build();
    } catch (error) {
      this.gpu.dispose();
      throw error;
    }
  }

  build() {
    const { gpu } = this;
    this.noise = gpu.texture({
      width: 512, height: 512, format: 'RGBA8', wrapS: 'repeat', mips: true, anisotropic: true,
    });
    this.atmosphere = gpu.texture({
      width: 128, height: 64, format: 'RGBA16F', wrapS: 'repeat', wrapT: 'clamp',
    });
    this.environment = gpu.texture({
      width: 256, height: 128, format: 'RGBA16F', wrapS: 'repeat', wrapT: 'clamp', mips: true,
    });
    this.atmosphereTarget = gpu.framebuffer([this.atmosphere]);
    this.environmentTarget = gpu.framebuffer([this.environment]);

    const full = (fragment, defines) => gpu.program('fullscreen.vert', fragment, defines);
    this.programs = {
      atmosphere: full('atmosphere.frag'),
      environment: full('environment.frag'),
      glass: full('glass.frag', { MAX_GLASS }),
    };
    this.noiseProgram = full('noise.frag');
  }

  status() {
    if (this.failed) return 'failed';
    if (this.gpu.gl.isContextLost()) return 'pending';
    const s = this.gpu.status();
    if (s === 'failed') {
      this.failed = true;
      return 'failed';
    }
    if (s !== 'ready') return 'pending';
    if (!this.initialized) this.initialize();
    return 'ready';
  }

  initialize() {
    const { gpu } = this;
    const target = gpu.framebuffer([this.noise]);
    gpu.bind(target);
    this.noiseProgram.use();
    gpu.fullscreen();
    this.noise.generateMips();
    gpu.remove(target);
    gpu.remove(this.noiseProgram);
    this.noiseProgram = null;
    this.initialized = true;
  }

  /* The base canvas's current image → this context's texture */
  copySource(source, needsMips) {
    const { gpu } = this;
    const { gl } = gpu;
    const w = source.width, h = source.height;
    if (!this.image || this.image.width !== w || this.image.height !== h) {
      if (this.image) gpu.remove(this.image);
      this.image = gpu.texture({ width: w, height: h, format: 'RGBA8', mips: true, levels: IMAGE_LEVELS });
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.image.id);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (needsMips) gl.generateMipmap(gl.TEXTURE_2D);
  }

  renderSky(u, frame) {
    const { gpu, programs } = this;
    const skyMoved = this.skyVersion !== frame.skyVersion;
    if (skyMoved) {
      this.skyVersion = frame.skyVersion;
      gpu.bind(this.atmosphereTarget);
      programs.atmosphere.use(u, { uSunIntensity: SUN_INTENSITY, uMoonLight: frame.moonLight });
      gpu.fullscreen();
    }
    const due = (this.envFrame++ % ENV_INTERVAL) === 0;
    if (skyMoved || due) {
      gpu.bind(this.environmentTarget);
      programs.environment.use(u);
      gpu.fullscreen();
      this.environment.generateMips();
    }
  }

  /* source: the base canvas, already drawn this frame */
  draw(frame, items, dpr, source) {
    if (this.status() !== 'ready') return false;
    const { gpu, box, pack } = this;
    const { gl } = gpu;

    const [w, h] = box.bufferSize(dpr, this.maxPixels);
    if (box.canvas.width !== w || box.canvas.height !== h) {
      box.canvas.width = w;
      box.canvas.height = h;
    }
    const sx = w / box.width;
    const sy = h / box.height;
    const packed = packGlass(pack, items, { height: h, sx, sy, cssHeight: box.height, isUI: true });

    if (pack.boxCount === 0 || !source || !(source.width > 1)) {
      gpu.bind(null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return true;
    }

    this.copySource(source, packed.needsMips);

    const u = {
      ...cameraUniforms(frame, w, h),
      uEnv: this.environment,
      uAtmo: this.atmosphere,
      uNoise: this.noise,
    };
    this.renderSky(u, frame);

    gpu.bind(null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.programs.glass.use(u, glassUniforms(frame, pack, packed, {
      layer: 1, sx, sy, height: h, image: this.image, imageLod: Math.log2(source.width / w),
    }));

    gl.enable(gl.SCISSOR_TEST);
    for (let i = 0; i < pack.boxCount; i++) {
      const b = pack.boxes[i];
      gl.scissor(b[0] - BOX_PAD, b[1] - BOX_PAD, b[2] + 2 * BOX_PAD, b[3] + 2 * BOX_PAD);
      gpu.fullscreen();
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindVertexArray(null);
    return true;
  }

  dispose() {
    this.gpu.dispose();
  }
}
