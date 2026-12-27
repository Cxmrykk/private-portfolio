/* ============================================================
   GLASS PACK — visible panels → uniform arrays and scissor boxes
     rects    x, y, w, h        (canvas px, y up)
     params   radius, type, 0, opacity
     tints    dye r, g, b, strength

   UI canvas: one scissor box per panel (plus SCISSOR_MARGIN for
   shadow and refraction reach), in canvas px. Boxes closer than
   MERGE_GAP are merged, so that after scaling to the smallest
   bloom level and padding they still never overlap (additive
   passes must not run twice over a pixel).
   ============================================================ */
export const MAX_GLASS = 60;

/* CSS px around each UI panel; >= the glass shader's discard margin (28) */
const SCISSOR_MARGIN = 28;

/* Canvas px: 8 texels of padding at 1/32 scale */
const MERGE_GAP = 260;

export function createGlassPack(){
  return {
    rects: new Float32Array(MAX_GLASS * 4),
    params: new Float32Array(MAX_GLASS * 4),
    tints: new Float32Array(MAX_GLASS * 4),
    boxes: [],
    boxCount: 0
  };
}

function mergeBoxes(list, n){
  let merged = true;
  while (merged){
    merged = false;
    for (let i = 0; i < n && !merged; i++){
      for (let j = i + 1; j < n; j++){
        const a = list[i], b = list[j];
        const gapX = Math.max(a[0], b[0]) - Math.min(a[0] + a[2], b[0] + b[2]);
        const gapY = Math.max(a[1], b[1]) - Math.min(a[1] + a[3], b[1] + b[3]);
        if (gapX < MERGE_GAP && gapY < MERGE_GAP){
          const x0 = Math.min(a[0], b[0]), y0 = Math.min(a[1], b[1]);
          const x1 = Math.max(a[0] + a[2], b[0] + b[2]), y1 = Math.max(a[1] + a[3], b[1] + b[3]);
          a[0] = x0; a[1] = y0; a[2] = x1 - x0; a[3] = y1 - y0;
          list[j] = list[n - 1];
          list[n - 1] = b;
          n--;
          merged = true;
          break;
        }
      }
    }
  }
  return n;
}

/* Returns { count, needsMips }: needsMips when any panel samples a
   blurred level (gel buttons, dyed panels, base-layer reflection). */
export function packGlass(pack, items, { height, sx, sy, cssHeight, isUI }){
  let count = 0;
  let boxes = 0;
  let needsMips = !isUI;

  for (const it of items){
    if (count >= MAX_GLASS) break;
    const { rect, op, tint, type, radius } = it;
    if (rect.bottom < -150 || rect.top > cssHeight + 150) continue;

    const tk = tint ? tint[3] : 0;
    if (type === 1 || tk > 0) needsMips = true;

    const i = count * 4;
    pack.rects[i]     = rect.left * sx;
    pack.rects[i + 1] = height - rect.bottom * sy;
    pack.rects[i + 2] = rect.width * sx;
    pack.rects[i + 3] = rect.height * sy;

    let br = parseFloat(radius) || 0;
    if (radius.includes('%') || br > Math.min(rect.width, rect.height) / 2){
      br = Math.min(rect.width, rect.height) / 2;
    }
    pack.params[i]     = br * sx;
    pack.params[i + 1] = type;
    pack.params[i + 2] = 0;
    pack.params[i + 3] = op;

    pack.tints[i]     = tint ? tint[0] : 0;
    pack.tints[i + 1] = tint ? tint[1] : 0;
    pack.tints[i + 2] = tint ? tint[2] : 0;
    pack.tints[i + 3] = tk;

    if (isUI){
      const m = SCISSOR_MARGIN * sx;
      let s = pack.boxes[boxes];
      if (!s) s = pack.boxes[boxes] = [0, 0, 0, 0];
      s[0] = Math.floor(pack.rects[i] - m);
      s[1] = Math.floor(pack.rects[i + 1] - m);
      s[2] = Math.ceil(pack.rects[i + 2] + 2 * m);
      s[3] = Math.ceil(pack.rects[i + 3] + 2 * m);
      boxes++;
    }
    count++;
  }

  pack.boxCount = isUI ? mergeBoxes(pack.boxes, boxes) : 0;
  return { count, needsMips };
}
