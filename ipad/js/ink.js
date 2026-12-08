// Kalem çizim motoru (D1): ham mod ve isteğe bağlı perfect-freehand (dinamik import)

let getStrokeFn = null;
let freehandLoaded = false;

export async function loadPerfectFreehand() {
  try {
    const url = new URL('../vendor/perfect-freehand.mjs', import.meta.url).href;
    const mod = await import(url);
    const fn = mod.getStroke || (mod.default && mod.default.getStroke) || mod.default;
    if (typeof fn !== 'function') {
      throw new Error('getStroke dışa aktarımı bulunamadı');
    }
    getStrokeFn = fn;
    freehandLoaded = true;
    return { loaded: true, status: 'yüklü' };
  } catch (err) {
    getStrokeFn = null;
    freehandLoaded = false;
    return {
      loaded: false,
      status: 'perfect-freehand yok',
      error: err && err.message ? err.message : String(err),
    };
  }
}

export function isFreehandAvailable() {
  return freehandLoaded && typeof getStrokeFn === 'function';
}

function clampPressure(p) {
  if (typeof p !== 'number' || Number.isNaN(p) || p <= 0) return 0.5;
  return Math.min(1, Math.max(0.05, p));
}

// Ham modda iki nokta arasındaki tek segmenti çizer (canlı çizimde O(1))
export function drawRawSegment(ctx, p0, p1, color, baseSize, widthPx, heightPx) {
  const scale = widthPx / 1000;
  const x0 = p0[0] * widthPx;
  const y0 = p0[1] * heightPx;
  const x1 = p1[0] * widthPx;
  const y1 = p1[1] * heightPx;
  const pr = (clampPressure(p0[2]) + clampPressure(p1[2])) * 0.5;
  const lineWidth = Math.max(1, baseSize * scale * (0.4 + 1.25 * pr));

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.restore();
}

export function drawStrokeRaw(ctx, stroke, widthPx, heightPx) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  const scale = widthPx / 1000;
  const color = stroke.color || '#111827';
  const baseSize = stroke.size || 3.5;

  if (pts.length === 1) {
    const x = pts[0][0] * widthPx;
    const y = pts[0][1] * heightPx;
    const r = Math.max(0.8, baseSize * scale * (0.4 + 1.25 * clampPressure(pts[0][2])) * 0.5);
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const x0 = p0[0] * widthPx;
    const y0 = p0[1] * heightPx;
    const x1 = p1[0] * widthPx;
    const y1 = p1[1] * heightPx;
    const pr = (clampPressure(p0[2]) + clampPressure(p1[2])) * 0.5;
    ctx.lineWidth = Math.max(1, baseSize * scale * (0.4 + 1.25 * pr));
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }

  ctx.restore();
}

function drawPolygonOutline(ctx, outline, color) {
  if (!outline || outline.length === 0) return;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  const len = outline.length;
  if (len === 1) {
    ctx.arc(outline[0][0], outline[0][1], 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const [firstX, firstY] = outline[0];
  ctx.moveTo(firstX, firstY);
  for (let i = 0; i < len; i++) {
    const p0 = outline[i];
    const p1 = outline[(i + 1) % len];
    const midX = (p0[0] + p1[0]) * 0.5;
    const midY = (p0[1] + p1[1]) * 0.5;
    ctx.quadraticCurveTo(p0[0], p0[1], midX, midY);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawStrokeFreehand(ctx, stroke, widthPx, heightPx) {
  if (!isFreehandAvailable()) {
    drawStrokeRaw(ctx, stroke, widthPx, heightPx);
    return;
  }

  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  const scale = widthPx / 1000;
  const baseSize = (stroke.size || 3.5) * scale * 2.1;

  // Gerçek basınç çeşitliliği varsa simulatePressure kapatılır
  let hasRealPressure = false;
  const scaled = new Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i][2];
    if (typeof p === 'number' && p > 0 && p !== 0.5) hasRealPressure = true;
    scaled[i] = [pts[i][0] * widthPx, pts[i][1] * heightPx, clampPressure(p)];
  }

  const outline = getStrokeFn(scaled, {
    size: Math.max(2, baseSize),
    thinning: 0.55,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: !hasRealPressure,
    last: true,
  });

  drawPolygonOutline(ctx, outline, stroke.color || '#111827');
}

export function drawStroke(ctx, stroke, widthPx, heightPx) {
  if (stroke.mode === 'perfect-freehand' && isFreehandAvailable()) {
    drawStrokeFreehand(ctx, stroke, widthPx, heightPx);
  } else {
    drawStrokeRaw(ctx, stroke, widthPx, heightPx);
  }
}

export function redrawAllStrokes(ctx, strokes, widthPx, heightPx) {
  ctx.clearRect(0, 0, widthPx, heightPx);
  if (!strokes || strokes.length === 0) return;
  for (let i = 0; i < strokes.length; i++) {
    drawStroke(ctx, strokes[i], widthPx, heightPx);
  }
}

// Dokunulan noktaya en yakın çizgiyi ve zaman damgasını bulur (sese atlama için)
export function findClosestStroke(strokes, xNorm, yNorm, cssW, cssH, maxDistPx = 28) {
  if (!strokes || strokes.length === 0) return null;
  const tx = xNorm * cssW;
  const ty = yNorm * cssH;
  const maxDistSq = maxDistPx * maxDistPx;

  let best = null;
  let bestDistSq = maxDistSq;

  for (let s = 0; s < strokes.length; s++) {
    const stroke = strokes[s];
    const pts = stroke.points;
    if (!pts || pts.length === 0) continue;

    for (let i = 0; i < pts.length; i++) {
      const px = pts[i][0] * cssW;
      const py = pts[i][1] * cssH;
      const dx = tx - px;
      const dy = ty - py;
      const dSq = dx * dx + dy * dy;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        best = {
          stroke,
          pointEpochMs: pts[i][3] || stroke.startEpochMs || stroke.createdAt,
          distPx: Math.sqrt(dSq),
        };
      }
    }
  }

  return best;
}
