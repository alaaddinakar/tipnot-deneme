// PDF (D2) + Boş Sayfa + Kalem Tuvali (D1) + Fosforlu Katmanı + Silgi + Geri/İleri Al + Sanallaştırma (görünen ±1)

import {
  saveStroke,
  deleteStroke,
  getStrokesByPage,
  clearStrokesByPage,
  getMeta,
  setMeta,
} from './db.js';
import {
  drawStroke,
  redrawPageStrokes,
  findClosestStroke,
  findStrokesHitByEraser,
  isFreehandAvailable,
} from './ink.js';
import { normalizeEventTimeStamp } from './metrics.js';

const MAX_DPR = 2;
const MAX_CANVAS_PIXELS = 4_000_000; // Tuval başına 4 MP üst sınır (iPad Safari bellek koruması)
const DEFAULT_ASPECT = 1123 / 794; // A4 oranı
const LATENCY_UI_THROTTLE_MS = 400;

let pdfjsLib = null;

export async function loadPdfJs() {
  try {
    const pdfUrl = new URL('../vendor/pdfjs/pdf.mjs', import.meta.url).href;
    const workerUrl = new URL('../vendor/pdfjs/pdf.worker.mjs', import.meta.url).href;
    const mod = await import(pdfUrl);
    const lib = mod.getDocument ? mod : (mod.default || mod);
    if (!lib || typeof lib.getDocument !== 'function') {
      throw new Error('pdf.js getDocument bulunamadı');
    }
    if (lib.GlobalWorkerOptions) {
      lib.GlobalWorkerOptions.workerSrc = workerUrl;
    }
    pdfjsLib = lib;
    return {
      loaded: true,
      version: lib.version || 'bilinmiyor',
      status: `yüklü${lib.version ? ' (v' + lib.version + ')' : ''}`,
    };
  } catch (err) {
    pdfjsLib = null;
    return {
      loaded: false,
      version: null,
      status: 'pdf.js yok',
      error: err && err.message ? err.message : String(err),
    };
  }
}

export function isPdfJsAvailable() {
  return Boolean(pdfjsLib);
}

export class DocumentViewer {
  constructor(options) {
    this.viewportEl = options.viewportEl;
    this.pagesContainerEl = options.pagesContainerEl;
    this.metrics = options.metrics;
    this.onSaveState = options.onSaveState || (() => {});
    this.onPageChange = options.onPageChange || (() => {});
    this.onZoomChange = options.onZoomChange || (() => {});
    this.onLatencyUpdate = options.onLatencyUpdate || (() => {});
    this.onPdfTiming = options.onPdfTiming || (() => {});
    this.onStrokeAudioSeek = options.onStrokeAudioSeek || (() => {});
    this.onStarClick = options.onStarClick || (() => {});
    this.onToast = options.onToast || (() => {});
    this.onHistoryChange = options.onHistoryChange || (() => {});
    this.onDocChange = options.onDocChange || (() => {});
    this.onBlankPageCountChange = options.onBlankPageCountChange || null;
    this.onRequestBlankMode = options.onRequestBlankMode || null;

    this.docId = 'blank';
    this.docTitle = 'Boş Not';
    this.pdfDoc = null;
    this.activeBlobUrl = null;
    this.numPages = 1;
    this.currentPage = 1;
    this.zoom = 1;
    this.basePageWidth = this._computeBaseWidth();
    this.defaultAspect = DEFAULT_ASPECT;

    // Kalem / araç ayarları (varsayılan ve tek çizim motoru: perfect-freehand)
    this.tool = 'ballpoint'; // 'ballpoint' | 'fountain' | 'highlighter' | 'eraser'
    this.penColor = '#111827';
    this.penWidthMm = 0.5;
    this.listenMode = false;
    this.allowMouseDraw = false;

    // Sayfa slotları: 1-indexed dizi
    this.slots = [];
    this.renderedPages = new Set();
    this.allocatedPages = new Set();
    this.starsByPage = new Map(); // pageNum -> [star]
    this.historyByPage = new Map(); // pageNum -> { undo: [], redo: [] }
    this._visibleUpdateSeq = 0;
    this._strokeIoChain = Promise.resolve();
    this.unsavedStrokes = new Map(); // shortcut: yalnız bellekte, uygulama kapanınca gider; Aşama 1'de yeniden deneme kuyruğu
    // Ekran kilitlenir veya uygulama kapanırken yarım çizgi/silme kaydedilsin.
    const flush = () => {
      if (this.activeStroke) this._finishActiveStroke(true);
      if (this.activeEraser) this._finishActiveEraser();
    };
    document.addEventListener('visibilitychange', () => document.hidden && flush());
    window.addEventListener('pagehide', flush);

    // Tek ortak canlı çizim tuvali (desynchronized context ile düşük gecikme)
    this.liveCanvas = document.createElement('canvas');
    this.liveCanvas.className = 'live-canvas hidden';
    this.liveCtx =
      this.liveCanvas.getContext('2d', { desynchronized: true }) ||
      this.liveCanvas.getContext('2d');

    // Fosforlu canlı çizim anlık görüntüsü (üst üste binince koyulaşmayı önler)
    this.hlSnapshotCanvas = document.createElement('canvas');
    this.hlSnapshotCtx = this.hlSnapshotCanvas.getContext('2d');

    // Aktif kalem / silgi durumu
    this.activeStroke = null;
    this.activeEraser = null;
    this.predictedPoints = null;
    this.pendingLatencyTs = null;
    this.drawRafId = null;
    this.lastActiveDrawRafTs = null;
    this.lastLatencyUiTs = 0;
    this.brokenMoveFlag = false;

    // Parmak kaydırma / yakınlaştırma / uzun basma durumu
    this.touches = new Map();
    this.pinchState = null;
    this.longPressTimer = null;
    this.inertiaRafId = null;
    this.scrollVelocity = { vx: 0, vy: 0, lastTs: 0 };
    this.scrollUpdateRaf = null;

    this._bindViewportEvents();
  }

  _computeBaseWidth() {
    const w = this.viewportEl.clientWidth || window.innerWidth || 768;
    return Math.max(300, Math.min(w - 28, 860));
  }

  _calcCanvasSize(cssW, cssH) {
    let dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const rawPixels = cssW * dpr * cssH * dpr;
    if (rawPixels > MAX_CANVAS_PIXELS && cssW > 0 && cssH > 0) {
      dpr = Math.sqrt(MAX_CANVAS_PIXELS / (cssW * cssH));
    }
    return {
      dpr,
      pxW: Math.max(1, Math.round(cssW * dpr)),
      pxH: Math.max(1, Math.round(cssH * dpr)),
    };
  }

  _getPageHistory(pageNum) {
    let h = this.historyByPage.get(pageNum);
    if (!h) {
      h = { undo: [], redo: [] };
      this.historyByPage.set(pageNum, h);
    }
    return h;
  }

  getHistoryState() {
    const h = this.historyByPage.get(this.currentPage);
    const hasUndo = Boolean(h && h.undo.length > 0);
    const hasRedo = Boolean(h && h.redo.length > 0);
    return { canUndo: hasUndo, canRedo: hasRedo };
  }

  _emitHistoryChange() {
    this.onHistoryChange(this.getHistoryState());
  }

  async initBlankMode(docOpts = null) {
    this._destroyPdfDoc();
    this.historyByPage.clear();

    let docId = 'blank';
    let docTitle = 'Boş Not';
    let savedCount = 1;
    let startPage = 1;

    if (docOpts && typeof docOpts === 'object') {
      docId = docOpts.id || 'blank';
      docTitle = docOpts.name || 'Boş Not';
      savedCount = Number.isInteger(docOpts.pages) && docOpts.pages >= 1 ? docOpts.pages : 1;
      startPage = Math.min(savedCount, Math.max(1, Math.floor(Number(docOpts.lastPage) || 1)));
    } else {
      try {
        const v = await getMeta('blankPageCount');
        if (Number.isInteger(v) && v >= 1) savedCount = v;
      } catch (_) {}
    }

    this.docId = docId;
    this.docTitle = docTitle;
    this.numPages = savedCount;
    this.defaultAspect = DEFAULT_ASPECT;
    this.currentPage = startPage;
    this._rebuildSlots();
    this.onDocChange(this.docTitle, false);
    this.onPageChange(startPage, this.numPages);
    this.onPdfTiming('Boş sayfa modu');
    if (startPage > 1 && this.slots[startPage]) {
      await this.jumpToPage(startPage);
    } else {
      this.viewportEl.scrollTop = 0;
      await this.updateVisiblePages();
    }
    this._emitHistoryChange();
  }

  async addBlankPage() {
    if (this.pdfDoc) {
      if (this.onRequestBlankMode) {
        await this.onRequestBlankMode();
      } else {
        await this.initBlankMode();
        this.onToast('Boş sayfa moduna geçildi');
      }
      return;
    }
    this.numPages += 1;
    if (this.onBlankPageCountChange) {
      this.onBlankPageCountChange(this.docId, this.numPages);
    } else {
      setMeta('blankPageCount', this.numPages).catch(() => {});
    }
    const slot = this._createSlot(this.numPages);
    this.slots[this.numPages] = slot;
    this.pagesContainerEl.appendChild(slot.el);
    this.onPageChange(this.currentPage, this.numPages);
    await this.jumpToPage(this.numPages);
  }

  _enqueueStrokeIo(fn) {
    const next = this._strokeIoChain.catch(() => {}).then(fn);
    this._strokeIoChain = next.catch(() => {});
    return next;
  }

  _hideLiveCanvas(releaseMemory = false) {
    this.liveCanvas.classList.add('hidden');
    if (this.liveCtx && this.liveCanvas.width > 0 && this.liveCanvas.height > 0) {
      this.liveCtx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);
    }
    if (releaseMemory) {
      this.liveCanvas.width = 0;
      this.liveCanvas.height = 0;
      if (this.liveCanvas.parentElement) {
        this.liveCanvas.parentElement.removeChild(this.liveCanvas);
      }
      this.hlSnapshotCanvas.width = 0;
      this.hlSnapshotCanvas.height = 0;
    }
  }

  _destroyPdfDoc() {
    if (this.activeStroke) {
      this._finishActiveStroke(false);
    }
    if (this.activeEraser) {
      this._finishActiveEraser();
    }
    this._hideLiveCanvas(true);
    for (const pageNum of Array.from(new Set([...this.renderedPages, ...this.allocatedPages]))) {
      this._releaseSlot(pageNum);
    }
    this.renderedPages.clear();
    this.allocatedPages.clear();
    if (this.pdfDoc) {
      try {
        this.pdfDoc.destroy();
      } catch (_) {}
      this.pdfDoc = null;
    }
    if (this.activeBlobUrl) {
      URL.revokeObjectURL(this.activeBlobUrl);
      this.activeBlobUrl = null;
    }
  }

  async openPdfFile(file, openMode = 'objecturl-range', opts = {}) {
    if (!pdfjsLib) {
      const msg = 'pdf.js yok (ipad/vendor/pdfjs/pdf.mjs bulunamadı)';
      this.metrics.recordPdfOpen({
        mode: openMode,
        filename: file.name,
        sizeMB: Math.round((file.size / (1024 * 1024)) * 100) / 100,
        numPages: 0,
        ok: false,
        error: msg,
        openMs: 0,
        firstPageMs: null,
      });
      this.onPdfTiming('pdf.js yok');
      this.onToast(msg);
      return false;
    }

    const openSeq = (this._openSeq = (this._openSeq || 0) + 1); // yeni açış eskisini geçersiz kılar
    this._destroyPdfDoc();
    this.historyByPage.clear();
    const sizeMB = Math.round((file.size / (1024 * 1024)) * 100) / 100;
    const tStart = performance.now();
    this.onPdfTiming(`Açılıyor (${openMode})...`);

    let loadingTask = null;
    let blobUrl = null;
    try {
      const commonOpts = {
        cMapUrl: new URL('../vendor/pdfjs/cmaps/', import.meta.url).href,
        cMapPacked: true,
        standardFontDataUrl: new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).href,
        wasmUrl: new URL('../vendor/pdfjs/wasm/', import.meta.url).href,
        iccUrl: new URL('../vendor/pdfjs/iccs/', import.meta.url).href,
        isEvalSupported: false,
      };
      if (openMode === 'objecturl-range') {
        blobUrl = URL.createObjectURL(file);
        this.activeBlobUrl = blobUrl;
        loadingTask = pdfjsLib.getDocument({
          ...commonOpts,
          url: blobUrl,
          disableAutoFetch: true,
          disableStream: true,
        });
      } else {
        const buffer = await file.arrayBuffer();
        loadingTask = pdfjsLib.getDocument({
          ...commonOpts,
          data: new Uint8Array(buffer),
        });
      }

      const pdfDoc = await loadingTask.promise;
      if (openSeq !== this._openSeq) {
        try { pdfDoc.destroy(); } catch (_) {}
        return false;
      }
      const openMs = Math.round((performance.now() - tStart) * 10) / 10;

      const firstPage = await pdfDoc.getPage(1);
      const vp1 = firstPage.getViewport({ scale: 1 });
      this.defaultAspect = vp1.height / vp1.width;

      this.pdfDoc = pdfDoc;
      this.docId = opts.docId || `pdf:${file.name}:${file.size}`;
      this.docTitle = opts.docTitle || (file.name.replace(/\.pdf$/i, '') || file.name);
      this.numPages = pdfDoc.numPages;
      const initialPage = Math.min(
        this.numPages,
        Math.max(1, Math.floor(Number(opts.initialPage) || 1))
      );
      this.currentPage = initialPage;

      this._rebuildSlots();
      if (initialPage > 1 && this.slots[initialPage]) {
        this.viewportEl.scrollTop = Math.max(0, this.slots[initialPage].el.offsetTop - 12);
      } else {
        this.viewportEl.scrollTop = 0;
      }
      this.onDocChange(this.docTitle, true);
      this.onPageChange(initialPage, this.numPages);

      await this._renderSlot(initialPage);
      const firstPageMs = Math.round((performance.now() - tStart) * 10) / 10;

      if (initialPage > 1) {
        for (const n of [initialPage + 1, initialPage - 1]) {
          if (n >= 1 && n <= this.numPages) this._renderSlot(n).catch(() => {});
        }
      } else {
        this.updateVisiblePages();
      }
      this._emitHistoryChange();

      this.metrics.recordPdfOpen({
        mode: openMode,
        filename: file.name,
        sizeMB,
        numPages: pdfDoc.numPages,
        ok: true,
        error: null,
        openMs,
        firstPageMs,
      });

      this.onPdfTiming(`${file.name} (${pdfDoc.numPages}s, ${sizeMB}MB) | ilk: ${firstPageMs} ms`);
      this.onToast(`PDF açıldı: ilk sayfa ${firstPageMs} ms`);
      return { ok: true, numPages: pdfDoc.numPages };
    } catch (err) {
      if (openSeq !== this._openSeq) return false; // yerine yenisi açıldı; hata değil
      const failMs = Math.round((performance.now() - tStart) * 10) / 10;
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        if (this.activeBlobUrl === blobUrl) this.activeBlobUrl = null;
      }
      const errMsg = err && err.message ? err.message : String(err);
      this.metrics.recordPdfOpen({
        mode: openMode,
        filename: file.name,
        sizeMB,
        numPages: 0,
        ok: false,
        error: errMsg,
        openMs: failMs,
        firstPageMs: null,
      });
      this.onPdfTiming(`PDF hata (${openMode}): ${errMsg}`);
      this.onToast(`PDF açılamadı: ${errMsg}`);
      if (!opts.noBlankFallback) {
        await this.initBlankMode();
      }
      return false;
    }
  }

  _rebuildSlots() {
    this.pagesContainerEl.innerHTML = '';
    this.slots = new Array(this.numPages + 1);
    this.renderedPages.clear();
    this.allocatedPages.clear();

    const frag = document.createDocumentFragment();
    for (let i = 1; i <= this.numPages; i++) {
      const slot = this._createSlot(i);
      this.slots[i] = slot;
      frag.appendChild(slot.el);
    }
    this.pagesContainerEl.appendChild(frag);
  }

  _createSlot(pageNum) {
    const cssW = Math.round(this.basePageWidth * this.zoom);
    const cssH = Math.round(cssW * this.defaultAspect);

    const el = document.createElement('div');
    el.className = 'page-slot';
    el.dataset.page = String(pageNum);
    el.style.width = `${cssW}px`;
    el.style.height = `${cssH}px`;

    const pdfCanvas = document.createElement('canvas');
    pdfCanvas.className = 'pdf-canvas';
    pdfCanvas.width = 0;
    pdfCanvas.height = 0;

    // Fosforlu katmanı (mix-blend-mode: multiply, opacity ile yazıyı kapatmaz ve üst üste koyulaşmaz)
    const hlCanvas = document.createElement('canvas');
    hlCanvas.className = 'hl-canvas';
    hlCanvas.width = 0;
    hlCanvas.height = 0;

    const inkCanvas = document.createElement('canvas');
    inkCanvas.className = 'ink-canvas';
    inkCanvas.width = 0;
    inkCanvas.height = 0;
    inkCanvas.dataset.page = String(pageNum);

    const badge = document.createElement('div');
    badge.className = 'page-badge';
    badge.textContent = `${pageNum} / ${this.numPages}`;

    const starRail = document.createElement('div');
    starRail.className = 'star-rail';

    el.appendChild(pdfCanvas);
    el.appendChild(hlCanvas);
    el.appendChild(inkCanvas);
    el.appendChild(badge);
    el.appendChild(starRail);

    const slot = {
      pageNum,
      el,
      pdfCanvas,
      hlCanvas,
      inkCanvas,
      hlCtx: null,
      inkCtx: null,
      badge,
      starRail,
      aspect: this.defaultAspect,
      cssW,
      cssH,
      pxW: 0,
      pxH: 0,
      dpr: 1,
      rendered: false,
      renderedZoom: 0,
      renderingZoom: 0,
      pdfPage: null,
      renderTask: null,
      renderChain: Promise.resolve(),
      renderToken: 0,
      activeRenderPromise: null,
      strokes: [],
    };

    this._bindInkCanvasEvents(slot);
    return slot;
  }

  _ensureHlCanvas(slot) {
    if (!slot || slot.pxW <= 0 || slot.pxH <= 0) return null;
    if (slot.hlCanvas.width !== slot.pxW || slot.hlCanvas.height !== slot.pxH) {
      slot.hlCanvas.width = slot.pxW;
      slot.hlCanvas.height = slot.pxH;
      slot.hlCtx = slot.hlCanvas.getContext('2d');
    } else if (!slot.hlCtx) {
      slot.hlCtx = slot.hlCanvas.getContext('2d');
    }
    return slot.hlCtx;
  }

  _redrawSlotStrokes(slot) {
    if (!slot || slot.pxW <= 0 || slot.pxH <= 0) return;
    if (!slot.inkCtx) slot.inkCtx = slot.inkCanvas.getContext('2d');
    const hasHl = slot.strokes.some((s) => s.tool === 'highlighter');
    let hlCtx = null;
    if (hasHl) {
      hlCtx = this._ensureHlCanvas(slot);
    } else if (slot.hlCanvas.width > 0) {
      if (!slot.hlCtx) slot.hlCtx = slot.hlCanvas.getContext('2d');
      slot.hlCtx.clearRect(0, 0, slot.hlCanvas.width, slot.hlCanvas.height);
    }
    redrawPageStrokes(slot.inkCtx, hlCtx, slot.strokes, slot.pxW, slot.pxH);
  }

  setStarsList(stars) {
    this.starsByPage.clear();
    for (const s of stars || []) {
      if (s.docId !== this.docId) continue;
      if (!this.starsByPage.has(s.page)) this.starsByPage.set(s.page, []);
      this.starsByPage.get(s.page).push(s);
    }
    for (const pageNum of this.renderedPages) {
      this._renderStarsForSlot(this.slots[pageNum]);
    }
  }

  _renderStarsForSlot(slot) {
    if (!slot) return;
    slot.starRail.innerHTML = '';
    const list = this.starsByPage.get(slot.pageNum) || [];
    for (const star of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'star-pin';
      btn.textContent = '⭐';
      btn.title = new Date(star.epochMs).toLocaleTimeString('tr-TR');
      btn.style.top = `${Math.min(92, Math.max(8, (star.yNorm || 0.2) * 100))}%`;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.onStarClick(star);
      });
      slot.starRail.appendChild(btn);
    }
  }

  _findCurrentPageFromScroll() {
    if (this.numPages <= 1) return 1;
    const midY = this.viewportEl.scrollTop + this.viewportEl.clientHeight * 0.45;

    let lo = 1;
    let hi = this.numPages;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const slot = this.slots[mid];
      if (!slot) break;
      const bottom = slot.el.offsetTop + slot.el.offsetHeight;
      if (bottom < midY) lo = mid + 1;
      else hi = mid;
    }
    return Math.min(this.numPages, Math.max(1, lo));
  }

  async updateVisiblePages() {
    const seq = ++this._visibleUpdateSeq;
    const cur = this._findCurrentPageFromScroll();
    if (cur !== this.currentPage) {
      this.currentPage = cur;
      this.onPageChange(this.currentPage, this.numPages);
      this._emitHistoryChange();
    }

    const wanted = new Set();
    for (let p = cur - 1; p <= cur + 1; p++) {
      if (p >= 1 && p <= this.numPages) wanted.add(p);
    }

    for (const p of Array.from(new Set([...this.renderedPages, ...this.allocatedPages]))) {
      if (!wanted.has(p)) {
        this._releaseSlot(p);
      }
    }

    const order = [cur, cur + 1, cur - 1].filter((p) => wanted.has(p));
    for (const p of order) {
      if (seq !== this._visibleUpdateSeq) return;
      await this._renderSlot(p);
    }
    if (seq === this._visibleUpdateSeq) {
      this._emitHistoryChange();
    }
  }

  _releaseSlot(pageNum) {
    const slot = this.slots[pageNum];
    if (!slot) return;
    if (this.activeStroke && this.activeStroke.page === pageNum) {
      this._finishActiveStroke(false);
    }
    if (this.activeEraser && this.activeEraser.page === pageNum) {
      this._finishActiveEraser();
    }
    if (this.liveCanvas.parentElement === slot.el) {
      this._hideLiveCanvas(true);
    }
    slot.renderToken += 1;
    slot.renderingZoom = 0;
    slot.activeRenderPromise = null;
    if (slot.renderTask) {
      try {
        slot.renderTask.cancel();
      } catch (_) {}
      slot.renderTask = null;
    }
    if (slot.pdfPage) {
      try {
        slot.pdfPage.cleanup();
      } catch (_) {}
      slot.pdfPage = null;
    }
    slot.pdfCanvas.width = 0;
    slot.pdfCanvas.height = 0;
    slot.hlCanvas.width = 0;
    slot.hlCanvas.height = 0;
    slot.inkCanvas.width = 0;
    slot.inkCanvas.height = 0;
    slot.hlCtx = null;
    slot.inkCtx = null;
    slot.pxW = 0;
    slot.pxH = 0;
    slot.rendered = false;
    slot.renderedZoom = 0;
    slot.strokes = [];
    this.renderedPages.delete(pageNum);
    this.allocatedPages.delete(pageNum);
  }

  async _renderSlot(pageNum) {
    const slot = this.slots[pageNum];
    if (!slot) return false;

    if (
      slot.rendered &&
      slot.renderedZoom === this.zoom &&
      slot.pdfCanvas.width > 0 &&
      !slot.activeRenderPromise
    ) {
      this._renderStarsForSlot(slot);
      return true;
    }

    if (slot.activeRenderPromise && slot.renderingZoom === this.zoom) {
      return slot.activeRenderPromise;
    }

    const myToken = ++slot.renderToken;
    const targetZoom = this.zoom;
    slot.renderingZoom = targetZoom;

    if (slot.renderTask) {
      try {
        slot.renderTask.cancel();
      } catch (_) {}
    }

    const prevChain = slot.renderChain;
    const run = async () => {
      await prevChain.catch(() => {});
      if (slot.renderToken !== myToken) return false;

      let pdfPage = null;
      if (this.pdfDoc) {
        try {
          pdfPage = await this.pdfDoc.getPage(pageNum);
          if (slot.renderToken !== myToken) {
            if (!slot.pdfPage) {
              try {
                pdfPage.cleanup();
              } catch (_) {}
            }
            return false;
          }
          slot.pdfPage = pdfPage;
          const vp1 = pdfPage.getViewport({ scale: 1 });
          slot.aspect = vp1.height / vp1.width;
        } catch (err) {
          return false;
        }
      }

      const cssW = Math.round(this.basePageWidth * targetZoom);
      const cssH = Math.round(cssW * slot.aspect);
      slot.cssW = cssW;
      slot.cssH = cssH;
      slot.el.style.width = `${cssW}px`;
      slot.el.style.height = `${cssH}px`;
      slot.badge.textContent = `${pageNum} / ${this.numPages}`;

      const { dpr, pxW, pxH } = this._calcCanvasSize(cssW, cssH);
      slot.dpr = dpr;
      slot.pxW = pxW;
      slot.pxH = pxH;

      this.allocatedPages.add(pageNum);
      slot.pdfCanvas.width = pxW;
      slot.pdfCanvas.height = pxH;
      const pdfCtx = slot.pdfCanvas.getContext('2d', { alpha: false });

      if (pdfPage) {
        const vp1 = pdfPage.getViewport({ scale: 1 });
        const scale = pxW / vp1.width;
        const viewport = pdfPage.getViewport({ scale });
        pdfCtx.fillStyle = '#ffffff';
        pdfCtx.fillRect(0, 0, pxW, pxH);

        const renderTask = pdfPage.render({ canvasContext: pdfCtx, viewport });
        slot.renderTask = renderTask;
        try {
          await renderTask.promise;
        } catch (err) {
          if (err && err.name === 'RenderingCancelledException') return false;
          throw err;
        } finally {
          if (slot.renderTask === renderTask) slot.renderTask = null;
        }
      } else {
        // Boş sayfa arka planı (hafif noktalı defter görünümü)
        pdfCtx.fillStyle = '#ffffff';
        pdfCtx.fillRect(0, 0, pxW, pxH);
        pdfCtx.fillStyle = '#cbd5e1';
        const step = Math.round(28 * dpr * targetZoom);
        if (step >= 12) {
          const dotR = Math.max(1, dpr * 0.7);
          for (let y = step; y < pxH; y += step) {
            for (let x = step; x < pxW; x += step) {
              pdfCtx.fillRect(x, y, dotR, dotR);
            }
          }
        }
      }

      if (slot.renderToken !== myToken) return false;

      // Kalem tuvali ve kayıtlı çizgiler
      slot.inkCanvas.width = pxW;
      slot.inkCanvas.height = pxH;
      slot.inkCtx = slot.inkCanvas.getContext('2d');
      slot.hlCanvas.width = 0;
      slot.hlCanvas.height = 0;
      slot.hlCtx = null;

      try {
        let chain;
        let strokes;
        // Okuma sürerken yeni yazma/silme sıraya girdiyse yeniden oku.
        do {
          chain = this._strokeIoChain;
          await chain;
          strokes = await getStrokesByPage(this.docId, pageNum);
          if (slot.renderToken !== myToken) return false;
        } while (chain !== this._strokeIoChain);
        for (const u of this.unsavedStrokes.values()) {
          if (u.docId === this.docId && u.page === pageNum) strokes.push(u);
        }
        slot.strokes = (strokes || []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      } catch (_) {
        if (slot.renderToken !== myToken) return false;
        slot.strokes = [];
      }

      this._redrawSlotStrokes(slot);
      this._renderStarsForSlot(slot);
      slot.rendered = true;
      slot.renderedZoom = targetZoom;
      this.renderedPages.add(pageNum);
      return true;
    };

    const nextPromise = run().finally(() => {
      if (slot.renderToken === myToken) {
        slot.activeRenderPromise = null;
        slot.renderingZoom = 0;
      } else if (!this.allocatedPages.has(pageNum)) {
        slot.pdfCanvas.width = 0;
        slot.pdfCanvas.height = 0;
        slot.hlCanvas.width = 0;
        slot.hlCanvas.height = 0;
        slot.inkCanvas.width = 0;
        slot.inkCanvas.height = 0;
      }
    });

    slot.activeRenderPromise = nextPromise;
    slot.renderChain = nextPromise.catch(() => {});
    return nextPromise;
  }

  async jumpToPage(targetPage) {
    const p = Math.min(this.numPages, Math.max(1, Math.floor(Number(targetPage) || 1)));
    const slot = this.slots[p];
    if (!slot) return;

    const fromPage = this.currentPage;
    const t0 = performance.now();

    this.viewportEl.scrollTop = Math.max(0, slot.el.offsetTop - 12);
    this.currentPage = p;
    this.onPageChange(p, this.numPages);

    const wanted = new Set([p - 1, p, p + 1].filter((n) => n >= 1 && n <= this.numPages));
    for (const oldP of Array.from(new Set([...this.renderedPages, ...this.allocatedPages]))) {
      if (!wanted.has(oldP)) this._releaseSlot(oldP);
    }

    const completed = await this._renderSlot(p);
    const jumpMs = Math.round((performance.now() - t0) * 10) / 10;

    if (completed && fromPage !== p) {
      this.metrics.recordPdfJump(fromPage, p, jumpMs);
      this.onPdfTiming(`Sayfa ${fromPage}→${p}: ${jumpMs} ms`);
    }

    this._emitHistoryChange();

    for (const n of [p + 1, p - 1]) {
      if (wanted.has(n)) this._renderSlot(n).catch(() => {});
    }
  }

  async setZoom(newZoom, focalClientX = null, focalClientY = null) {
    const clamped = Math.min(3.0, Math.max(0.5, Math.round(newZoom * 100) / 100));
    if (clamped === this.zoom) return;
    if (this.activeStroke) {
      this._finishActiveStroke(false);
    }
    if (this.activeEraser) {
      this._finishActiveEraser();
    }

    const oldZoom = this.zoom;
    const ratio = clamped / oldZoom;

    const rect = this.viewportEl.getBoundingClientRect();
    const fx = focalClientX != null ? focalClientX - rect.left : rect.width * 0.5;
    const fy = focalClientY != null ? focalClientY - rect.top : rect.height * 0.5;
    const prevScrollLeft = this.viewportEl.scrollLeft;
    const prevScrollTop = this.viewportEl.scrollTop;

    this.zoom = clamped;
    this.onZoomChange(this.zoom);

    for (let i = 1; i <= this.numPages; i++) {
      const slot = this.slots[i];
      if (!slot) continue;
      slot.cssW = Math.round(this.basePageWidth * this.zoom);
      slot.cssH = Math.round(slot.cssW * slot.aspect);
      slot.el.style.width = `${slot.cssW}px`;
      slot.el.style.height = `${slot.cssH}px`;
      slot.renderedZoom = 0;
    }

    this.viewportEl.scrollLeft = Math.max(0, (prevScrollLeft + fx) * ratio - fx);
    this.viewportEl.scrollTop = Math.max(0, (prevScrollTop + fy) * ratio - fy);

    await this.updateVisiblePages();
  }

  // --- Geri Al / İleri Al ---
  async undo() {
    const slot = this.slots[this.currentPage];
    if (!slot) return;
    const hist = this._getPageHistory(this.currentPage);

    const action = hist.undo.pop();
    if (!action) {
      this.onToast('Bu sayfada geri alınacak işlem yok');
      this._emitHistoryChange();
      return;
    }

    if (action.type === 'add') {
      const idx = slot.strokes.findIndex((s) => s.id === action.stroke.id);
      if (idx !== -1) slot.strokes.splice(idx, 1);
      this._redrawSlotStrokes(slot);
      hist.redo.push(action);
      this._emitHistoryChange();
      try {
        await this._enqueueStrokeIo(() => deleteStroke(action.stroke.id));
        this.onSaveState('Kaydedildi (geri alındı)');
      } catch (_) {
        this.onSaveState('Silme hatası', true);
      }
    } else if (action.type === 'erase') {
      const existingIds = new Set(slot.strokes.map((s) => s.id));
      for (const st of action.strokes) {
        if (!existingIds.has(st.id)) {
          slot.strokes.push(st);
        }
      }
      slot.strokes.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      this._redrawSlotStrokes(slot);
      hist.redo.push(action);
      this._emitHistoryChange();
      try {
        await this._enqueueStrokeIo(async () => {
          for (const st of action.strokes) {
            await saveStroke(st);
          }
        });
        this.onSaveState('Kaydedildi (silme geri alındı)');
      } catch (_) {
        this.onSaveState('Kayıt hatası', true);
      }
    }
  }

  async redo() {
    const slot = this.slots[this.currentPage];
    if (!slot) return;
    const hist = this._getPageHistory(this.currentPage);
    const action = hist.redo.pop();
    if (!action) {
      this._emitHistoryChange();
      return;
    }

    if (action.type === 'add') {
      if (!slot.strokes.some((s) => s.id === action.stroke.id)) {
        slot.strokes.push(action.stroke);
        slot.strokes.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      }
      this._redrawSlotStrokes(slot);
      hist.undo.push(action);
      this._emitHistoryChange();
      try {
        await this._enqueueStrokeIo(() => saveStroke(action.stroke));
        this.onSaveState('Kaydedildi (ileri alındı)');
      } catch (_) {
        this.onSaveState('Kayıt hatası', true);
      }
    } else if (action.type === 'erase') {
      const delIds = new Set(action.strokes.map((s) => s.id));
      slot.strokes = slot.strokes.filter((s) => !delIds.has(s.id));
      this._redrawSlotStrokes(slot);
      hist.undo.push(action);
      this._emitHistoryChange();
      try {
        await this._enqueueStrokeIo(async () => {
          for (const st of action.strokes) {
            await deleteStroke(st.id);
          }
        });
        this.onSaveState('Kaydedildi (silme ileri alındı)');
      } catch (_) {
        this.onSaveState('Silme hatası', true);
      }
    }
  }

  async clearCurrentPageStrokes() {
    const page = this.currentPage;
    const docId = this.docId;
    const slot = this.slots[page];
    if (!slot) return;
    if (slot.strokes.length > 0) {
      const hist = this._getPageHistory(page);
      hist.undo.push({ type: 'erase', strokes: slot.strokes });
      hist.redo = [];
    }
    slot.strokes = [];
    this._redrawSlotStrokes(slot);
    this._emitHistoryChange();
    await this._enqueueStrokeIo(() => clearStrokesByPage(docId, page));
    this.onSaveState('Sayfa temizlendi');
  }

  // --- Kalem & Silgi Girişi (D1) ---
  _isPenAllowed(ev) {
    if (ev.pointerType === 'pen') return true;
    if (this.allowMouseDraw && ev.pointerType === 'mouse' && ev.button === 0 && !this.listenMode) {
      this.metrics.d1.mouseFallbackUsed = true;
      return true;
    }
    return false;
  }

  _eventToNormPointWithRect(ev, rect) {
    const x = rect.width > 0 ? Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)) : 0;
    const y = rect.height > 0 ? Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height)) : 0;
    const pressure = typeof ev.pressure === 'number' && ev.pressure > 0 ? ev.pressure : 0.5;
    return [x, y, pressure, Date.now()];
  }

  _eraseAtPoint(slot, xNorm, yNorm, rect) {
    if (!slot || !this.activeEraser) return;
    const hits = findStrokesHitByEraser(slot.strokes, xNorm, yNorm, rect.width, rect.height, 14);
    if (hits.length === 0) return;

    const hitIds = new Set(hits.map((h) => h.id));
    slot.strokes = slot.strokes.filter((s) => !hitIds.has(s.id));
    for (const h of hits) {
      if (!this.activeEraser.removedIds.has(h.id)) {
        this.activeEraser.removedIds.add(h.id);
        this.activeEraser.removed.push(h);
      }
    }
    this._redrawSlotStrokes(slot);
  }

  async _finishActiveEraser() {
    const er = this.activeEraser;
    if (!er) return;
    this.activeEraser = null;
    try {
      er.slot.inkCanvas.releasePointerCapture(er.pointerId);
    } catch (_) {}

    if (er.removed.length === 0) return;

    const hist = this._getPageHistory(er.page);
    hist.undo.push({ type: 'erase', strokes: er.removed });
    hist.redo = [];
    this._emitHistoryChange();

    this.onSaveState('Kaydediliyor...');
    try {
      await this._enqueueStrokeIo(async () => {
        for (const st of er.removed) {
          await deleteStroke(st.id);
        }
      });
      this.onSaveState('Kaydedildi');
    } catch (_) {
      this.onSaveState('Silme hatası', true);
    }
  }

  _bindInkCanvasEvents(slot) {
    const canvas = slot.inkCanvas;

    canvas.addEventListener('pointerdown', (ev) => {
      // Dinle modunda parmakla/fareyle tek dokunuş çizginin sesine gider
      if (this.listenMode && ev.pointerType !== 'pen') {
        ev.preventDefault();
        this._handleStrokeTapLookup(ev, slot);
        return;
      }

      if (!this._isPenAllowed(ev)) return;

      ev.preventDefault();
      ev.stopPropagation();

      if (this.activeStroke) {
        this._finishActiveStroke(false);
      }
      if (this.activeEraser) {
        this._finishActiveEraser();
      }

      this._cancelTouchGestures();
      this.brokenMoveFlag = false;
      this.lastActiveDrawRafTs = null;

      try {
        canvas.setPointerCapture(ev.pointerId);
      } catch (_) {}

      const rect = canvas.getBoundingClientRect();

      // Silgi aracı
      if (this.tool === 'eraser') {
        this.activeEraser = {
          page: slot.pageNum,
          slot,
          pointerId: ev.pointerId,
          rect,
          removed: [],
          removedIds: new Set(),
        };
        const pt = this._eventToNormPointWithRect(ev, rect);
        this._eraseAtPoint(slot, pt[0], pt[1], rect);
        return;
      }

      // Kalem / Fosforlu çizimi (tek çizim motoru: perfect-freehand)
      const modeUsed = isFreehandAvailable() ? 'perfect-freehand' : 'quadratic-fallback';
      this.metrics.d1.modesUsed.add(modeUsed);

      const pt = this._eventToNormPointWithRect(ev, rect);
      this.predictedPoints = null;
      this.activeStroke = {
        id: `str-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        docId: this.docId,
        page: slot.pageNum,
        slot,
        rect,
        pointerId: ev.pointerId,
        tool: this.tool,
        color: this.penColor,
        widthMm: this.penWidthMm,
        mode: modeUsed,
        createdAt: pt[3],
        startEpochMs: pt[3],
        endEpochMs: pt[3],
        points: [pt],
      };

      if (this.tool === 'highlighter') {
        // Fosforlu canlı çizimi hlCanvas üstünde: anlık görüntü al, üst üste koyulaşmaz
        this._ensureHlCanvas(slot);
        if (this.hlSnapshotCanvas.width !== slot.pxW || this.hlSnapshotCanvas.height !== slot.pxH) {
          this.hlSnapshotCanvas.width = slot.pxW;
          this.hlSnapshotCanvas.height = slot.pxH;
        }
        this.hlSnapshotCtx.clearRect(0, 0, slot.pxW, slot.pxH);
        this.hlSnapshotCtx.drawImage(slot.hlCanvas, 0, 0);
      } else {
        // Kalem canlı çizimi desynchronized liveCanvas üstünde
        if (this.liveCanvas.width !== slot.pxW || this.liveCanvas.height !== slot.pxH) {
          this.liveCanvas.width = slot.pxW;
          this.liveCanvas.height = slot.pxH;
        } else if (this.liveCtx) {
          this.liveCtx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);
        }
        if (this.liveCanvas.parentElement !== slot.el) {
          slot.el.appendChild(this.liveCanvas);
        }
        this.liveCanvas.classList.remove('hidden');
      }

      this._queueRenderAndMeasure(normalizeEventTimeStamp(ev));
    });

    canvas.addEventListener('pointermove', (ev) => {
      // Silgi hareketi
      if (this.activeEraser && ev.pointerId === this.activeEraser.pointerId) {
        ev.preventDefault();
        ev.stopPropagation();
        const coalesced =
          typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : null;
        const list = coalesced && coalesced.length > 0 ? coalesced : [ev];
        const rect = this.activeEraser.rect;
        for (let i = 0; i < list.length; i++) {
          const pt = this._eventToNormPointWithRect(list[i], rect);
          this._eraseAtPoint(this.activeEraser.slot, pt[0], pt[1], rect);
        }
        return;
      }

      // pointerdown olmadan kalem hareketi geldiyse kopan çizgi olarak say
      if (!this.activeStroke) {
        if (ev.pointerType === 'pen' && (ev.buttons > 0 || ev.pressure > 0)) {
          if (!this.brokenMoveFlag) {
            this.brokenMoveFlag = true;
            this.metrics.d1.moveWithoutDown += 1;
            this.onLatencyUpdate();
          }
        } else if (ev.pointerType === 'pen' && ev.buttons === 0) {
          this.brokenMoveFlag = false;
        }
        return;
      }

      if (ev.pointerId !== this.activeStroke.pointerId) return;
      ev.preventDefault();
      ev.stopPropagation();

      const rect = this.activeStroke.rect;
      const coalesced =
        typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : null;
      const list = coalesced && coalesced.length > 0 ? coalesced : [ev];
      if (coalesced && coalesced.length > 1) {
        this.metrics.d1.coalescedMultiCount += 1;
      }

      const tsSource = list[0] && list[0].timeStamp > 0 ? list[0] : ev;
      const earliestTs = normalizeEventTimeStamp(tsSource);
      const pts = this.activeStroke.points;
      for (let i = 0; i < list.length; i++) {
        const pt = this._eventToNormPointWithRect(list[i], rect);
        pts.push(pt);
        this.activeStroke.endEpochMs = pt[3];
      }

      // Tahmin noktaları (yalnızca canlı çizimde gösterilir, kaydedilmez)
      if (typeof ev.getPredictedEvents === 'function') {
        const predicted = ev.getPredictedEvents();
        if (predicted && predicted.length > 0) {
          const count = Math.min(2, predicted.length);
          const arr = new Array(count);
          for (let i = 0; i < count; i++) {
            arr[i] = this._eventToNormPointWithRect(predicted[i], rect);
          }
          this.predictedPoints = arr;
        } else {
          this.predictedPoints = null;
        }
      } else {
        this.predictedPoints = null;
      }

      this._queueRenderAndMeasure(earliestTs);
    });

    canvas.addEventListener('pointerup', (ev) => {
      if (ev.pointerType === 'pen') this.brokenMoveFlag = false;
      if (this.activeEraser && ev.pointerId === this.activeEraser.pointerId) {
        ev.preventDefault();
        ev.stopPropagation();
        this._finishActiveEraser();
        return;
      }
      if (!this.activeStroke || ev.pointerId !== this.activeStroke.pointerId) return;
      ev.preventDefault();
      ev.stopPropagation();
      this._finishActiveStroke(false);
    });

    canvas.addEventListener('pointercancel', (ev) => {
      if (this.activeEraser && ev.pointerId === this.activeEraser.pointerId) {
        this._finishActiveEraser();
        return;
      }
      if (!this.activeStroke || ev.pointerId !== this.activeStroke.pointerId) return;
      if (ev.pointerType === 'pen') {
        this.metrics.d1.pointerCancelCount += 1;
        this.onLatencyUpdate();
      }
      this._finishActiveStroke(true);
    });
  }

  _queueRenderAndMeasure(eventTs) {
    if (this.pendingLatencyTs === null || eventTs < this.pendingLatencyTs) {
      this.pendingLatencyTs = eventTs;
    }
    if (this.drawRafId !== null) return;

    this.drawRafId = requestAnimationFrame((rafTs) => {
      this.drawRafId = null;

      if (this.lastActiveDrawRafTs !== null) {
        this.metrics.recordActiveFrameDelta(rafTs - this.lastActiveDrawRafTs);
      }
      this.lastActiveDrawRafTs = rafTs;

      this._paintActiveStrokeFrame();

      if (this.pendingLatencyTs !== null) {
        const now = performance.now();
        const dt = now - this.pendingLatencyTs;
        if (dt >= 0) {
          this.metrics.recordLatencyMs(dt);
        }
        this.pendingLatencyTs = null;
        // Çizim sırasında her karede DOM güncellemesini önle (gecikme koruması)
        if (now - this.lastLatencyUiTs >= LATENCY_UI_THROTTLE_MS) {
          this.lastLatencyUiTs = now;
          this.onLatencyUpdate();
        }
      }
    });
  }

  _paintActiveStrokeFrame() {
    const st = this.activeStroke;
    if (!st) return;
    const slot = st.slot;
    if (!slot || slot.pxW <= 0 || slot.pxH <= 0) return;

    if (st.tool === 'highlighter') {
      const hlCtx = slot.hlCtx || this._ensureHlCanvas(slot);
      if (!hlCtx) return;
      hlCtx.clearRect(0, 0, slot.pxW, slot.pxH);
      hlCtx.drawImage(this.hlSnapshotCanvas, 0, 0);
      drawStroke(hlCtx, st, slot.pxW, slot.pxH, this.predictedPoints);
    } else {
      const ctx = this.liveCtx;
      if (!ctx) return;
      ctx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);
      drawStroke(ctx, st, slot.pxW, slot.pxH, this.predictedPoints);
    }
  }

  async _finishActiveStroke(wasCanceled) {
    const st = this.activeStroke;
    if (!st) return;
    this.activeStroke = null;
    this.predictedPoints = null;
    this.pendingLatencyTs = null;
    this.lastActiveDrawRafTs = null;
    if (this.drawRafId !== null) {
      cancelAnimationFrame(this.drawRafId);
      this.drawRafId = null;
    }

    const slot = st.slot;
    try {
      slot.inkCanvas.releasePointerCapture(st.pointerId);
    } catch (_) {}

    // Kalıcı tuvale aktar (tahmin noktaları olmadan, canlı ile birebir aynı çizim)
    if (slot.pxW > 0 && slot.pxH > 0) {
      if (st.tool === 'highlighter') {
        const hlCtx = slot.hlCtx || this._ensureHlCanvas(slot);
        if (hlCtx) {
          hlCtx.clearRect(0, 0, slot.pxW, slot.pxH);
          hlCtx.drawImage(this.hlSnapshotCanvas, 0, 0);
          drawStroke(hlCtx, st, slot.pxW, slot.pxH, null);
        }
      } else {
        const inkCtx = slot.inkCtx || slot.inkCanvas.getContext('2d');
        slot.inkCtx = inkCtx;
        drawStroke(inkCtx, st, slot.pxW, slot.pxH, null);
        this._hideLiveCanvas(false);
      }
    } else {
      this._hideLiveCanvas(false);
    }

    const record = {
      id: st.id,
      docId: st.docId,
      page: st.page,
      tool: st.tool,
      color: st.color,
      widthMm: st.widthMm,
      mode: st.mode,
      createdAt: st.createdAt,
      startEpochMs: st.startEpochMs,
      endEpochMs: st.endEpochMs,
      points: st.points,
    };

    slot.strokes.push(record);

    const hist = this._getPageHistory(st.page);
    hist.undo.push({ type: 'add', stroke: record });
    hist.redo = [];
    this._emitHistoryChange();

    this.metrics.d1.strokesCompleted += 1;
    this.metrics.d1.pointsRecorded += record.points.length;
    this.lastLatencyUiTs = performance.now();
    this.onLatencyUpdate();

    this.onSaveState('Kaydediliyor...');
    try {
      await this._enqueueStrokeIo(() => saveStroke(record));
      this.onSaveState(wasCanceled ? 'Kaydedildi (iptal sonrası)' : 'Kaydedildi');
    } catch (err) {
      this.unsavedStrokes.set(record.id, record);
      this.onSaveState('Kayıt hatası!', true);
    }
  }

  // --- Dokunarak Çizgiden Sese Gitme ---
  _handleStrokeTapLookup(ev, slot) {
    if (!slot) return;
    const rect = slot.inkCanvas.getBoundingClientRect();
    const xNorm = (ev.clientX - rect.left) / rect.width;
    const yNorm = (ev.clientY - rect.top) / rect.height;

    this._showTapRipple(slot, ev.clientX - rect.left, ev.clientY - rect.top);
    const hit = findClosestStroke(slot.strokes, xNorm, yNorm, rect.width, rect.height, 30);
    if (!hit) {
      this.onToast('Yakında çizgi bulunamadı');
      return;
    }
    this.onStrokeAudioSeek(hit.pointEpochMs, slot.pageNum, hit.stroke);
  }

  _showTapRipple(slot, xCss, yCss) {
    const r = document.createElement('div');
    r.className = 'tap-ripple';
    r.style.left = `${xCss}px`;
    r.style.top = `${yCss}px`;
    slot.el.appendChild(r);
    setTimeout(() => r.remove(), 600);
  }

  // --- Parmakla Kaydırma, Atalet, Çimdikle Yakınlaştırma & Uzun Basma ---
  _cancelTouchGestures() {
    this.touches.clear();
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    if (this.pinchState) {
      this.pagesContainerEl.style.transform = '';
      this.pinchState = null;
    }
    if (this.inertiaRafId) {
      cancelAnimationFrame(this.inertiaRafId);
      this.inertiaRafId = null;
    }
  }

  _bindViewportEvents() {
    const vp = this.viewportEl;

    // iPad Safari büyüteç / metin seçimi / Scribble engelleme
    vp.addEventListener(
      'touchstart',
      (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest('.star-pin')) return;
        ev.preventDefault();
      },
      { passive: false }
    );
    vp.addEventListener('contextmenu', (ev) => ev.preventDefault());
    vp.addEventListener('selectstart', (ev) => ev.preventDefault());
    vp.addEventListener('gesturestart', (ev) => ev.preventDefault());

    // Kaydırma değiştikçe yalnız görünür ±1 sayfaları güncelle
    vp.addEventListener('scroll', () => {
      if (this.scrollUpdateRaf !== null) return;
      this.scrollUpdateRaf = requestAnimationFrame(() => {
        this.scrollUpdateRaf = null;
        this.updateVisiblePages();
      });
    });

    // Parmak (touch) pointer olayları: 1 parmak kaydırır/uzun basar, 2 parmak yakınlaştırır
    vp.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType !== 'touch') return;
      if (this.activeStroke || this.activeEraser) return; // Avuç içi reddi
      if (ev.target && ev.target.closest && ev.target.closest('.star-pin')) return;

      if (this.inertiaRafId) {
        cancelAnimationFrame(this.inertiaRafId);
        this.inertiaRafId = null;
      }

      const slotEl = ev.target && ev.target.closest ? ev.target.closest('.page-slot') : null;
      const pageNum = slotEl ? Number(slotEl.dataset.page) : null;

      this.touches.set(ev.pointerId, {
        x: ev.clientX,
        y: ev.clientY,
        startX: ev.clientX,
        startY: ev.clientY,
        moved: false,
        pageNum,
        clientX: ev.clientX,
        clientY: ev.clientY,
      });

      this.scrollVelocity = { vx: 0, vy: 0, lastTs: performance.now() };

      if (this.touches.size === 1 && !this.listenMode && pageNum) {
        const slot = this.slots[pageNum];
        const snapX = ev.clientX;
        const snapY = ev.clientY;
        this.longPressTimer = setTimeout(() => {
          this.longPressTimer = null;
          if (this.touches.size === 1 && !this.activeStroke && !this.activeEraser) {
            const t = this.touches.values().next().value;
            if (t && !t.moved) {
              this._handleStrokeTapLookup({ clientX: snapX, clientY: snapY }, slot);
              t.moved = true;
            }
          }
        }, 500);
      } else if (this.touches.size === 2) {
        if (this.longPressTimer) {
          clearTimeout(this.longPressTimer);
          this.longPressTimer = null;
        }
        const pts = Array.from(this.touches.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        this.pinchState = {
          startDist: dist,
          startZoom: this.zoom,
          currentScale: 1,
          midX: (pts[0].x + pts[1].x) * 0.5,
          midY: (pts[0].y + pts[1].y) * 0.5,
        };
      }
    });

    vp.addEventListener('pointermove', (ev) => {
      if (ev.pointerType !== 'touch') return;
      if (this.activeStroke || this.activeEraser) return;
      const rec = this.touches.get(ev.pointerId);
      if (!rec) return;

      const dx = ev.clientX - rec.x;
      const dy = ev.clientY - rec.y;
      rec.x = ev.clientX;
      rec.y = ev.clientY;

      if (!rec.moved && Math.hypot(ev.clientX - rec.startX, ev.clientY - rec.startY) > 7) {
        rec.moved = true;
        if (this.longPressTimer) {
          clearTimeout(this.longPressTimer);
          this.longPressTimer = null;
        }
      }

      if (this.touches.size === 2 && this.pinchState) {
        const pts = Array.from(this.touches.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        const scale = Math.min(
          3 / this.pinchState.startZoom,
          Math.max(0.5 / this.pinchState.startZoom, dist / this.pinchState.startDist)
        );
        this.pinchState.currentScale = scale;
        this.pagesContainerEl.style.transform = `scale(${scale})`;
      } else if (this.touches.size === 1 && rec.moved) {
        vp.scrollLeft -= dx;
        vp.scrollTop -= dy;
        const now = performance.now();
        const dt = Math.max(1, now - this.scrollVelocity.lastTs);
        this.scrollVelocity.vx = (-dx / dt) * 16;
        this.scrollVelocity.vy = (-dy / dt) * 16;
        this.scrollVelocity.lastTs = now;
      }
    });

    const onTouchEnd = (ev) => {
      if (ev.pointerType !== 'touch') return;
      const rec = this.touches.get(ev.pointerId);
      this.touches.delete(ev.pointerId);

      if (this.longPressTimer) {
        clearTimeout(this.longPressTimer);
        this.longPressTimer = null;
      }

      if (this.pinchState && this.touches.size < 2) {
        const targetZoom = this.pinchState.startZoom * this.pinchState.currentScale;
        const { midX, midY } = this.pinchState;
        this.pagesContainerEl.style.transform = '';
        this.pinchState = null;
        this.setZoom(targetZoom, midX, midY);
        return;
      }

      if (rec && rec.moved && this.touches.size === 0) {
        let { vx, vy } = this.scrollVelocity;
        if (Math.abs(vx) > 1.5 || Math.abs(vy) > 1.5) {
          const glide = () => {
            vp.scrollLeft += vx;
            vp.scrollTop += vy;
            vx *= 0.92;
            vy *= 0.92;
            if (Math.abs(vx) > 0.4 || Math.abs(vy) > 0.4) {
              this.inertiaRafId = requestAnimationFrame(glide);
            } else {
              this.inertiaRafId = null;
            }
          };
          this.inertiaRafId = requestAnimationFrame(glide);
        }
      }
    };

    vp.addEventListener('pointerup', onTouchEnd);
    vp.addEventListener('pointercancel', onTouchEnd);

    // Ekran döndürmede taban genişliğini güncelle
    window.addEventListener('resize', () => {
      const nextBase = this._computeBaseWidth();
      if (Math.abs(nextBase - this.basePageWidth) > 40) {
        if (this.activeStroke) {
          this._finishActiveStroke(false);
        }
        if (this.activeEraser) {
          this._finishActiveEraser();
        }
        this.basePageWidth = nextBase;
        for (let i = 1; i <= this.numPages; i++) {
          const slot = this.slots[i];
          if (!slot) continue;
          slot.cssW = Math.round(this.basePageWidth * this.zoom);
          slot.cssH = Math.round(slot.cssW * slot.aspect);
          slot.el.style.width = `${slot.cssW}px`;
          slot.el.style.height = `${slot.cssH}px`;
          slot.renderedZoom = 0;
        }
        this.updateVisiblePages();
      }
    });
  }
}
