/* ============================================================
   GPU — thin WebGL2 layer
   Tracked resources, immutable textures, reflected uniforms.

   Programs are compiled and linked at creation, but their status
   is only queried once KHR_parallel_shader_compile reports the
   link complete, so the main thread never blocks on the driver.
   Gpu.status() is 'pending' | 'ready' | 'failed'. Without the
   extension the first status() call waits, as a synchronous
   compile would.
   ============================================================ */
import { shaderSource } from '../shaders/index.js';

export class Gpu {
  constructor(canvas, { alpha = false } = {}) {
    const gl = canvas.getContext('webgl2', {
      alpha,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    if (!gl.getExtension('EXT_color_buffer_float')) {
      throw new Error('This device cannot render to floating-point textures (EXT_color_buffer_float).');
    }
    this.gl = gl;
    this.parallel = gl.getExtension('KHR_parallel_shader_compile');
    this.anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    this.maxAnisotropy = this.anisotropy
      ? gl.getParameter(this.anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)
      : 1;
    this.resources = new Set();
    this.programs = new Set();
    this.emptyVao = gl.createVertexArray();
    this.track({ destroy: () => gl.deleteVertexArray(this.emptyVao) });
  }

  track(resource) {
    this.resources.add(resource);
    return resource;
  }

  remove(resource) {
    if (!resource || !this.resources.delete(resource)) return;
    this.programs.delete(resource);
    resource.destroy();
  }

  dispose() {
    if (!this.gl.isContextLost()) {
      for (const resource of this.resources) resource.destroy();
    }
    this.resources.clear();
    this.programs.clear();
  }

  status() {
    let pending = false;
    for (const program of this.programs) {
      const s = program.poll();
      if (s === 'failed') return 'failed';
      if (s === 'pending') pending = true;
    }
    return pending ? 'pending' : 'ready';
  }

  texture({
    width, height, layers = 0, format, data = null,
    filter = 'linear', wrapS = 'clamp', wrapT = wrapS, mips = false, levels = 0, anisotropic = false,
  }) {
    const { gl } = this;
    const formats = {
      RGBA8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
      R16F: [gl.R16F, gl.RED, gl.HALF_FLOAT],
      RGBA16F: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT],
      RGBA32F: [gl.RGBA32F, gl.RGBA, gl.FLOAT],
    };
    const [internal, external, type] = formats[format];
    const target = layers ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
    const full = Math.floor(Math.log2(Math.max(width, height))) + 1;
    const count = mips ? (levels > 0 ? Math.min(levels, full) : full) : 1;
    const id = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(target, id);
    if (layers) gl.texStorage3D(target, count, internal, width, height, layers);
    else gl.texStorage2D(target, count, internal, width, height);

    const wrap = { clamp: gl.CLAMP_TO_EDGE, repeat: gl.REPEAT };
    const mag = filter === 'linear' ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap[wrapS]);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrap[wrapT]);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, mag);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : mag);
    gl.texParameteri(target, gl.TEXTURE_MAX_LEVEL, count - 1);
    if (anisotropic && this.anisotropy) {
      gl.texParameterf(target, this.anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, this.maxAnisotropy));
    }

    const texture = this.track({
      id, target, width, height, layers,
      upload: (pixels) => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(target, id);
        gl.texSubImage2D(target, 0, 0, 0, width, height, external, type, pixels);
      },
      generateMips: () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(target, id);
        gl.generateMipmap(target);
      },
      destroy: () => gl.deleteTexture(id),
    });
    if (data) texture.upload(data);
    return texture;
  }

  depthBuffer(width, height) {
    const { gl } = this;
    const id = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, id);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    return this.track({ id, destroy: () => gl.deleteRenderbuffer(id) });
  }

  /** colors: textures, or { texture, layer } for one layer of an array texture. */
  framebuffer(colors, depth = null) {
    const { gl } = this;
    const id = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, id);
    const attachments = colors.map((entry, i) => {
      const attachment = gl.COLOR_ATTACHMENT0 + i;
      if (entry.texture) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, attachment, entry.texture.id, 0, entry.layer);
      } else {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, entry.id, 0);
      }
      return attachment;
    });
    gl.drawBuffers(attachments);
    if (depth) {
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth.id);
    }
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
      throw new Error(`A render target could not be created (status 0x${status.toString(16)}).`);
    }
    const first = colors[0].texture ?? colors[0];
    return this.track({
      id, width: first.width, height: first.height,
      destroy: () => gl.deleteFramebuffer(id),
    });
  }

  /** Binds a framebuffer, or the canvas when target is null, and sets the viewport. */
  bind(target) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.id : null);
    if (target) gl.viewport(0, 0, target.width, target.height);
    else gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  }

  /** attributes: [{ location, size, data, divisor?, dynamic? }] */
  mesh({ attributes, indices = null, vertexCount = 0 }) {
    const { gl } = this;
    const vao = gl.createVertexArray();
    const buffers = [];
    gl.bindVertexArray(vao);
    for (const attribute of attributes) {
      const buffer = gl.createBuffer();
      buffers.push(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, attribute.data, attribute.dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      gl.enableVertexAttribArray(attribute.location);
      gl.vertexAttribPointer(attribute.location, attribute.size, gl.FLOAT, false, 0, 0);
      if (attribute.divisor) gl.vertexAttribDivisor(attribute.location, attribute.divisor);
    }
    if (indices) {
      const buffer = gl.createBuffer();
      buffers.push(buffer);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    }
    gl.bindVertexArray(null);
    const indexType = indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    const count = indices ? indices.length : vertexCount;
    return this.track({
      buffers,
      draw: (mode = gl.TRIANGLES, instances = 1) => {
        if (instances <= 0) return;
        gl.bindVertexArray(vao);
        if (indices) gl.drawElementsInstanced(mode, count, indexType, 0, instances);
        else gl.drawArraysInstanced(mode, 0, count, instances);
      },
      destroy: () => {
        gl.deleteVertexArray(vao);
        for (const buffer of buffers) gl.deleteBuffer(buffer);
      },
    });
  }

  fullscreen() {
    this.gl.bindVertexArray(this.emptyVao);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  program(vertexName, fragmentName, defines = {}) {
    const program = new Program(this.gl, this.parallel, vertexName, fragmentName, defines);
    this.programs.add(program);
    return this.track(program);
  }
}

class Program {
  constructor(gl, parallel, vertexName, fragmentName, defines) {
    this.gl = gl;
    this.parallel = parallel;
    this.name = `${vertexName} + ${fragmentName}`;
    this.vertex = this.compile(gl.VERTEX_SHADER, vertexName, defines);
    this.fragment = this.compile(gl.FRAGMENT_SHADER, fragmentName, defines);
    this.id = gl.createProgram();
    gl.attachShader(this.id, this.vertex);
    gl.attachShader(this.id, this.fragment);
    gl.linkProgram(this.id);
    this.state = 'pending';
    this.uniforms = [];
    this.warned = new Set();
  }

  compile(type, name, defines) {
    const { gl } = this;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, shaderSource(name, defines));
    gl.compileShader(shader);
    return shader;
  }

  poll() {
    if (this.state !== 'pending') return this.state;
    const { gl } = this;
    if (gl.isContextLost()) return 'pending';
    if (this.parallel && !gl.getProgramParameter(this.id, this.parallel.COMPLETION_STATUS_KHR)) {
      return 'pending';
    }
    if (!gl.getProgramParameter(this.id, gl.LINK_STATUS)) {
      const logs = [
        gl.getShaderInfoLog(this.vertex),
        gl.getShaderInfoLog(this.fragment),
        gl.getProgramInfoLog(this.id),
      ].filter(Boolean);
      console.error(`Shader build failed: ${this.name}\n\n${logs.join('\n')}`);
      this.state = 'failed';
      return this.state;
    }
    gl.detachShader(this.id, this.vertex);
    gl.detachShader(this.id, this.fragment);
    gl.deleteShader(this.vertex);
    gl.deleteShader(this.fragment);
    this.uniforms = this.reflect();
    this.state = 'ready';
    return this.state;
  }

  reflect() {
    const { gl } = this;
    gl.useProgram(this.id);
    const list = [];
    let unit = 0;
    const count = gl.getProgramParameter(this.id, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(this.id, i);
      const name = info.name.replace(/\[0\]$/, '');
      const location = gl.getUniformLocation(this.id, info.name);
      if (!location) continue;
      let set;
      switch (info.type) {
        case gl.FLOAT: set = (v) => gl.uniform1f(location, v); break;
        case gl.INT: set = (v) => gl.uniform1i(location, v); break;
        case gl.FLOAT_VEC2: set = (v) => gl.uniform2fv(location, v); break;
        case gl.FLOAT_VEC3: set = (v) => gl.uniform3fv(location, v); break;
        case gl.FLOAT_VEC4: set = (v) => gl.uniform4fv(location, v); break;
        case gl.FLOAT_MAT4: set = (v) => gl.uniformMatrix4fv(location, false, v); break;
        case gl.SAMPLER_2D:
        case gl.SAMPLER_2D_ARRAY: {
          const slot = unit++;
          gl.uniform1i(location, slot);
          set = (texture) => {
            gl.activeTexture(gl.TEXTURE0 + slot);
            gl.bindTexture(texture.target, texture.id);
          };
          break;
        }
        default:
          console.warn(`Uniform ${name} in ${this.name} has an unsupported type.`);
          continue;
      }
      list.push({ name, set });
    }
    gl.activeTexture(gl.TEXTURE0);
    return list;
  }

  /** Activates the program. Later uniform sets override earlier ones. */
  use(...sets) {
    if (this.state !== 'ready') throw new Error(`${this.name} was used before it was ready.`);
    this.gl.useProgram(this.id);
    for (const uniform of this.uniforms) {
      let value;
      for (let i = sets.length - 1; i >= 0 && value === undefined; i--) {
        value = sets[i][uniform.name];
      }
      if (value === undefined) {
        if (!this.warned.has(uniform.name)) {
          this.warned.add(uniform.name);
          console.warn(`Uniform ${uniform.name} was not provided for ${this.name}.`);
        }
        continue;
      }
      uniform.set(value);
    }
    this.gl.activeTexture(this.gl.TEXTURE0);
  }

  destroy() {
    this.gl.deleteProgram(this.id);
  }
}
