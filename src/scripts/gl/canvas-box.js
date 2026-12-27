/* ============================================================
   CANVAS BOX — a canvas's CSS size, tracked without layout reads
   The drawing buffer follows the canvas's own CSS box (sized to
   the large viewport, see environment.css), observed with a
   ResizeObserver rather than read every frame. Panel rects
   (viewport CSS px) map onto the buffer through this box; both
   canvases are pinned to the top-left, so the mapping is a scale.
   ============================================================ */
export class CanvasBox {
  constructor(canvas, onResize = null){
    this.canvas = canvas;
    this.width = canvas.clientWidth || window.innerWidth;
    this.height = canvas.clientHeight || window.innerHeight;
    this.onResize = onResize;

    if ('ResizeObserver' in window){
      new ResizeObserver((entries) => {
        const box = entries[entries.length - 1].contentRect;
        this.set(box.width, box.height);
      }).observe(canvas);
    } else {
      window.addEventListener('resize', () => {
        this.set(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
      });
    }
  }

  set(w, h){
    if (!(w >= 1 && h >= 1)) return;
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    if (this.onResize) this.onResize();
  }

  get aspect(){
    return this.width / this.height;
  }

  /* Drawing-buffer size for a DPR, shrunk uniformly to fit a pixel budget */
  bufferSize(dpr, maxPixels = Infinity){
    let w = this.width * dpr;
    let h = this.height * dpr;
    const px = w * h;
    if (px > maxPixels){
      const k = Math.sqrt(maxPixels / px);
      w *= k;
      h *= k;
    }
    return [Math.max(2, Math.round(w)), Math.max(2, Math.round(h))];
  }
}
