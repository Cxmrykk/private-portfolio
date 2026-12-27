/* ============================================================
   TARGETS — the per-size render targets of one renderer
     opaque    seabed, kelp, fish, buoy, sky (alpha = distance)
     scene     copy of opaque with the water surface drawn in
     hdr       fogged scene + particles (shares the scene depth)
     lens      field of the water drops on the lens, drawn only
               while the lens is wet (see lens-pass.js)
     ldr       tone-mapped image, alpha = luma (shares the scene
               depth, so bubbles are hidden by nearer objects)
     display   anti-aliased image the glass samples, 3 mip levels
               for frost and blurred reflections
     shafts    half-resolution light-shaft factor
     bloom     5 levels, half to 1/32 resolution
   ============================================================ */
export const BLOOM_LEVELS = 5;
const DISPLAY_LEVELS = 3;

export function createTargets(gpu, width, height){
  const owned = [];
  const own = (resource) => {
    owned.push(resource);
    return resource;
  };
  const color = (w, h, format = 'RGBA16F') => own(gpu.texture({ width: w, height: h, format }));

  const opaqueColor = color(width, height);
  const sceneColor = color(width, height);
  const hdrColor = color(width, height);
  const lensColor = color(width, height);
  const ldrColor = color(width, height, 'RGBA8');
  const display = own(gpu.texture({ width, height, format: 'RGBA8', mips: true, levels: DISPLAY_LEVELS }));
  const shaftColor = color(Math.max(1, width >> 1), Math.max(1, height >> 1), 'R16F');
  const opaqueDepth = own(gpu.depthBuffer(width, height));
  const sceneDepth = own(gpu.depthBuffer(width, height));

  const bloom = [];
  for (let i = 0; i < BLOOM_LEVELS; i++){
    const texture = color(Math.max(2, width >> (i + 1)), Math.max(2, height >> (i + 1)));
    bloom.push({ texture, target: own(gpu.framebuffer([texture])) });
  }

  return {
    owned, width, height,
    opaqueColor, sceneColor, hdrColor, lensColor, ldrColor, display, shaftColor, bloom,
    opaque: own(gpu.framebuffer([opaqueColor], opaqueDepth)),
    scene: own(gpu.framebuffer([sceneColor], sceneDepth)),
    hdr: own(gpu.framebuffer([hdrColor], sceneDepth)),
    lens: own(gpu.framebuffer([lensColor])),
    ldr: own(gpu.framebuffer([ldrColor], sceneDepth)),
    displayTarget: own(gpu.framebuffer([display])),
    shafts: own(gpu.framebuffer([shaftColor])),
  };
}

export function destroyTargets(gpu, targets){
  for (const resource of targets.owned) gpu.remove(resource);
}
