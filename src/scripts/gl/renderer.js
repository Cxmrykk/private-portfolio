/* ============================================================
   RENDERER — one WebGL2 context: ocean, bubbles, glass
   Two of these run side by side, each on its own canvas, each
   presenting natively (nothing is ever copied between canvases):
     base  #sea under the DOM: the whole ocean and the low glass
     UI    #ui-glass above it: the header and controls glass, over
           its own render of the ocean, shaded only around its
           panels
   Both simulate the same waves from the same spectrum and clock.

   Two resolutions:
     ocean   the render targets, scaled by the governor in ocean.js
     glass   the canvas itself, at the screen's pixel density. The
             glass pass draws straight to it, enlarging the ocean
             image, so panel and button edges stay sharp however far
             the ocean is scaled down.
   Panel rects and scissor boxes are in canvas px.

   Per frame:
     waves      FFT wave synthesis (always, so both stay in step)
     probe      water height at the camera (base only)
     sky        atmosphere upload (when the sun / moon moved, see
                atmosphere.js); the sky map every envInterval frames
     caustics   refracted light on one repeating tile
     scene      sand seabed, fish, sky → opaque
     water      ocean surface refracting the opaque image → scene
     post       light shafts, underwater fog, marine snow, bloom
                (base only), drops on the lens (while it is wet),
                tone map → ldr, bubbles, FXAA → display
     glass      ray-traced glass panels over the display image →
                the canvas

   UI canvas savings:
     - geometry passes: the depth buffer is cleared to 0 outside the
       panel boxes, so fragments there fail the depth test before
       shading; full-screen passes are scissored to the boxes
     - a small caustic tile, a slower sky-map refresh, no bloom
       chain (the tone map gets the same average brightness from
       the unblurred image instead: uBloomScale)
     - drops on the lens only bend the view as far as the image is
       drawn around the panels (UI_LENS_REACH)
   opts.onAssetReady is called once the sand photo is uploaded.
   ============================================================ */
import { Gpu } from './core/gl.js';
import { frustumPlanes } from './core/math.js';
import { bubbleGeometry, fishGeometry, gridGeometry, particleGeometry } from './render/geometry.js';
import { LodGrid } from './render/lod-grid.js';
import { WaveSim } from './render/wave-sim.js';
import { LENGTHS } from './render/spectrum.js';
import { SurfaceProbe } from './render/surface-probe.js';
import { LensPass } from './render/lens-pass.js';
import { createTargets, destroyTargets } from './render/targets.js';
import { MAX_GLASS, createGlassPack, packGlass } from './render/glass-pack.js';
import { cameraUniforms, glassUniforms } from './render/frame-uniforms.js';
import { createSandTexture } from './sand-texture.js';
import { SKY_HEIGHT, SKY_WIDTH } from './atmosphere.js';
import { BUBBLE_COUNT } from './bubble-field.js';

const FISH = 320;

/* Texels of padding on every scissor box */
const BOX_PAD = 3;

/* Composite shimmer amplitude (composite.frag.glsl), matched by bubbles */
const UNDERWATER_WARP = 0.0016;

/* How far drops on the lens can bend the view: in screen heights on the
   base canvas; in CSS px on the UI canvas, inside its panels' margin */
const LENS_REACH = 0.6;
const UI_LENS_REACH = 22;

const GLASS_UNIFORM_VECTORS = MAX_GLASS * 3 + 40;

export class Renderer {
  constructor(box, {
    isUI, tier, maxOceanPixels = Infinity, maxGlassPixels = Infinity, onAssetReady = null,
  }) {
    this.box = box;
    this.isUI = isUI;
    this.tier = isUI
      ? { ...tier, causticSize: 128, causticGrid: 64, envInterval: tier.envInterval * 2 }
      : tier;
    this.maxOceanPixels = maxOceanPixels;
    this.maxGlassPixels = maxGlassPixels;
    this.onAssetReady = onAssetReady;
    this.gpu = new Gpu(box.canvas, { alpha: isUI });
    this.canvas = box.canvas;
    this.targets = null;
    this.initialized = false;
    this.failed = false;
    this.skyVersion = -1;
    this.spectrumVersion = -1;
    this.envFrame = 0;
    this.pack = createGlassPack();

    const { gl } = this.gpu;
    const vectors = gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS);
    if (vectors < GLASS_UNIFORM_VECTORS) {
      console.warn(`The glass pass needs ~${GLASS_UNIFORM_VECTORS} fragment uniform vectors; `
        + `this device offers ${vectors}. Lower MAX_GLASS if linking fails.`);
    }

    try {
      this.build();
    } catch (error) {
      this.gpu.dispose();
      throw error;
    }
  }

  build() {
    const { gpu, tier, isUI } = this;

    this.waves = new WaveSim(gpu, tier.fft);
    this.probe = isUI ? null : new SurfaceProbe(gpu);
    this.lensPass = new LensPass(gpu);
    this.surfaceGrid = new LodGrid(gpu, {
      cells: tier.cells, leaf: tier.leaf, levels: tier.levels, rootRadius: 2,
    });
    this.seabedGrid = new LodGrid(gpu, {
      cells: Math.min(tier.cells, 16), leaf: 8, levels: 8, rootRadius: 2,
    });

    const causticGrid = gridGeometry(tier.causticGrid);
    this.causticMesh = gpu.mesh({
      attributes: [{ location: 0, size: 2, data: causticGrid.vertices }],
      indices: causticGrid.indices,
    });
    this.fishMesh = gpu.mesh(fishGeometry());
    this.snowMesh = gpu.mesh(particleGeometry(tier.snow));
    this.bubbleMesh = gpu.mesh(bubbleGeometry(BUBBLE_COUNT));

    this.sand = createSandTexture(gpu, this.onAssetReady);

    this.noise = gpu.texture({
      width: 512, height: 512, format: 'RGBA8', wrapS: 'repeat', mips: true, anisotropic: true,
    });
    this.atmosphere = gpu.texture({
      width: SKY_WIDTH, height: SKY_HEIGHT, format: 'RGBA16F', wrapS: 'repeat', wrapT: 'clamp',
    });
    this.environment = gpu.texture({
      width: 512, height: 256, format: 'RGBA16F', wrapS: 'repeat', wrapT: 'clamp', mips: true,
    });
    this.caustic = gpu.texture({
      width: tier.causticSize, height: tier.causticSize, format: 'R16F', wrapS: 'repeat', mips: true,
    });
    this.environmentTarget = gpu.framebuffer([this.environment]);
    this.causticTarget = gpu.framebuffer([this.caustic]);

    const full = (fragment, defines) => gpu.program('fullscreen.vert', fragment, defines);
    this.programs = {
      environment: full('environment.frag'),
      caustic: gpu.program('caustic.vert', 'caustic.frag'),
      sky: gpu.program('background.vert', 'sky.frag'),
      seabed: gpu.program('seabed.vert', 'seabed.frag'),
      fish: gpu.program('fish.vert', 'fish.frag'),
      ocean: gpu.program('ocean.vert', 'ocean.frag'),
      shafts: full('shafts.frag', { SHAFT_STEPS: tier.shaftSteps }),
      composite: full('composite.frag'),
      snow: gpu.program('snow.vert', 'snow.frag'),
      final: full('final.frag'),
      bubbles: gpu.program('bubble.vert', 'bubble.frag'),
      fxaa: full('fxaa.frag'),
      glass: full('glass.frag', { MAX_GLASS }),
    };
    if (!isUI) {
      this.programs.bloomDown = full('bloom-down.frag');
      this.programs.bloomUp = full('bloom-up.frag');
    }
    this.noiseProgram = full('noise.frag');
  }

  /* 'pending' | 'ready' | 'failed' */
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

  get surfaceHeight() {
    return this.probe ? this.probe.height : 0;
  }

  /* Runs draw() over the whole target, or once per panel box (UI),
     with the boxes scaled from canvas px to the target's size. */
  scissored(target, draw) {
    if (!this.isUI) {
      draw();
      return;
    }
    const { gl } = this.gpu;
    const kx = target.width / this.canvas.width;
    const ky = target.height / this.canvas.height;
    gl.enable(gl.SCISSOR_TEST);
    for (let i = 0; i < this.pack.boxCount; i++) {
      const b = this.pack.boxes[i];
      const x0 = Math.floor(b[0] * kx) - BOX_PAD;
      const y0 = Math.floor(b[1] * ky) - BOX_PAD;
      const x1 = Math.ceil((b[0] + b[2]) * kx) + BOX_PAD;
      const y1 = Math.ceil((b[1] + b[3]) * ky) + BOX_PAD;
      gl.scissor(x0, y0, x1 - x0, y1 - y0);
      draw();
    }
    gl.disable(gl.SCISSOR_TEST);
  }

  /* density: { ocean, glass }, in pixels per CSS px.
     Returns false while the programs are not ready yet. */
  draw(frame, items, density) {
    if (this.status() !== 'ready') return false;
    const { gpu, box, canvas } = this;
    const { gl } = gpu;

    const [cw, ch] = box.bufferSize(density.glass, this.maxGlassPixels);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const [w, h] = box.bufferSize(Math.min(density.ocean, density.glass), this.maxOceanPixels);
    if (!this.targets || this.targets.width !== w || this.targets.height !== h) {
      if (this.targets) destroyTargets(gpu, this.targets);
      this.targets = createTargets(gpu, w, h);
    }
    const sx = cw / box.width;
    const sy = ch / box.height;
    const packed = packGlass(this.pack, items, {
      height: ch, sx, sy, cssHeight: box.height, isUI: this.isUI,
    });

    if (frame.spectrum.version !== this.spectrumVersion) {
      this.waves.uploadSpectrum(frame.spectrum);
      this.spectrumVersion = frame.spectrum.version;
    }
    this.waves.update(frame.waveTime, frame.simDt, frame.water);

    if (this.isUI && this.pack.boxCount === 0) {
      gpu.bind(null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindVertexArray(null);
      return true;
    }

    const u = this.frameUniforms(frame);
    if (this.probe) this.probe.update(u);

    this.renderSky(u, frame);
    this.renderCaustics(u);
    this.renderScene(u, frame);
    this.renderWater(u);
    this.renderPost(u, frame);
    this.renderGlass(u, frame, packed, sx);

    gl.bindVertexArray(null);
    return true;
  }

  frameUniforms(f) {
    const { tier, targets, waves } = this;
    const s = f.water.scale;
    return {
      ...cameraUniforms(f, targets.width, targets.height),
      uLengths: LENGTHS,
      uFftN: waves.size,
      uCellK: 1 / (4 * tier.cells),
      uLeafCell: tier.leaf / tier.cells,
      uMss: waves.mss.map((m) => m * s * s),
      uBaseMss: f.water.baseMss,
      uWaveHeight: waves.waveHeight * s,
      uDisp: waves.displacement,
      uDeriv: waves.derivatives,
      uFoam: waves.currentFoam,
      uEnv: this.environment,
      uAtmo: this.atmosphere,
      uNoise: this.noise,
      uCaustic: this.caustic,
    };
  }

  renderSky(u, frame) {
    const { gpu, programs } = this;
    const skyMoved = this.skyVersion !== frame.skyVersion;
    if (skyMoved) {
      this.skyVersion = frame.skyVersion;
      this.atmosphere.upload(frame.skyMap);
    }
    const due = (this.envFrame++ % this.tier.envInterval) === 0;
    if (skyMoved || due) {
      gpu.bind(this.environmentTarget);
      programs.environment.use(u);
      gpu.fullscreen();
      this.environment.generateMips();
    }
  }

  renderCaustics(u) {
    const { gpu, programs } = this;
    const { gl } = gpu;
    gpu.bind(this.causticTarget);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    programs.caustic.use(u, { uGridCells: this.tier.causticGrid, uCausticSize: this.tier.causticSize });
    this.causticMesh.draw();
    gl.disable(gl.BLEND);
    this.caustic.generateMips();
  }

  /* Depth 1 inside the panel boxes, 0 elsewhere on the UI canvas */
  clearDepthMasked() {
    const { gl } = this.gpu;
    if (this.isUI) {
      gl.clearDepth(0);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    }
    gl.clearDepth(1);
    this.scissored(this.targets, () => gl.clear(gl.DEPTH_BUFFER_BIT));
  }

  renderScene(u, frame) {
    const { gpu, programs, targets } = this;
    const { gl } = gpu;
    const planes = frustumPlanes(u.uViewProj);
    const cam = frame.camera.position;

    const depth = frame.water.depth;
    const relief = Math.min(depth, 32) * 0.6;
    this.seabedGrid.select(cam, planes, {
      planeY: -depth, minY: -depth - relief - 1, maxY: -2, margin: 0,
    });
    const reach = u.uWaveHeight * 1.6 + 1;
    this.surfaceGrid.select(cam, planes, {
      planeY: 0, minY: -reach, maxY: reach, margin: reach + 1,
    });

    gpu.bind(targets.opaque);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 60000);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.clearDepthMasked();
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    programs.seabed.use(u, this.seabedGrid.uniforms, { uSand: this.sand, uSandMean: this.sand.mean });
    this.seabedGrid.draw();

    if (cam[1] < 40) {
      programs.fish.use(u);
      this.fishMesh.draw(undefined, FISH);
    }

    programs.sky.use(u);
    gpu.fullscreen();
  }

  renderWater(u) {
    const { gpu, programs, targets } = this;
    const { gl } = gpu;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targets.opaque.id);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.scene.id);
    gl.blitFramebuffer(
      0, 0, targets.width, targets.height, 0, 0, targets.width, targets.height,
      gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST,
    );
    gpu.bind(targets.scene);
    programs.ocean.use(u, this.surfaceGrid.uniforms, { uScene: targets.opaqueColor });
    this.surfaceGrid.draw();
    gl.disable(gl.DEPTH_TEST);
  }

  renderPost(u, frame) {
    const { gpu, programs, targets, isUI } = this;
    const { gl } = gpu;
    const { lens } = frame;
    const submerged = u.uSide < 0.5;

    if (submerged) {
      gpu.bind(targets.shafts);
      programs.shafts.use(u, { uScene: targets.sceneColor });
      this.scissored(targets.shaftColor, () => gpu.fullscreen());
    }

    gpu.bind(targets.hdr);
    programs.composite.use(u, { uScene: targets.sceneColor, uShafts: targets.shaftColor });
    this.scissored(targets, () => gpu.fullscreen());

    if (submerged) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      programs.snow.use(u, { uPixelScale: targets.height });
      this.snowMesh.draw(gl.POINTS);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.disable(gl.DEPTH_TEST);
    }

    if (!isUI) this.renderBloom();
    if (lens.active) this.lensPass.draw(targets.lens, lens);

    gpu.bind(targets.ldr);
    programs.final.use(u, {
      uHdr: targets.hdrColor,
      uBloom: isUI ? targets.hdrColor : targets.bloom[0].texture,
      uBloomScale: isUI ? 1.0 : 0.2,
      uExposure: frame.exposure,
      uAspect: targets.width / targets.height,
      uWet: lens.active ? 1 : 0,
      uLens: targets.lensColor,
      uLensReach: isUI ? UI_LENS_REACH / this.box.height : LENS_REACH,
      uFilm: lens.film,
      uFilmFront: lens.front,
    });
    this.scissored(targets, () => gpu.fullscreen());

    this.renderBubbles(u, frame);

    gpu.bind(targets.displayTarget);
    programs.fxaa.use(u, { uImage: targets.ldrColor });
    this.scissored(targets, () => gpu.fullscreen());
  }

  renderBloom() {
    const { gpu, programs, targets } = this;
    const { gl } = gpu;
    const { bloom } = targets;
    let source = targets.hdrColor;
    for (const level of bloom) {
      gpu.bind(level.target);
      programs.bloomDown.use({ uSource: source, uTexel: [1 / source.width, 1 / source.height] });
      gpu.fullscreen();
      source = level.texture;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = bloom.length - 1; i > 0; i--) {
      source = bloom[i].texture;
      gpu.bind(bloom[i - 1].target);
      programs.bloomUp.use({ uSource: source, uTexel: [1 / source.width, 1 / source.height] });
      gpu.fullscreen();
    }
    gl.disable(gl.BLEND);
  }

  /* Bubbles over the tone-mapped image, hidden by nearer objects */
  renderBubbles(u, frame) {
    const count = frame.bubbleCount;
    if (count <= 0 || frame.bubbleAmount <= 0.001 || frame.under <= 0) return;
    const { gpu, programs } = this;
    const { gl } = gpu;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bubbleMesh.buffers[1]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, frame.bubbles, 0, count * 4);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    /* rgb: bubble light over the scene darkened by its alpha; keep the target's alpha */
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    programs.bubbles.use(u, {
      uAmount: frame.bubbleAmount,
      uPhase: frame.phase,
      uWarp: UNDERWATER_WARP * frame.under,
    });
    this.bubbleMesh.draw(gl.TRIANGLES, count);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);
  }

  /* Drawn at the canvas's own resolution, over the enlarged ocean image */
  renderGlass(u, frame, packed, sx) {
    const { gpu, programs, targets, pack, canvas, isUI } = this;
    const { gl } = gpu;
    if (packed.needsMips) targets.display.generateMips();

    gpu.bind(null);
    if (isUI) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    programs.glass.use(
      u,
      /* imageLod 0: frost is measured in ocean pixels */
      glassUniforms(frame, pack, packed, {
        layer: isUI ? 1 : 0, sx, image: targets.display, imageLod: 0,
      }),
      { uInvRes: [1 / canvas.width, 1 / canvas.height] },
    );
    this.scissored(canvas, () => gpu.fullscreen());
  }

  dispose() {
    this.gpu.dispose();
    this.targets = null;
  }
}
