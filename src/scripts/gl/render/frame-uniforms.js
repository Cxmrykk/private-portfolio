/* ============================================================
   FRAME UNIFORMS — what both renderers send to their shaders
   cameraUniforms: the camera, the light and the water optics for
   a target of the given size (everything in globals.glsl that
   does not belong to the wave simulation).
   glassUniforms: the glass pass's own inputs.
   ============================================================ */
import { multiply, perspective, viewMatrix } from '../core/math.js';

export const NEAR = 0.1;
export const FAR = 40000;

export function cameraUniforms(f, width, height){
  const cam = f.camera;
  const aspect = width / height;
  const view = viewMatrix(cam.position, cam.right, cam.up, cam.forward);
  const viewProj = multiply(perspective(cam.fov, aspect, NEAR, FAR), view);
  const tanY = Math.tan(cam.fov / 2);
  const tanX = tanY * aspect;

  return {
    uTime: f.waveTime,
    uCam: cam.position,
    uView: view,
    uViewProj: viewProj,
    uCamFwd: cam.forward,
    uCamRight: cam.right.map((v) => v * tanX),
    uCamUp: cam.up.map((v) => v * tanY),
    uNear: NEAR,
    uInvRes: [1 / width, 1 / height],
    uSide: f.side,
    uSurfaceY: f.surfaceY,
    uWaterDepth: f.water.depth,
    uCloudCover: f.water.clouds,
    uCloudDrift: f.cloudDrift,
    ...f.light,
    ...f.water.optics,
  };
}

/* layer: 0 base canvas, 1 UI canvas */
export function glassUniforms(f, pack, packed, { layer, sx, image, imageLod }){
  return {
    uImage: image,
    uImageLod: imageLod,
    uLayerRender: layer,
    uPx: sx,
    uDive: f.dive,
    uUnder: f.under,
    uExposure: f.exposure,
    uPrimaryCol: f.primaryCol,
    uEnvLight: f.envLight,
    uGlassCount: packed.count,
    uGlassRects: pack.rects,
    uGlassParams: pack.params,
    uGlassTints: pack.tints,
  };
}

