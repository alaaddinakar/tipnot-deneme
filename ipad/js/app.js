// TipNot Aşama 0 iPad Deneme Sayfası — Ana uygulama orkestrasyonu (D1 + D2 + D3)

import { saveStar, deleteStar, getAllStars, countAllStrokes } from './db.js';
import { initAudioStore } from './audio-store.js';
import { MetricsTracker, checkStoragePersist, estimateRefreshRate } from './metrics.js';
import { loadPerfectFreehand, isFreehandAvailable } from './ink.js';
import { loadPdfJs, DocumentViewer } from './pdf-viewer.js';
import { AudioRecorderManager } from './recorder.js';

const $ = (id) => document.getElementById(id);

// --- DOM Referansları ---
const dom = {
  redAlertBanner: $('redAlertBanner'),
  redAlertReason: $('redAlertReason'),
  redAlertTime: $('redAlertTime'),
  btnDismissRedAlert: $('btnDismissRedAlert'),

  btnInkMode: $('btnInkMode'),
  btnListenMode: $('btnListenMode'),
  selPenSize: $('selPenSize'),
  btnUndo: $('btnUndo'),
  chkMouseDraw: $('chkMouseDraw'),

  selPdfOpenMode: $('selPdfOpenMode'),
  inputPdfFile: $('inputPdfFile'),
  btnBlankPage: $('btnBlankPage'),
  btnPrevPage: $('btnPrevPage'),
  inputJumpPage: $('inputJumpPage'),
  lblTotalPages: $('lblTotalPages'),
  btnJumpPage: $('btnJumpPage'),
  btnNextPage: $('btnNextPage'),
  btnZoomOut: $('btnZoomOut'),
  lblZoom: $('lblZoom'),
  btnZoomIn: $('btnZoomIn'),

  btnRecToggle: $('btnRecToggle'),
  btnRecPause: $('btnRecPause'),
  lblRecTimer: $('lblRecTimer'),
  btnStar: $('btnStar'),
  btnRecordings: $('btnRecordings'),
  lblSegCount: $('lblSegCount'),
  btnResults: $('btnResults'),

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

// --- Yardımcılar ---
let toastTimer = null;
function showToast(msg, durationMs = 2800) {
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
  el.classList.remove('hidden');
  el.setAttribute('aria-hidden', 'false');
}

function closeModal(el) {
  el.classList.add('hidden');
  el.setAttribute('aria-hidden', 'true');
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
    const framesText = s.p95Frames != null ? ` (~${s.p95Frames} kare)` : '';
    setPill(dom.badgeLatency, `Gecikme p50/p95: ${s.p50Ms}/${s.p95Ms} ms${framesText}`);
  } else {
    setPill(dom.badgeLatency, 'Gecikme p50/p95: —');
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
    if (state === 'starting') {
      dom.btnRecToggle.disabled = true;
      dom.btnRecToggle.textContent = 'Başlatılıyor...';
      dom.btnRecPause.disabled = true;
      dom.btnRecPause.textContent = 'Duraklat';
    } else if (state === 'recording') {
      dom.btnRecToggle.disabled = false;
      dom.btnRecToggle.textContent = '■ Durdur';
      dom.btnRecToggle.classList.add('recording');
      dom.btnRecPause.disabled = false;
      dom.btnRecPause.textContent = 'Duraklat';
    } else if (state === 'paused') {
      dom.btnRecToggle.disabled = false;
      dom.btnRecToggle.textContent = '■ Durdur';
      dom.btnRecToggle.classList.add('paused');
      dom.btnRecPause.disabled = false;
      dom.btnRecPause.textContent = 'Devam';
    } else {
      dom.btnRecToggle.disabled = false;
      dom.btnRecToggle.textContent = '● Kayıt';
      dom.btnRecPause.disabled = true;
      dom.btnRecPause.textContent = 'Duraklat';
    }
  },
  onTimerTick(elapsedMs) {
    dom.lblRecTimer.textContent = formatTimer(elapsedMs);
  },
  onSegmentsChange(segments) {
    dom.lblSegCount.textContent = String(segments.length);
    dom.lblDrawerSegCount.textContent = String(segments.length);
    renderSegmentsList(segments);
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
  },
  onPageChange(cur, total) {
    dom.inputJumpPage.value = String(cur);
    dom.inputJumpPage.max = String(total);
    dom.lblTotalPages.textContent = `/ ${total}`;
  },
  onZoomChange(zoom) {
    dom.lblZoom.textContent = `${Math.round(zoom * 100)}%`;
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
    recorder.seekToEpochMs(star.epochMs);
  },
  onToast(msg) {
    showToast(msg);
  },
});

// --- ⭐ ve Parça Listelerini Çizme ---
function renderStarsList() {
  dom.lblStarsCount.textContent = String(stars.length);
  dom.starsList.innerHTML = '';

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
      }
      await recorder.seekToEpochMs(st.epochMs);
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

  // Kalem modu (Ham / perfect-freehand)
  dom.btnInkMode.addEventListener('click', () => {
    if (viewer.inkMode === 'raw') {
      if (!isFreehandAvailable()) {
        showToast('perfect-freehand yok — ham modda devam ediliyor');
        return;
      }
      viewer.inkMode = 'perfect-freehand';
      dom.btnInkMode.textContent = 'Kalem: Freehand';
      dom.btnInkMode.classList.add('btn-active');
    } else {
      viewer.inkMode = 'raw';
      dom.btnInkMode.textContent = 'Kalem: Ham';
      dom.btnInkMode.classList.remove('btn-active');
    }
  });

  // Dinle modu
  dom.btnListenMode.addEventListener('click', () => {
    viewer.listenMode = !viewer.listenMode;
    dom.btnListenMode.textContent = viewer.listenMode ? 'Dinle: Açık' : 'Dinle: Kapalı';
    dom.btnListenMode.classList.toggle('btn-active', viewer.listenMode);
    showToast(
      viewer.listenMode
        ? 'Dinle modu açık: çizgiye dokunarak sese gidin'
        : 'Dinle modu kapalı (parmakla uzun basma hâlâ çalışır)'
    );
  });

  // Kalem renkleri
  document.querySelectorAll('.swatch[data-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.swatch[data-color]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      viewer.penColor = btn.dataset.color || '#111827';
    });
  });

  // Kalem kalınlığı
  dom.selPenSize.addEventListener('change', () => {
    viewer.penSize = Number(dom.selPenSize.value) || 3.5;
  });

  // Geri al
  dom.btnUndo.addEventListener('click', () => {
    viewer.undoLastStrokeOnCurrentPage();
  });

  // Masaüstü fare çizimi
  dom.chkMouseDraw.addEventListener('change', () => {
    viewer.allowMouseDraw = dom.chkMouseDraw.checked;
  });

  // PDF dosya seçici
  dom.inputPdfFile.addEventListener('change', async () => {
    const file = dom.inputPdfFile.files && dom.inputPdfFile.files[0];
    if (!file) return;
    const mode = dom.selPdfOpenMode.value || 'objecturl-range';
    await viewer.openPdfFile(file, mode);
    viewer.setStarsList(stars);
    dom.inputPdfFile.value = '';
  });

  // Boş sayfa
  dom.btnBlankPage.addEventListener('click', async () => {
    await viewer.addBlankPage();
    viewer.setStarsList(stars);
  });

  // Sayfa gezintisi
  dom.btnPrevPage.addEventListener('click', () => viewer.jumpToPage(viewer.currentPage - 1));
  dom.btnNextPage.addEventListener('click', () => viewer.jumpToPage(viewer.currentPage + 1));
  dom.btnJumpPage.addEventListener('click', () => viewer.jumpToPage(dom.inputJumpPage.value));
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

  // Kayıtlar & ⭐ çekmecesi
  dom.btnRecordings.addEventListener('click', () => {
    renderStarsList();
    renderSegmentsList(recorder.segments);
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
  bindUIEvents();

  // Paralel başlatma: depo, persist, kütüphaneler, SW, Hz tahmini
  const [storeInfo, persistInfo, pdfRes, freehandRes] = await Promise.all([
    initAudioStore().catch((err) => ({ activeBackend: 'hata', error: String(err) })),
    checkStoragePersist().catch(() => ({ supported: false, persisted: null })),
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

  // Kaydedilmiş parçalar, ⭐ işaretleri ve boş sayfa
  await recorder.init();
  stars = await getAllStars().catch(() => []);
  renderStarsList();

  await viewer.initBlankMode();
  viewer.setStarsList(stars);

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
