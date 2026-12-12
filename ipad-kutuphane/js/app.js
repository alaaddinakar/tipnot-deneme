// TipNot iPad Not Uygulaması — Ana uygulama orkestrasyonu (D1 + D2 + D3)

import { saveStar, deleteStar, getAllStars, countAllStrokes, saveSegmentMeta, getAllDocs } from './db.js';
import { initAudioStore, writeAudioSegment } from './audio-store.js';
import {
  TARGET_SAMPLE_RATE,
  LONG_AUDIO_WARN_SEC,
  computeEstimatedStartMs,
  formatTimeHHMMSS,
  parseTimeOverrideMs,
  buildStarCutPlan,
  computeDocStarOrdinals,
  buildSegmentFilename,
  countUnlinkedStarDocs,
  decodeAudioFile,
  sliceAudioBufferToWavBlob,
  cutM4aWindowToWavBlob,
} from './audio-import.js';
import { parseM4aFile } from './m4a.js';
import { MetricsTracker, estimateRefreshRate } from './metrics.js';
import { loadPerfectFreehand } from './ink.js';
import { loadPdfJs, DocumentViewer } from './pdf-viewer.js';
import { AudioRecorderManager } from './recorder.js';
import { createLibraryUI } from './library-ui.js';

const $ = (id) => document.getElementById(id);
const TOOL_PREFS_KEY = 'tipnot_tool_prefs_v1';

// --- DOM Referansları ---
const dom = {
  redAlertBanner: $('redAlertBanner'),
  redAlertReason: $('redAlertReason'),
  redAlertTime: $('redAlertTime'),
  btnDismissRedAlert: $('btnDismissRedAlert'),

  docTabTitle: $('docTabTitle'),
  inputPdfFile: $('inputPdfFile'),
  btnBlankPage: $('btnBlankPage'),
  btnPrevPage: $('btnPrevPage'),
  inputJumpPage: $('inputJumpPage'),
  lblTotalPages: $('lblTotalPages'),
  btnNextPage: $('btnNextPage'),

  btnRecToggle: $('btnRecToggle'),
  lblRecAction: $('lblRecAction'),
  btnRecPause: $('btnRecPause'),
  lblRecTimer: $('lblRecTimer'),
  inputAudioImport: $('inputAudioImport'),
  btnStar: $('btnStar'),
  btnMoreMenu: $('btnMoreMenu'),

  btnToolBallpoint: $('btnToolBallpoint'),
  btnToolFountain: $('btnToolFountain'),
  btnToolHighlighter: $('btnToolHighlighter'),
  btnToolEraser: $('btnToolEraser'),
  widthGroup: $('widthGroup'),
  btnWidth0: $('btnWidth0'),
  btnWidth1: $('btnWidth1'),
  btnWidth2: $('btnWidth2'),
  colorGroup: $('colorGroup'),
  btnColor0: $('btnColor0'),
  btnColor1: $('btnColor1'),
  btnColor2: $('btnColor2'),
  inputColorPicker: $('inputColorPicker'),
  btnUndo: $('btnUndo'),
  btnRedo: $('btnRedo'),

  popoverWidth: $('popoverWidth'),
  lblWidthValue: $('lblWidthValue'),
  inputWidthSlider: $('inputWidthSlider'),
  lblWidthMin: $('lblWidthMin'),
  lblWidthMax: $('lblWidthMax'),

  popoverMoreMenu: $('popoverMoreMenu'),
  btnRecordings: $('btnRecordings'),
  lblSegCount: $('lblSegCount'),
  btnResults: $('btnResults'),
  btnListenMode: $('btnListenMode'),
  lblListenState: $('lblListenState'),
  btnZoomOut: $('btnZoomOut'),
  lblZoom: $('lblZoom'),
  btnZoomIn: $('btnZoomIn'),
  selPdfOpenMode: $('selPdfOpenMode'),
  chkMouseDraw: $('chkMouseDraw'),

  badgePdfLib: $('badgePdfLib'),
  badgeFreehandLib: $('badgeFreehandLib'),
  badgeSaveState: $('badgeSaveState'),
  badgeHz: $('badgeHz'),
  badgeLatency: $('badgeLatency'),
  badgeBroken: $('badgeBroken'),
  badgePdfTiming: $('badgePdfTiming'),
  badgeAudioStore: $('badgeAudioStore'),
  badgeWakeLock: $('badgeWakeLock'),
  badgeGap: $('badgeGap'),

  viewport: $('viewport'),
  pagesContainer: $('pagesContainer'),

  audioBar: $('audioBar'),
  audioBarTitle: $('audioBarTitle'),
  audioBarMeta: $('audioBarMeta'),
  btnAudioBack: $('btnAudioBack'),
  audioPlayer: $('audioPlayer'),
  btnAudioFwd: $('btnAudioFwd'),
  btnAudioClose: $('btnAudioClose'),

  toast: $('toast'),

  drawerRecordings: $('drawerRecordings'),
  audioReminderBar: $('audioReminderBar'),
  audioImportBox: $('audioImportBox'),
  audioImportFileName: $('audioImportFileName'),
  audioImportDuration: $('audioImportDuration'),
  audioImportLongWarn: $('audioImportLongWarn'),
  audioImportEstStart: $('audioImportEstStart'),
  inputAudioStartTime: $('inputAudioStartTime'),
  audioImportPreview: $('audioImportPreview'),
  btnAudioImportCut: $('btnAudioImportCut'),
  btnAudioImportCancel: $('btnAudioImportCancel'),
  selSegmentSec: $('selSegmentSec'),
  btnExportStars: $('btnExportStars'),
  btnClearPageStrokes: $('btnClearPageStrokes'),
  exportStatus: $('exportStatus'),
  exportFallbackLinks: $('exportFallbackLinks'),
  lblStarsCount: $('lblStarsCount'),
  starsList: $('starsList'),
  lblDrawerSegCount: $('lblDrawerSegCount'),
  segmentsList: $('segmentsList'),

  modalResults: $('modalResults'),
  btnResetD1Metrics: $('btnResetD1Metrics'),
  btnCopyResults: $('btnCopyResults'),
  btnExportResults: $('btnExportResults'),
  resultsBody: $('resultsBody'),
};

const widthButtons = [dom.btnWidth0, dom.btnWidth1, dom.btnWidth2];
const colorButtons = [dom.btnColor0, dom.btnColor1, dom.btnColor2];
const toolButtons = [
  dom.btnToolBallpoint,
  dom.btnToolFountain,
  dom.btnToolHighlighter,
  dom.btnToolEraser,
];

// --- Araç Tercihleri (localStorage) ---
const DEFAULT_TOOL_PREFS = {
  activeTool: 'ballpoint',
  ballpoint: {
    widths: [0.3, 0.5, 0.7],
    widthIdx: 1,
    colors: ['#111827', '#1d4ed8', '#dc2626'],
    colorIdx: 0,
  },
  fountain: {
    widths: [0.3, 0.5, 0.7],
    widthIdx: 1,
    colors: ['#111827', '#1d4ed8', '#dc2626'],
    colorIdx: 0,
  },
  highlighter: {
    widths: [3, 5, 8],
    widthIdx: 1,
    colors: ['#fde047', '#86efac', '#f9a8d4'],
    colorIdx: 0,
  },
};

function getToolWidthRange(tool) {
  if (tool === 'highlighter') {
    return { min: 1.0, max: 15.0, step: 0.5 };
  }
  return { min: 0.1, max: 2.0, step: 0.1 };
}

function formatMm(val) {
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function loadToolPrefs() {
  const base = JSON.parse(JSON.stringify(DEFAULT_TOOL_PREFS));
  try {
    const raw = localStorage.getItem(TOOL_PREFS_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      ['ballpoint', 'fountain', 'highlighter', 'eraser'].includes(parsed.activeTool)
    ) {
      base.activeTool = parsed.activeTool;
    }
    for (const key of ['ballpoint', 'fountain', 'highlighter']) {
      const src = parsed && parsed[key];
      if (!src) continue;
      const range = getToolWidthRange(key);
      if (Array.isArray(src.widths) && src.widths.length === 3) {
        base[key].widths = src.widths.map((v, i) => {
          const n = Number(v);
          return Number.isFinite(n)
            ? Math.min(range.max, Math.max(range.min, Math.round(n * 10) / 10))
            : base[key].widths[i];
        });
      }
      if (typeof src.widthIdx === 'number' && src.widthIdx >= 0 && src.widthIdx <= 2) {
        base[key].widthIdx = src.widthIdx;
      }
      if (Array.isArray(src.colors) && src.colors.length === 3) {
        base[key].colors = src.colors.map((c, i) =>
          typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : base[key].colors[i]
        );
      }
      if (typeof src.colorIdx === 'number' && src.colorIdx >= 0 && src.colorIdx <= 2) {
        base[key].colorIdx = src.colorIdx;
      }
    }
  } catch (_) {}
  return base;
}

function saveToolPrefs() {
  try {
    localStorage.setItem(TOOL_PREFS_KEY, JSON.stringify(toolPrefs));
  } catch (_) {}
}

let toolPrefs = loadToolPrefs();

// --- Yardımcılar ---
let toastTimer = null;
function showToast(msg, durationMs = 2600) {
  dom.toast.textContent = msg;
  dom.toast.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    dom.toast.classList.add('hidden');
    toastTimer = null;
  }, durationMs);
}

function setPill(el, text, kind = '') {
  el.textContent = text;
  el.classList.remove('pill-ok', 'pill-warn', 'pill-err');
  if (kind) el.classList.add(kind);
}

function formatTimer(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimeTR(epochMs) {
  try {
    return new Date(epochMs).toLocaleTimeString('tr-TR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch (_) {
    return String(epochMs);
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showRedAlert(reason) {
  dom.redAlertReason.textContent = reason;
  dom.redAlertTime.textContent = `Zaman: ${new Date().toLocaleString('tr-TR')}`;
  dom.redAlertBanner.classList.remove('hidden');
}

function openModal(el) {
  closeAllPopovers();
  el.classList.remove('hidden');
  el.setAttribute('aria-hidden', 'false');
}

function closeModal(el) {
  el.classList.add('hidden');
  el.setAttribute('aria-hidden', 'true');
}

function closeAllPopovers() {
  dom.popoverWidth.classList.add('hidden');
  dom.popoverMoreMenu.classList.add('hidden');
  dom.btnMoreMenu.setAttribute('aria-expanded', 'false');
}

// --- Uygulama Durumu ---
const metrics = new MetricsTracker();
let stars = [];
let fallbackObjectUrls = [];

function clearFallbackUrls() {
  for (const url of fallbackObjectUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  }
  fallbackObjectUrls = [];
}

// --- Durum Rozeti Güncelleyiciler ---
function updateD1Badges() {
  if (metrics.refreshRate && metrics.refreshRate.estimatedHz) {
    setPill(dom.badgeHz, `Hz: ${metrics.refreshRate.estimatedHz}`);
  }
  const s = metrics.getD1Summary();
  if (s.sampleCount > 0) {
    const framesText = s.p95Frames != null ? ` (~${s.p95Frames}k)` : '';
    setPill(dom.badgeLatency, `Gecikme: ${s.p50Ms}/${s.p95Ms} ms${framesText}`);
  } else {
    setPill(dom.badgeLatency, 'Gecikme: —');
  }
  const brokenKind = s.moveWithoutDown > 0 || s.pointerCancelCount > 0 ? 'pill-warn' : '';
  setPill(dom.badgeBroken, `Kopan: ${s.moveWithoutDown}/${s.pointerCancelCount}`, brokenKind);
}

// --- Modül Örnekleri ---
const recorder = new AudioRecorderManager({
  metrics,
  audioEl: dom.audioPlayer,
  onStateChange(state) {
    dom.btnRecToggle.classList.remove('recording', 'paused');
    dom.lblRecTimer.classList.remove('active');
    if (state === 'starting') {
      dom.btnRecToggle.disabled = true;
      dom.lblRecAction.textContent = 'Başlıyor...';
      dom.btnRecPause.disabled = true;
      dom.btnRecPause.classList.add('hidden');
    } else if (state === 'recording') {
      dom.btnRecToggle.disabled = false;
      dom.lblRecAction.textContent = 'Durdur';
      dom.btnRecToggle.classList.add('recording');
      dom.lblRecTimer.classList.add('active');
      dom.btnRecPause.disabled = false;
      dom.btnRecPause.classList.remove('hidden');
      dom.btnRecPause.title = 'Kaydı duraklat';
      dom.btnRecPause.setAttribute('aria-label', 'Duraklat');
      dom.btnRecPause.innerHTML =
        '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>';
    } else if (state === 'paused') {
      dom.btnRecToggle.disabled = false;
      dom.lblRecAction.textContent = 'Durdur';
      dom.btnRecToggle.classList.add('paused');
      dom.btnRecPause.disabled = false;
      dom.btnRecPause.classList.remove('hidden');
      dom.btnRecPause.title = 'Kayda devam et';
      dom.btnRecPause.setAttribute('aria-label', 'Devam et');
      dom.btnRecPause.innerHTML =
        '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
    } else {
      dom.btnRecToggle.disabled = false;
      dom.lblRecAction.textContent = 'Kayıt';
      dom.btnRecPause.disabled = true;
      dom.btnRecPause.classList.add('hidden');
    }
  },
  onTimerTick(elapsedMs) {
    dom.lblRecTimer.textContent = formatTimer(elapsedMs);
  },
  onSegmentsChange(segments) {
    dom.lblSegCount.textContent = String(segments.length);
    dom.lblDrawerSegCount.textContent = String(segments.length);
    renderSegmentsList(segments);
    updateUnlinkedStarsReminder();
  },
  onWakeLockChange(state) {
    const kind =
      state === 'aktif' ? 'pill-ok' : state === 'hata' || state === 'yok' ? 'pill-warn' : '';
    setPill(dom.badgeWakeLock, `WakeLock: ${state}`, kind);
  },
  onGapMeasured(gapMs) {
    const rounded = Math.round(gapMs);
    setPill(dom.badgeGap, `Geçiş: ${rounded} ms`, rounded > 1500 ? 'pill-warn' : 'pill-ok');
  },
  onRedAlert(reason) {
    showRedAlert(reason);
  },
  onPlaybackChange(seg, offsetSec) {
    dom.audioBar.classList.remove('hidden');
    dom.audioBarTitle.textContent = seg.dosya;
    const durSec = Math.max(0, Math.round((seg.bitisEpochMs - seg.baslangicEpochMs) / 1000));
    dom.audioBarMeta.textContent = `${formatTimeTR(seg.baslangicEpochMs)} • ${durSec} sn • konum ${Math.round(offsetSec)} sn`;
  },
  onToast(msg) {
    showToast(msg);
  },
});

const viewer = new DocumentViewer({
  viewportEl: dom.viewport,
  pagesContainerEl: dom.pagesContainer,
  metrics,
  onSaveState(text, isErr = false) {
    const kind = isErr ? 'pill-err' : text.includes('Kaydediliyor') ? 'pill-warn' : 'pill-ok';
    setPill(dom.badgeSaveState, text, kind);
    // Rozet kapalı menüde kalıyor; hata görünür olmalı.
    if (isErr) this.onToast(`${text} Not kaydedilemedi, uygulamayı kapatma.`);
  },
  onDocChange(title) {
    dom.docTabTitle.textContent = title || 'Boş Not';
    dom.docTabTitle.parentElement.title = title || 'Boş Not';
  },
  onPageChange(cur, total) {
    dom.inputJumpPage.value = String(cur);
    dom.inputJumpPage.max = String(total);
    dom.lblTotalPages.textContent = `/ ${total}`;
    if (libraryUI) libraryUI.scheduleSaveActiveDocPage(cur);
  },
  onBlankPageCountChange(docId, newPages) {
    if (libraryUI) libraryUI.onBlankPageCountChange(docId, newPages);
  },
  async onRequestBlankMode() {
    if (libraryUI) await libraryUI.handleCreateNewBlankDoc();
  },
  onZoomChange(zoom) {
    dom.lblZoom.textContent = `${Math.round(zoom * 100)}%`;
  },
  onHistoryChange({ canUndo, canRedo }) {
    dom.btnUndo.disabled = !canUndo;
    dom.btnRedo.disabled = !canRedo;
  },
  onLatencyUpdate() {
    updateD1Badges();
  },
  onPdfTiming(text) {
    setPill(dom.badgePdfTiming, `PDF: ${text}`);
  },
  onStrokeAudioSeek(epochMs, pageNum) {
    showToast(`Sayfa ${pageNum} çizgisi (${formatTimeTR(epochMs)}) aranıyor...`, 1800);
    recorder.seekToEpochMs(epochMs);
  },
  onStarClick(star) {
    showToast(`⭐ Sayfa ${star.page} (${formatTimeTR(star.epochMs)})`, 1800);
    recorder.seekToEpochMs(star.epochMs, star.id);
  },
  onToast(msg) {
    showToast(msg);
  },
});

const libraryUI = createLibraryUI({
  viewer,
  recorder,
  metrics,
  showToast,
  setPill,
  closeAllPopovers,
  getPdfOpenMode: () => dom.selPdfOpenMode.value || 'objecturl-range',
  getStars: () => stars,
  reloadStars: async () => {
    stars = await getAllStars().catch(() => []);
    viewer.setStarsList(stars);
    renderStarsList();
  },
  setDocTabTitle: (title) => {
    dom.docTabTitle.textContent = title || 'Boş Not';
    dom.docTabTitle.parentElement.title = title || 'Boş Not';
  },
});

// --- Araç Çubuğu Senkronizasyonu ---
function applyToolPrefsToUIAndViewer() {
  const activeTool = toolPrefs.activeTool;
  viewer.tool = activeTool;

  for (const btn of toolButtons) {
    const isAct = btn.dataset.tool === activeTool;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-pressed', isAct ? 'true' : 'false');
  }

  const isEraser = activeTool === 'eraser';
  dom.widthGroup.classList.toggle('disabled-group', isEraser);
  dom.colorGroup.classList.toggle('disabled-group', isEraser);

  if (isEraser) {
    dom.popoverWidth.classList.add('hidden');
    return;
  }

  const cfg = toolPrefs[activeTool] || toolPrefs.ballpoint;
  const range = getToolWidthRange(activeTool);

  const activeColor = cfg.colors[cfg.colorIdx] || '#111827';

  // Kalınlık düğmeleri: nokta boyutu log ölçekli (0.3/0.5/0.7 gözle ayırt edilsin), rengi aktif renk
  widthButtons.forEach((btn, idx) => {
    const val = cfg.widths[idx];
    const isAct = idx === cfg.widthIdx;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-label', `Kalınlık ${formatMm(val)} mm`);
    const label = btn.querySelector('.width-label');
    const dot = btn.querySelector('.width-dot');
    if (label) label.textContent = formatMm(val);
    if (dot) {
      const ratio = Math.log(val / range.min) / Math.log(range.max / range.min);
      const px = Math.round(4 + Math.min(1, Math.max(0, ratio)) * 14);
      dot.style.width = `${px}px`;
      dot.style.height = `${px}px`;
      dot.style.background = activeColor;
    }
  });

  // Renk düğmeleri
  colorButtons.forEach((btn, idx) => {
    const col = cfg.colors[idx];
    const isAct = idx === cfg.colorIdx;
    btn.classList.toggle('active', isAct);
    const swatch = btn.querySelector('.color-swatch');
    if (swatch) swatch.style.background = col;
  });

  const activeWidth = cfg.widths[cfg.widthIdx] || 0.5;
  dom.inputColorPicker.value = activeColor;

  viewer.penColor = activeColor;
  viewer.penWidthMm = activeWidth;
}

function openWidthPopover(anchorBtn) {
  const activeTool = toolPrefs.activeTool;
  if (activeTool === 'eraser') return;
  const cfg = toolPrefs[activeTool];
  const range = getToolWidthRange(activeTool);
  const val = cfg.widths[cfg.widthIdx];

  dom.inputWidthSlider.min = String(range.min);
  dom.inputWidthSlider.max = String(range.max);
  dom.inputWidthSlider.step = String(range.step);
  dom.inputWidthSlider.value = String(val);
  dom.lblWidthValue.textContent = `${formatMm(val)} mm`;
  dom.lblWidthMin.textContent = `${formatMm(range.min)} mm`;
  dom.lblWidthMax.textContent = `${formatMm(range.max)} mm`;

  dom.popoverMoreMenu.classList.add('hidden');
  dom.btnMoreMenu.setAttribute('aria-expanded', 'false');
  dom.popoverWidth.classList.remove('hidden');

  const rect = anchorBtn.getBoundingClientRect();
  const popW = 230;
  const left = Math.max(10, Math.min(window.innerWidth - popW - 10, rect.left + rect.width / 2 - popW / 2));
  dom.popoverWidth.style.left = `${Math.round(left)}px`;
  dom.popoverWidth.style.top = `${Math.round(rect.bottom + 8)}px`;
}

// --- ⭐ ve Parça Listelerini Çizme ---
let pendingAudioImport = null;

let reminderSeq = 0;
async function updateUnlinkedStarsReminder() {
  if (!dom.audioReminderBar) return;
  const info = countUnlinkedStarDocs(stars, recorder.segments);
  if (info.count > 0) {
    const seq = ++reminderSeq;
    const docs = await getAllDocs().catch(() => []);
    if (seq !== reminderSeq) return;
    const names = new Map(docs.map((d) => [d.id, d.name]));
    const list = info.docIds.map((id) => (id === 'blank' ? 'Boş sayfa' : names.get(id) || 'Adsız sunum'));
    const shown = list.slice(0, 3).join(', ') + (list.length > 3 ? ` +${list.length - 3}` : '');
    dom.audioReminderBar.textContent = `Sesi eklenmemiş ⭐'lı sunum: ${shown}`;
    dom.audioReminderBar.classList.remove('hidden');
  } else {
    reminderSeq++;
    dom.audioReminderBar.textContent = '';
    dom.audioReminderBar.classList.add('hidden');
  }
}

function clearPendingAudioImport() {
  if (pendingAudioImport) {
    pendingAudioImport.audioBuffer = null;
    pendingAudioImport.m4a = null;
    pendingAudioImport = null;
  }
  dom.audioImportBox.classList.add('hidden');
  dom.audioImportLongWarn.classList.add('hidden');
  dom.audioImportLongWarn.textContent = '';
  dom.audioImportPreview.textContent = '';
  dom.btnAudioImportCut.disabled = false;
}

function refreshAudioImportPreview() {
  if (!pendingAudioImport) return;
  const { startEpochMs, durationSec } = pendingAudioImport;
  const plan = buildStarCutPlan(stars, startEpochMs, durationSec);
  const endEpochMs = startEpochMs + Math.round(durationSec * 1000);
  if (plan.groups.length === 0) {
    dom.audioImportPreview.textContent = `Aralık (${formatTimeTR(startEpochMs)}–${formatTimeTR(endEpochMs)}) içinde ⭐ bulunamadı. Başlangıç saatini düzeltmeyi deneyin.`;
    dom.btnAudioImportCut.disabled = true;
    return;
  }
  const totalBytes = plan.groups.reduce(
    (acc, g) => acc + Math.round((g.endSec - g.startSec) * TARGET_SAMPLE_RATE * 2) + 44,
    0
  );
  dom.audioImportPreview.textContent = `${plan.matchedStars.length} ⭐ eşleşti → ${plan.groups.length} WAV parça kesilecek (~${formatBytes(totalBytes)}).`;
  dom.btnAudioImportCut.disabled = Boolean(pendingAudioImport.busy);
}

async function handleAudioImportFile(file) {
  clearPendingAudioImport();
  showToast('Ses dosyası okunuyor...', 12000);
  // 1) m4a (Ses Notları): yalnız başlık okunur, ses ⭐ penceresi başına çözülür
  let m4a = null;
  try {
    m4a = await parseM4aFile(file);
    if (m4a && !m4a.isAac) m4a = null; // ALAC (kayıpsız) vb.: eski yol
  } catch (err) {
    console.warn('m4a okunamadı, tam çözmeye geçiliyor', err);
    m4a = null;
  }
  let audioBuffer = null;
  if (!m4a) {
    try {
      audioBuffer = await decodeAudioFile(file);
    } catch (err) {
      showToast('Ses dosyası çözülemedi: ' + (err && err.message ? err.message : err), 4500);
      return;
    }
  }

  const durationSec = m4a ? m4a.durationSec : audioBuffer && audioBuffer.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    showToast('Ses dosyası süresi geçersiz veya boş', 4000);
    return;
  }

  const lastMod =
    Number.isFinite(file.lastModified) && file.lastModified > 0 ? file.lastModified : Date.now();
  let baseStartEpochMs;
  let startSource = 'dosya saati';
  try {
    if (m4a && Number.isFinite(m4a.creationEpochMs)) {
      baseStartEpochMs = Math.round(m4a.creationEpochMs);
      startSource = 'kaydın kendi saati';
    } else {
      baseStartEpochMs = computeEstimatedStartMs(lastMod, durationSec);
    }
  } catch (err) {
    showToast('Başlangıç saati hesaplanamadı: ' + (err && err.message ? err.message : err), 4500);
    return;
  }

  pendingAudioImport = {
    file,
    audioBuffer,
    m4a,
    durationSec,
    baseStartEpochMs,
    startEpochMs: baseStartEpochMs,
    busy: false,
  };

  dom.audioImportFileName.textContent = file.name || 'Ses dosyası';
  dom.audioImportDuration.textContent = `Süre: ${formatTimer(durationSec * 1000)} (${Math.round(durationSec / 60)} dk)`;
  dom.audioImportEstStart.textContent = `Başlangıç (${startSource}): ${formatTimeHHMMSS(baseStartEpochMs)} (${new Date(baseStartEpochMs).toLocaleDateString('tr-TR')})`;
  dom.inputAudioStartTime.value = formatTimeHHMMSS(baseStartEpochMs);

  if (!m4a && durationSec > LONG_AUDIO_WARN_SEC) {
    const mins = Math.round(durationSec / 60);
    const warnMsg = `Uyarı: ${mins} dk (>60 dk) uzun ses dosyası — iPad belleği yoğun kullanılabilir, kesim sırasında uygulamayı kapatmayın.`;
    dom.audioImportLongWarn.textContent = warnMsg;
    dom.audioImportLongWarn.classList.remove('hidden');
    showToast(warnMsg, 5000);
  } else {
    dom.audioImportLongWarn.classList.add('hidden');
    showToast('Ses çözüldü — başlangıç saatini kontrol edip kesebilirsiniz.', 2800);
  }

  dom.audioImportBox.classList.remove('hidden');
  refreshAudioImportPreview();
  renderStarsList();
  renderSegmentsList(recorder.segments);
  updateUnlinkedStarsReminder();
  openModal(dom.drawerRecordings);
}

async function runAudioImportCut() {
  if (!pendingAudioImport || pendingAudioImport.busy) return;
  const parsed = parseTimeOverrideMs(
    pendingAudioImport.baseStartEpochMs,
    dom.inputAudioStartTime.value
  );
  if (parsed == null) {
    showToast('Saat biçimi HH:MM:SS olmalı (ör. 14:05:00)', 3500);
    return;
  }
  pendingAudioImport.startEpochMs = parsed;

  const plan = buildStarCutPlan(stars, pendingAudioImport.startEpochMs, pendingAudioImport.durationSec);
  if (plan.groups.length === 0) {
    showToast('Seçilen aralıkta eşleşen ⭐ işareti yok', 3200);
    return;
  }

  pendingAudioImport.busy = true;
  dom.btnAudioImportCut.disabled = true;

  try {
    const docs = await getAllDocs().catch(() => []);
    const docNameMap = new Map(docs.map((d) => [d.id, d.name]));
    const starOrdinalMap = computeDocStarOrdinals(stars);
    const kayitId = `import-${Date.now()}`;
    let savedCount = 0;
    let linkedStarCount = 0;

    for (let i = 0; i < plan.groups.length; i++) {
      const group = plan.groups[i];
      showToast(`Parça kesiliyor ve kaydediliyor: ${i + 1}/${plan.groups.length}...`, 12000);
      await new Promise((r) => setTimeout(r, 0));

      const wavBlob = pendingAudioImport.m4a
        ? (await cutM4aWindowToWavBlob(
            pendingAudioImport.file,
            pendingAudioImport.m4a,
            group.startSec,
            group.endSec,
            TARGET_SAMPLE_RATE
          )).blob
        : sliceAudioBufferToWavBlob(
            pendingAudioImport.audioBuffer,
            group.startSec,
            group.endSec,
            TARGET_SAMPLE_RATE
          );
      const dosya = buildSegmentFilename(group.stars[0], docNameMap, starOrdinalMap);
      const writeRes = await writeAudioSegment(dosya, wavBlob);
      const record = {
        kayitId,
        sira: i + 1,
        baslangicEpochMs: group.baslangicEpochMs,
        bitisEpochMs: group.bitisEpochMs,
        dosya,
        mimeType: 'audio/wav',
        bytes: writeRes.bytes || wavBlob.size,
        storageBackend: writeRes.backend,
        source: 'import',
        starIds: group.stars.map((s) => s.id),
      };
      await saveSegmentMeta(record);
      savedCount += 1;
      linkedStarCount += group.stars.length;
    }

    await recorder.reloadSegments();
    renderStarsList();
    updateUnlinkedStarsReminder();
    clearPendingAudioImport();
    showToast(`${savedCount} ses parçası kaydedildi (${linkedStarCount} ⭐ bağlandı)`, 3500);
  } catch (err) {
    const msg = 'Ses kesme/kaydetme hatası: ' + (err && err.message ? err.message : err);
    showToast(msg, 4500);
    dom.audioImportPreview.textContent = msg;
    if (pendingAudioImport) {
      pendingAudioImport.busy = false;
      dom.btnAudioImportCut.disabled = false;
    }
  }
}

function renderStarsList() {
  dom.lblStarsCount.textContent = String(stars.length);
  dom.starsList.innerHTML = '';
  updateUnlinkedStarsReminder();

  if (stars.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'hint-text';
    empty.textContent = 'Henüz ⭐ işareti yok. Kayıt sırasında "⭐ Soru gelir" düğmesine basın.';
    dom.starsList.appendChild(empty);
    return;
  }

  for (const st of [...stars].reverse()) {
    const item = document.createElement('div');
    item.className = 'list-item';

    const main = document.createElement('div');
    main.className = 'list-item-main';
    const title = document.createElement('div');
    title.className = 'list-item-title';
    title.textContent = `⭐ Sayfa ${st.page} — ${formatTimeTR(st.epochMs)}`;
    const sub = document.createElement('div');
    sub.className = 'list-item-sub';
    sub.textContent = `${st.docId} • ${new Date(st.epochMs).toLocaleDateString('tr-TR')}`;
    main.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'list-item-actions';

    const btnPlay = document.createElement('button');
    btnPlay.type = 'button';
    btnPlay.className = 'btn';
    btnPlay.textContent = 'Dinle';
    btnPlay.addEventListener('click', async () => {
      if (st.docId === viewer.docId) {
        viewer.jumpToPage(st.page);
      } else if (st.docId) {
        await libraryUI.openDocById(st.docId, st.page);
      }
      await recorder.seekToEpochMs(st.epochMs, st.id);
      closeModal(dom.drawerRecordings);
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-danger-outline';
    btnDel.textContent = 'Sil';
    btnDel.addEventListener('click', async () => {
      await deleteStar(st.id).catch(() => {});
      stars = await getAllStars().catch(() => []);
      viewer.setStarsList(stars);
      renderStarsList();
    });

    actions.append(btnPlay, btnDel);
    item.append(main, actions);
    dom.starsList.appendChild(item);
  }
}

function renderSegmentsList(segments) {
  dom.segmentsList.innerHTML = '';

  if (!segments || segments.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'hint-text';
    empty.textContent = 'Diskte kayıtlı ses parçası yok.';
    dom.segmentsList.appendChild(empty);
    return;
  }

  for (const seg of [...segments].reverse()) {
    const item = document.createElement('div');
    item.className = 'list-item';

    const main = document.createElement('div');
    main.className = 'list-item-main';
    const title = document.createElement('div');
    title.className = 'list-item-title';
    title.textContent = seg.dosya;
    const durSec = Math.max(0, Math.round((seg.bitisEpochMs - seg.baslangicEpochMs) / 1000));
    const sub = document.createElement('div');
    sub.className = 'list-item-sub';
    sub.textContent = `${formatTimeTR(seg.baslangicEpochMs)}–${formatTimeTR(seg.bitisEpochMs)} • ${durSec} sn • ${formatBytes(seg.bytes)} • ${seg.storageBackend || '?'}`;
    main.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'list-item-actions';

    const btnPlay = document.createElement('button');
    btnPlay.type = 'button';
    btnPlay.className = 'btn';
    btnPlay.textContent = 'Çal';
    btnPlay.addEventListener('click', async () => {
      await recorder.playSegment(seg, 0);
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-danger-outline';
    btnDel.textContent = 'Sil';
    btnDel.addEventListener('click', async () => {
      if (!confirm(`"${seg.dosya}" silinsin mi?`)) return;
      await recorder.removeSegment(seg.dosya);
    });

    actions.append(btnPlay, btnDel);
    item.append(main, actions);
    dom.segmentsList.appendChild(item);
  }
}

// --- Sonuç Paneli ---
async function buildCurrentReport() {
  const strokeCount = await countAllStrokes().catch(() => null);
  const totalBytes = recorder.segments.reduce((acc, s) => acc + (s.bytes || 0), 0);
  return metrics.buildReport({
    audio: {
      savedSegmentCount: recorder.segments.length,
      savedAudioTotalMB: Math.round((totalBytes / (1024 * 1024)) * 100) / 100,
      segmentDurationSec: recorder.segmentDurationSec,
    },
    totals: {
      starsCount: stars.length,
      storedStrokesCount: strokeCount,
      activeDocId: viewer.docId,
      activeDocPages: viewer.numPages,
    },
  });
}

function yesNoTag(val) {
  return val ? '<span class="tag-yes">VAR</span>' : '<span class="tag-no">YOK</span>';
}

function kvRows(pairs) {
  return `<table class="kv-table">${pairs
    .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${v}</td></tr>`)
    .join('')}</table>`;
}

async function renderResultsPanel() {
  const r = await buildCurrentReport();
  const f = r.features;
  const d = r.device;
  const d1 = r.d1_pen;
  const d2 = r.d2_pdf;
  const d3 = r.d3_audio;

  const html = [
    '<h3>Cihaz ve Ortam</h3>',
    kvRows([
      ['User-Agent', escapeHtml(d.userAgent)],
      ['Ekran / Görünüm / DPR', escapeHtml(`${d.screen} / ${d.viewport} / ${d.devicePixelRatio}x`)],
      ['Standalone (PWA)', yesNoTag(d.standalone)],
      ['Tahmini Yenileme Hızı', escapeHtml(`${r.refreshRate.estimatedHz} Hz (ham: ${r.refreshRate.rawHz ?? '—'} Hz, medyan: ${r.refreshRate.medianDeltaMs ?? '—'} ms)`)],
      ['Çevrimiçi / Dokunma', escapeHtml(`${d.online ? 'Çevrimiçi' : 'Çevrimdışı'} / maxTouchPoints: ${d.maxTouchPoints ?? '—'}`)],
      ['Service Worker', escapeHtml(f.serviceWorkerState)],
    ]),

    '<h3>Tarayıcı Özellikleri ve Kütüphaneler</h3>',
    kvRows([
      ['PointerEvent / getCoalescedEvents', `${yesNoTag(f.pointerEvent)} / ${yesNoTag(f.getCoalescedEvents)}`],
      ['OPFS getDirectory', yesNoTag(f.opfsGetDirectory)],
      ['Aktif Ses Deposu', escapeHtml(f.audioStore ? f.audioStore.activeBackend : '—')],
      ['IndexedDB', yesNoTag(f.indexedDB)],
      ['Wake Lock API', yesNoTag(f.wakeLock)],
      ['storage.persist()', f.storagePersist.supported
        ? `${yesNoTag(f.storagePersist.persisted)} (kullanım: ${f.storagePersist.usageMB ?? '—'} MB / kota: ${f.storagePersist.quotaMB ?? '—'} MB${f.storagePersist.error ? ', hata: ' + escapeHtml(f.storagePersist.error) : ''})`
        : '<span class="tag-no">YOK</span>'],
      ['MediaRecorder / Desteklenen MIME', `${yesNoTag(f.mediaRecorder)} (${escapeHtml((f.supportedAudioMimes || []).join(', ') || 'yok')})`],
      ['Web Share / Dosya Paylaşımı', `${yesNoTag(f.webShare)} / ${yesNoTag(f.webShareFiles)}`],
      ['pdf.js', `${yesNoTag(f.libraries.pdfjs.loaded)} (${escapeHtml(f.libraries.pdfjs.status)})`],
      ['perfect-freehand', `${yesNoTag(f.libraries.perfectFreehand.loaded)} (${escapeHtml(f.libraries.perfectFreehand.status)})`],
    ]),

    '<h3>D1 — Kalem Ölçümleri</h3>',
    kvRows([
      ['Örnek Sayısı / p50 / p95 / max', escapeHtml(`${d1.sampleCount} örnek | p50: ${d1.p50Ms ?? '—'} ms | p95: ${d1.p95Ms ?? '—'} ms (${d1.p95Frames ?? '—'} kare) | max: ${d1.maxMs ?? '—'} ms`)],
      ['Kopan Çizgi (down’sız move / cancel)', escapeHtml(`${d1.moveWithoutDown} / ${d1.pointerCancelCount}`)],
      ['Tamamlanan Çizgi / Nokta / Toplam IDB', escapeHtml(`${d1.strokesCompleted} / ${d1.pointsRecorded} / ${r.totals.storedStrokesCount ?? '—'}`)],
      ['Coalesced Çoklu Olay / Modlar', escapeHtml(`${d1.coalescedMultiCount} / ${(d1.modesUsed || []).join(', ') || '—'}`)],
      ['Fare Yedeği Kullanıldı mı?', escapeHtml(d1.mouseFallbackUsed ? 'Evet (masaüstü testi)' : 'Hayır')],
    ]),

    '<h3>D2 — PDF Ölçümleri</h3>',
    kvRows([
      ['Aktif Belge / Sayfa', escapeHtml(`${r.totals.activeDocId} (${r.totals.activeDocPages} sayfa)`)],
      ['Tuval Sınırı', escapeHtml(`maxDpr=${d2.canvasConfig.maxDpr}, maxPiksel=${d2.canvasConfig.maxPixelsPerCanvas}`)],
      ['Atlama (adet / p50 / son / max)', escapeHtml(`${d2.jumpCount} | p50: ${d2.p50JumpMs ?? '—'} ms | son: ${d2.lastJumpMs ?? '—'} ms | max: ${d2.maxJumpMs ?? '—'} ms`)],
      ['Açma Denemeleri', d2.openAttempts.length
        ? escapeHtml(d2.openAttempts.map((a) => `${a.mode}: ${a.ok ? 'OK' : 'HATA'} (${a.filename}, ${a.sizeMB}MB, açılış ${a.openMs}ms, ilk sayfa ${a.firstPageMs ?? '—'}ms${a.error ? ', ' + a.error : ''})`).join(' | '))
        : 'Henüz PDF açılmadı'],
    ]),

    '<h3>D3 — Ses Kaydı Ölçümleri</h3>',
    kvRows([
      ['Seçilen MIME / Parça Süresi', escapeHtml(`${d3.selectedMime || '—'} / ${d3.segmentDurationSec} sn`)],
      ['Diskteki Parçalar / Toplam Boyut', escapeHtml(`${d3.savedSegmentCount} parça (${d3.savedAudioTotalMB} MB)`)],
      ['Geçiş Boşluğu (adet / p50 / son / max)', escapeHtml(`${d3.segmentGapCount} | p50: ${d3.p50GapMs ?? '—'} ms | son: ${d3.lastGapMs ?? '—'} ms | max: ${d3.maxGapMs ?? '—'} ms`)],
      ['Wake Lock (durum / alım / son hata)', escapeHtml(`${d3.wakeLockState} / ${d3.wakeLockAcquireCount} kez${d3.wakeLockLastError ? ' / ' + d3.wakeLockLastError : ''}`)],
      ['Arka Plan / Kilit Olayları', escapeHtml(`${d3.visibilityEvents.length} olay`)],
      ['Kırmızı Uyarılar', escapeHtml(`${d3.redAlerts.length} uyarı`)],
      ['⭐ İşaretleri', escapeHtml(String(r.totals.starsCount))],
    ]),

    '<h3>Ham JSON Önizleme</h3>',
    `<pre class="log-pre">${escapeHtml(JSON.stringify(r, null, 2))}</pre>`,
  ].join('');

  dom.resultsBody.innerHTML = html;
}

// --- Olay Bağlantıları ---
function bindUIEvents() {
  // Kırmızı uyarı kapatma
  dom.btnDismissRedAlert.addEventListener('click', () => {
    dom.redAlertBanner.classList.add('hidden');
  });

  // Araç seçimi (tükenmez, dolma, fosforlu, silgi)
  for (const btn of toolButtons) {
    btn.addEventListener('click', () => {
      const nextTool = btn.dataset.tool;
      if (!nextTool) return;
      toolPrefs.activeTool = nextTool;
      saveToolPrefs();
      closeAllPopovers();
      applyToolPrefsToUIAndViewer();
    });
  }

  // Kalınlık seçimi (seçili olana tekrar dokununca kaydırıcı açılır)
  widthButtons.forEach((btn, idx) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const activeTool = toolPrefs.activeTool;
      if (activeTool === 'eraser') return;
      const cfg = toolPrefs[activeTool];
      if (cfg.widthIdx === idx) {
        if (!dom.popoverWidth.classList.contains('hidden')) {
          dom.popoverWidth.classList.add('hidden');
        } else {
          openWidthPopover(btn);
        }
      } else {
        cfg.widthIdx = idx;
        saveToolPrefs();
        dom.popoverWidth.classList.add('hidden');
        applyToolPrefsToUIAndViewer();
      }
    });
  });

  // Kalınlık kaydırıcısı
  dom.inputWidthSlider.addEventListener('input', () => {
    const activeTool = toolPrefs.activeTool;
    if (activeTool === 'eraser') return;
    const cfg = toolPrefs[activeTool];
    const val = Math.round(Number(dom.inputWidthSlider.value) * 10) / 10;
    if (!Number.isFinite(val)) return;
    cfg.widths[cfg.widthIdx] = val;
    dom.lblWidthValue.textContent = `${formatMm(val)} mm`;
    saveToolPrefs();
    applyToolPrefsToUIAndViewer();
  });

  // Renk seçimi
  colorButtons.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      const activeTool = toolPrefs.activeTool;
      if (activeTool === 'eraser') return;
      toolPrefs[activeTool].colorIdx = idx;
      saveToolPrefs();
      dom.popoverWidth.classList.add('hidden');
      applyToolPrefsToUIAndViewer();
    });
  });

  // Özel renk seçici (seçili renk slotunu günceller)
  dom.inputColorPicker.addEventListener('input', () => {
    const activeTool = toolPrefs.activeTool;
    if (activeTool === 'eraser') return;
    const cfg = toolPrefs[activeTool];
    cfg.colors[cfg.colorIdx] = dom.inputColorPicker.value;
    saveToolPrefs();
    applyToolPrefsToUIAndViewer();
  });

  // Geri Al / İleri Al
  dom.btnUndo.addEventListener('click', () => viewer.undo());
  dom.btnRedo.addEventListener('click', () => viewer.redo());

  // "..." Menüsü aç/kapa
  dom.btnMoreMenu.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const isHidden = dom.popoverMoreMenu.classList.contains('hidden');
    closeAllPopovers();
    if (isHidden) {
      dom.popoverMoreMenu.classList.remove('hidden');
      dom.btnMoreMenu.setAttribute('aria-expanded', 'true');
    }
  });

  // Popover dışına tıklayınca kapat
  document.addEventListener('pointerdown', (ev) => {
    const target = ev.target;
    if (
      !dom.popoverWidth.classList.contains('hidden') &&
      !dom.popoverWidth.contains(target) &&
      !dom.widthGroup.contains(target)
    ) {
      dom.popoverWidth.classList.add('hidden');
    }
    if (
      !dom.popoverMoreMenu.classList.contains('hidden') &&
      !dom.popoverMoreMenu.contains(target) &&
      !dom.btnMoreMenu.contains(target)
    ) {
      dom.popoverMoreMenu.classList.add('hidden');
      dom.btnMoreMenu.setAttribute('aria-expanded', 'false');
    }
  });

  // Dinle modu
  dom.btnListenMode.addEventListener('click', () => {
    viewer.listenMode = !viewer.listenMode;
    dom.lblListenState.textContent = viewer.listenMode ? 'Açık' : 'Kapalı';
    dom.lblListenState.classList.toggle('active', viewer.listenMode);
    closeAllPopovers();
    showToast(
      viewer.listenMode
        ? 'Dinle modu açık: çizgiye dokunarak sese gidin'
        : 'Dinle modu kapalı (parmakla uzun basma hâlâ çalışır)'
    );
  });

  // Masaüstü fare çizimi
  dom.chkMouseDraw.addEventListener('change', () => {
    viewer.allowMouseDraw = dom.chkMouseDraw.checked;
  });

  // PDF dosya seçici
  dom.inputPdfFile.addEventListener('change', async () => {
    const file = dom.inputPdfFile.files && dom.inputPdfFile.files[0];
    dom.inputPdfFile.value = '';
    if (!file) return;
    await libraryUI.handlePdfFileSelection(file);
  });

  // Boş sayfa
  dom.btnBlankPage.addEventListener('click', async () => {
    await viewer.addBlankPage();
    viewer.setStarsList(stars);
  });

  // Sayfa gezintisi
  dom.btnPrevPage.addEventListener('click', () => viewer.jumpToPage(viewer.currentPage - 1));
  dom.btnNextPage.addEventListener('click', () => viewer.jumpToPage(viewer.currentPage + 1));
  dom.inputJumpPage.addEventListener('change', () => {
    viewer.jumpToPage(dom.inputJumpPage.value);
  });
  dom.inputJumpPage.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      viewer.jumpToPage(dom.inputJumpPage.value);
      dom.inputJumpPage.blur();
    }
  });

  // Yakınlaştırma
  dom.btnZoomOut.addEventListener('click', () => viewer.setZoom(viewer.zoom - 0.25));
  dom.btnZoomIn.addEventListener('click', () => viewer.setZoom(viewer.zoom + 0.25));

  // Ses kaydı
  dom.btnRecToggle.addEventListener('click', () => {
    if (recorder.state === 'starting') return;
    if (recorder.state === 'idle') {
      recorder.startRecording();
    } else {
      recorder.stopRecording();
    }
  });

  dom.btnRecPause.addEventListener('click', () => {
    if (recorder.state === 'recording') {
      recorder.pauseRecording();
    } else if (recorder.state === 'paused') {
      recorder.resumeRecording();
    }
  });

  // ⭐ Soru gelir
  dom.btnStar.addEventListener('click', async () => {
    const now = Date.now();
    const existingOnPage = stars.filter(
      (s) => s.docId === viewer.docId && s.page === viewer.currentPage
    ).length;
    const star = {
      id: `star-${now}-${Math.random().toString(36).slice(2, 6)}`,
      docId: viewer.docId,
      page: viewer.currentPage,
      epochMs: now,
      yNorm: Math.min(0.88, 0.14 + (existingOnPage % 8) * 0.1),
    };
    try {
      await saveStar(star);
      stars = await getAllStars();
      viewer.setStarsList(stars);
      renderStarsList();
      showToast(`⭐ İşaretlendi: Sayfa ${star.page} (${formatTimeTR(now)})`);
    } catch (err) {
      showToast('⭐ kaydedilemedi: ' + (err.message || err));
    }
  });

  // Alt ses çalar
  dom.btnAudioBack.addEventListener('click', () => {
    dom.audioPlayer.currentTime = Math.max(0, (dom.audioPlayer.currentTime || 0) - 10);
  });
  dom.btnAudioFwd.addEventListener('click', () => {
    const dur = Number.isFinite(dom.audioPlayer.duration) ? dom.audioPlayer.duration : Infinity;
    dom.audioPlayer.currentTime = Math.min(dur, (dom.audioPlayer.currentTime || 0) + 10);
  });
  dom.btnAudioClose.addEventListener('click', () => {
    dom.audioPlayer.pause();
    dom.audioBar.classList.add('hidden');
  });

  // Ses Notları içe aktarma
  dom.inputAudioImport.addEventListener('change', async () => {
    const file = dom.inputAudioImport.files && dom.inputAudioImport.files[0];
    dom.inputAudioImport.value = '';
    if (!file) return;
    await handleAudioImportFile(file);
  });

  dom.inputAudioStartTime.addEventListener('input', () => {
    if (!pendingAudioImport) return;
    const parsed = parseTimeOverrideMs(
      pendingAudioImport.baseStartEpochMs,
      dom.inputAudioStartTime.value
    );
    if (parsed == null) {
      dom.audioImportPreview.textContent = 'Saat biçimi HH:MM:SS olmalı (ör. 14:05:00).';
      dom.btnAudioImportCut.disabled = true;
      return;
    }
    pendingAudioImport.startEpochMs = parsed;
    refreshAudioImportPreview();
  });

  dom.btnAudioImportCut.addEventListener('click', () => {
    runAudioImportCut();
  });

  dom.btnAudioImportCancel.addEventListener('click', () => {
    clearPendingAudioImport();
  });

  // Kayıtlar & ⭐ çekmecesi
  dom.btnRecordings.addEventListener('click', () => {
    renderStarsList();
    renderSegmentsList(recorder.segments);
    updateUnlinkedStarsReminder();
    openModal(dom.drawerRecordings);
  });

  dom.selSegmentSec.addEventListener('change', () => {
    const sec = Number(dom.selSegmentSec.value) || 90;
    recorder.setSegmentDurationSec(sec);
    showToast(`Parça süresi ${sec} sn olarak ayarlandı (sonraki parçadan itibaren)`);
  });

  dom.btnExportStars.addEventListener('click', async () => {
    dom.exportStatus.textContent = 'Hazırlanıyor...';
    clearFallbackUrls();
    dom.exportFallbackLinks.innerHTML = '';
    dom.exportFallbackLinks.classList.add('hidden');

    const res = await recorder.exportStarSegments(stars);
    let statusText = res.message || '';
    if (res.missing && res.missing.length > 0) {
      statusText += ` (Eksik: ${res.missing.join(', ')})`;
    }
    dom.exportStatus.textContent = statusText;

    if (res.files && res.files.length > 0) {
      for (const f of res.files) {
        const url = URL.createObjectURL(f);
        fallbackObjectUrls.push(url);
        const a = document.createElement('a');
        a.href = url;
        a.download = f.name;
        a.textContent = `${f.name} (${formatBytes(f.size)})`;
        dom.exportFallbackLinks.appendChild(a);
      }
      dom.exportFallbackLinks.classList.remove('hidden');
    }
  });

  dom.btnClearPageStrokes.addEventListener('click', async () => {
    if (!confirm(`Sayfa ${viewer.currentPage} üzerindeki tüm çizgiler silinsin mi?`)) return;
    await viewer.clearCurrentPageStrokes();
    showToast(`Sayfa ${viewer.currentPage} çizgileri silindi`);
  });

  // Sonuç paneli
  dom.btnResults.addEventListener('click', async () => {
    openModal(dom.modalResults);
    await renderResultsPanel();
  });

  dom.btnResetD1Metrics.addEventListener('click', async () => {
    metrics.resetD1();
    updateD1Badges();
    await renderResultsPanel();
    showToast('D1 kalem sayaçları sıfırlandı');
  });

  dom.btnCopyResults.addEventListener('click', async () => {
    const report = await buildCurrentReport();
    const json = JSON.stringify(report, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      showToast('Sonuç JSON panoya kopyalandı');
    } catch (_) {
      showToast('Pano izni yok; JSON indir/paylaş kullanın');
    }
  });

  dom.btnExportResults.addEventListener('click', async () => {
    const report = await buildCurrentReport();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `tipnot-asama0-sonuc-${stamp}.json`;
    const file = new File([JSON.stringify(report, null, 2)], filename, {
      type: 'application/json',
    });

    if (
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      try {
        await navigator.share({ title: 'TipNot Aşama 0 Sonuçları', files: [file] });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showToast(`İndirildi: ${filename}`);
  });

  // Modal kapatma düğmeleri ve dış tıklama / Escape
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = $(btn.dataset.closeModal);
      if (target) closeModal(target);
    });
  });

  [dom.drawerRecordings, dom.modalResults].forEach((modal) => {
    modal.addEventListener('click', (ev) => {
      if (ev.target === modal) closeModal(modal);
    });
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      closeAllPopovers();
      closeModal(dom.drawerRecordings);
      closeModal(dom.modalResults);
    }
  });
}

// --- Başlatma ---
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    metrics.swState = 'desteklenmiyor';
    return;
  }
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    metrics.swState = reg.active ? 'aktif' : 'kayıtlı';
  } catch (err) {
    metrics.swState = 'hata: ' + (err && err.message ? err.message : String(err));
  }
}

async function boot() {
  applyToolPrefsToUIAndViewer();
  bindUIEvents();

  // Paralel başlatma: depo, başlangıç persist durumu, kütüphaneler, SW
  const checkInitialPersist = async () => {
    const supported = Boolean(navigator.storage && typeof navigator.storage.persist === 'function');
    if (!supported) {
      return { supported: false, persisted: false, usageMB: null, quotaMB: null, error: null };
    }
    let persisted = null;
    if (typeof navigator.storage.persisted === 'function') {
      try {
        persisted = await navigator.storage.persisted();
      } catch (_) {}
    }
    return { supported, persisted, usageMB: null, quotaMB: null, error: null };
  };

  const [storeInfo, persistInfo, pdfRes, freehandRes] = await Promise.all([
    initAudioStore().catch((err) => ({ activeBackend: 'hata', error: String(err) })),
    checkInitialPersist().catch(() => ({ supported: false, persisted: null })),
    loadPdfJs(),
    loadPerfectFreehand(),
    registerServiceWorker(),
  ]);

  metrics.audioStoreInfo = storeInfo;
  setPill(
    dom.badgeAudioStore,
    `Depo: ${storeInfo.activeBackend || 'yok'}`,
    storeInfo.activeBackend && storeInfo.activeBackend !== 'yok' && storeInfo.activeBackend !== 'hata'
      ? 'pill-ok'
      : 'pill-warn'
  );

  metrics.storagePersist = persistInfo;
  libraryUI.updatePersistBadges(persistInfo);

  metrics.libs.pdfjs = pdfRes;
  setPill(
    dom.badgePdfLib,
    pdfRes.loaded ? `pdf.js ${pdfRes.version || 'yüklü'}` : 'pdf.js yok',
    pdfRes.loaded ? 'pill-ok' : 'pill-warn'
  );

  metrics.libs.perfectFreehand = freehandRes;
  setPill(
    dom.badgeFreehandLib,
    freehandRes.loaded ? 'freehand yüklü' : 'perfect-freehand yok',
    freehandRes.loaded ? 'pill-ok' : 'pill-warn'
  );

  // Kaydedilmiş parçalar, ⭐ işaretleri ve kalıcı kütüphane başlatması
  await recorder.init();
  stars = await getAllStars().catch(() => []);
  renderStarsList();

  await libraryUI.bootInit();

  // Ekran yenileme hızı başlangıç tahmini (aktif çizimde ProMotion hızına göre güncellenir)
  estimateRefreshRate(45).then((hzInfo) => {
    if (metrics.refreshRate.source !== 'active-draw') {
      metrics.refreshRate = { ...hzInfo, source: 'idle' };
      setPill(dom.badgeHz, `Hz: ${hzInfo.estimatedHz}`);
      updateD1Badges();
    }
  });
}

boot();
