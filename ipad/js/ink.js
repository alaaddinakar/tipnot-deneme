// Kalem çizim motoru (D1): perfect-freehand (tükenmez, dolma, fosforlu), silgi eşleştirme ve mm ölçeği

export const PAGE_WIDTH_MM = 210;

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

// Çizgi kalınlığını piksel cinsinden hesaplar (yeni widthMm veya eski size uyumlu)
export function resolveStrokePxSize(stroke, widthPx) {
  if (typeof stroke.widthMm === 'number' && stroke.widthMm > 0) {
    return Math.max(1.2, stroke.widthMm * (widthPx / PAGE_WIDTH_MM));
  }
  // Eski kayıtlı çizgiler (size alanı) için geriye dönük uyumluluk
  const scale = widthPx / 1000;
  return Math.max(1.5, (stroke.size || 3.5) * scale * 2.1);
}

function getFreehandOptions(tool, sizePx, hasRealPressure) {
  if (tool === 'highlighter') {
    return {
      size: sizePx,
      thinning: 0,
      smoothing: 0.4,
      streamline: 0.5,
      simulatePressure: false,
      start: { cap: false, taper: 0 },
      end: { cap: false, taper: 0 },
      last: true,
    };
  }

  if (tool === 'ballpoint') {
    return {
      size: sizePx,
      thinning: 0.16,
      smoothing: 0.5,
      streamline: 0.45,
      simulatePressure: !hasRealPressure,
      start: { cap: true, taper: 0 },
      end: { cap: true, taper: 0 },
      last: true,
    };
  }

  // Varsayılan / dolma kalem (fountain)
  return {
    size: sizePx * 1.15,
    thinning: 0.58,
    smoothing: 0.55,
    streamline: 0.5,
    simulatePressure: !hasRealPressure,
    start: { cap: true, taper: 0 },
    end: { cap: true, taper: 0 },
    last: true,
  };
}

// Pürüzsüz kapalı quadratic eğri ile çokgen doldurur
function drawPolygonOutline(ctx, outline, color) {
  if (!outline || outline.length === 0) return;
  const len = outline.length;
  ctx.fillStyle = color;
  ctx.beginPath();

  if (len === 1) {
    ctx.arc(outline[0][0], outline[0][1], 1.5, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  const lastPt = outline[len - 1];
  const firstPt = outline[0];
  ctx.moveTo((lastPt[0] + firstPt[0]) * 0.5, (lastPt[1] + firstPt[1]) * 0.5);

  for (let i = 0; i < len; i++) {
    const p0 = outline[i];
    const p1 = outline[(i + 1) % len];
    ctx.quadraticCurveTo(p0[0], p0[1], (p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5);
  }

  ctx.closePath();
  ctx.fill();
}

// perfect-freehand yüklenemezse quadratic eğrili güvenli yedek çizim
function drawStrokeFallbackQuadratic(ctx, stroke, widthPx, heightPx, extraPredictedPoints) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  const extraLen = extraPredictedPoints ? extraPredictedPoints.length : 0;
  const totalLen = pts.length + extraLen;
  const sizePx = resolveStrokePxSize(stroke, widthPx);
  const color = stroke.color || '#111827';

  const getX = (idx) => (idx < pts.length ? pts[idx][0] : extraPredictedPoints[idx - pts.length][0]) * widthPx;
  const getY = (idx) => (idx < pts.length ? pts[idx][1] : extraPredictedPoints[idx - pts.length][1]) * heightPx;

  if (totalLen === 1) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(getX(0), getY(0), Math.max(1, sizePx * 0.5), 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.strokeStyle = color;
  ctx.lineWidth = sizePx;
  ctx.lineCap = stroke.tool === 'highlighter' ? 'butt' : 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(getX(0), getY(0));

  for (let i = 1; i < totalLen - 1; i++) {
    const cx = getX(i);
    const cy = getY(i);
    const mx = (cx + getX(i + 1)) * 0.5;
    const my = (cy + getY(i + 1)) * 0.5;
    ctx.quadraticCurveTo(cx, cy, mx, my);
  }
  ctx.lineTo(getX(totalLen - 1), getY(totalLen - 1));
  ctx.stroke();
}

export function drawStroke(ctx, stroke, widthPx, heightPx, extraPredictedPoints = null) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  if (!isFreehandAvailable()) {
    drawStrokeFallbackQuadratic(ctx, stroke, widthPx, heightPx, extraPredictedPoints);
    return;
  }

  const extraLen = extraPredictedPoints ? extraPredictedPoints.length : 0;
  const totalLen = pts.length + extraLen;
  const sizePx = resolveStrokePxSize(stroke, widthPx);
  const tool = stroke.tool || 'fountain';

  let hasRealPressure = false;
  const scaled = new Array(totalLen);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i][2];
    if (typeof p === 'number' && p > 0 && p !== 0.5) hasRealPressure = true;
    scaled[i] = [pts[i][0] * widthPx, pts[i][1] * heightPx, clampPressure(p)];
  }
  for (let j = 0; j < extraLen; j++) {
    const ep = extraPredictedPoints[j];
    const p = ep[2];
    if (typeof p === 'number' && p > 0 && p !== 0.5) hasRealPressure = true;
    scaled[pts.length + j] = [ep[0] * widthPx, ep[1] * heightPx, clampPressure(p)];
  }

  const outline = getStrokeFn(scaled, getFreehandOptions(tool, sizePx, hasRealPressure));
  drawPolygonOutline(ctx, outline, stroke.color || '#111827');
}

export function redrawPageStrokes(inkCtx, hlCtx, strokes, widthPx, heightPx) {
  if (inkCtx) inkCtx.clearRect(0, 0, widthPx, heightPx);
  if (hlCtx) hlCtx.clearRect(0, 0, widthPx, heightPx);
  if (!strokes || strokes.length === 0) return;

  for (let i = 0; i < strokes.length; i++) {
    const st = strokes[i];
    if (st.tool === 'highlighter') {
      if (hlCtx) drawStroke(hlCtx, st, widthPx, heightPx);
    } else if (inkCtx) {
      drawStroke(inkCtx, st, widthPx, heightPx);
    }
  }
}

export function redrawAllStrokes(ctx, strokes, widthPx, heightPx) {
  ctx.clearRect(0, 0, widthPx, heightPx);
  if (!strokes || strokes.length === 0) return;
  for (let i = 0; i < strokes.length; i++) {
    drawStroke(ctx, strokes[i], widthPx, heightPx);
  }
}

// Noktanın bir doğru parçasına olan karesel mesafesi
function distToSegmentSq(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

// Silgi temasında eşleşen çizgileri döndürür (çizgi silgisi)
export function findStrokesHitByEraser(strokes, xNorm, yNorm, cssW, cssH, baseRadiusPx = 14) {
  if (!strokes || strokes.length === 0) return [];
  const tx = xNorm * cssW;
  const ty = yNorm * cssH;
  const hits = [];

  for (let s = 0; s < strokes.length; s++) {
    const stroke = strokes[s];
    const pts = stroke.points;
    if (!pts || pts.length === 0) continue;

    const halfWidth = resolveStrokePxSize(stroke, cssW) * 0.5;
    const r = Math.max(baseRadiusPx, halfWidth + 4);
    const rSq = r * r;

    let hit = false;
    if (pts.length === 1) {
      const dx = tx - pts[0][0] * cssW;
      const dy = ty - pts[0][1] * cssH;
      if (dx * dx + dy * dy <= rSq) hit = true;
    } else {
      for (let i = 1; i < pts.length; i++) {
        const x1 = pts[i - 1][0] * cssW;
        const y1 = pts[i - 1][1] * cssH;
        const x2 = pts[i][0] * cssW;
        const y2 = pts[i][1] * cssH;
        if (distToSegmentSq(tx, ty, x1, y1, x2, y2) <= rSq) {
          hit = true;
          break;
        }
      }
    }

    if (hit) hits.push(stroke);
  }

  return hits;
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
