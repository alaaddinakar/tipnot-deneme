// Cihaz bilgisi, API özellik yoklaması, Hz tahmini ve D1/D2/D3 ölçüm toplayıcı

const MAX_LATENCY_SAMPLES = 5000;

export function percentile(arr, p) {
  if (!arr || arr.length === 0) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function round1(val) {
  return val == null || Number.isNaN(val) ? null : Math.round(val * 10) / 10;
}

export function normalizeEventTimeStamp(ev) {
  const ts = ev && typeof ev.timeStamp === 'number' ? ev.timeStamp : 0;
  if (ts <= 0) return performance.now();
  // Bazı eski WebKit sürümlerinde epoch ms dönebilir
  if (ts > 1e12) {
    const origin = performance.timeOrigin || (Date.now() - performance.now());
    return ts - origin;
  }
  return ts;
}

export function getDeviceInfo() {
  const standalone =
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;

  return {
    userAgent: navigator.userAgent || '',
    platform: navigator.platform || '',
    language: navigator.language || '',
    screen: `${window.screen.width}x${window.screen.height}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    devicePixelRatio: window.devicePixelRatio || 1,
    standalone,
    maxTouchPoints: navigator.maxTouchPoints ?? null,
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    deviceMemoryGB: navigator.deviceMemory ?? null,
    online: navigator.onLine,
  };
}

export function detectStaticFeatures() {
  const hasPointer = typeof window.PointerEvent !== 'undefined';
  const hasCoalesced =
    hasPointer && typeof window.PointerEvent.prototype.getCoalescedEvents === 'function';
  const hasWakeLock =
    'wakeLock' in navigator && Boolean(navigator.wakeLock) && typeof navigator.wakeLock.request === 'function';
  const hasStoragePersist =
    Boolean(navigator.storage) && typeof navigator.storage.persist === 'function';
  const hasMediaRecorder = typeof window.MediaRecorder !== 'undefined';
  const hasGetUserMedia =
    Boolean(navigator.mediaDevices) && typeof navigator.mediaDevices.getUserMedia === 'function';
  const hasShare = typeof navigator.share === 'function';
  const hasCanShare = typeof navigator.canShare === 'function';
  const hasServiceWorker = 'serviceWorker' in navigator;
  const hasIndexedDB = typeof indexedDB !== 'undefined';
  const hasOpfsRoot = Boolean(navigator.storage && typeof navigator.storage.getDirectory === 'function');

  let supportedAudioMimes = [];
  if (hasMediaRecorder && typeof MediaRecorder.isTypeSupported === 'function') {
    const candidates = [
      'audio/mp4;codecs=mp4a.40.2',
      'audio/mp4',
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/aac',
    ];
    supportedAudioMimes = candidates.filter((m) => {
      try {
        return MediaRecorder.isTypeSupported(m);
      } catch (_) {
        return false;
      }
    });
  }

  let canShareFiles = false;
  if (hasShare && hasCanShare) {
    try {
      const probeFile = new File(['ok'], 'test.txt', { type: 'text/plain' });
      canShareFiles = navigator.canShare({ files: [probeFile] });
    } catch (_) {
      canShareFiles = false;
    }
  }

  return {
    pointerEvent: hasPointer,
    getCoalescedEvents: hasCoalesced,
    opfsGetDirectory: hasOpfsRoot,
    indexedDB: hasIndexedDB,
    wakeLock: hasWakeLock,
    storagePersistApi: hasStoragePersist,
    mediaRecorder: hasMediaRecorder,
    supportedAudioMimes,
    getUserMedia: hasGetUserMedia,
    webShare: hasShare,
    webShareFiles: canShareFiles,
    serviceWorker: hasServiceWorker,
  };
}

export async function checkStoragePersist() {
  const result = {
    supported: Boolean(navigator.storage && typeof navigator.storage.persist === 'function'),
    persisted: null,
    usageMB: null,
    quotaMB: null,
    error: null,
  };

  if (!result.supported) return result;

  try {
    let already = false;
    if (typeof navigator.storage.persisted === 'function') {
      already = await navigator.storage.persisted();
    }
    result.persisted = already ? true : await navigator.storage.persist();
  } catch (err) {
    result.error = err && err.message ? err.message : String(err);
  }

  if (typeof navigator.storage.estimate === 'function') {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') result.usageMB = round1(est.usage / (1024 * 1024));
      if (typeof est.quota === 'number') result.quotaMB = round1(est.quota / (1024 * 1024));
    } catch (_) {
      // Yoksay
    }
  }

  return result;
}

export function estimateRefreshRate(sampleFrames = 45) {
  return new Promise((resolve) => {
    const deltas = [];
    let last = null;
    let count = 0;

    function tick(ts) {
      if (last !== null) {
        const dt = ts - last;
        if (dt > 2 && dt < 100) deltas.push(dt);
      }
      last = ts;
      count += 1;
      if (count <= sampleFrames) {
        requestAnimationFrame(tick);
      } else {
        const med = percentile(deltas, 50) || 16.67;
        const rawHz = Math.round(1000 / med);
        let bucketHz = rawHz;
        if (rawHz >= 95) bucketHz = 120;
        else if (rawHz >= 78) bucketHz = 90;
        else if (rawHz >= 48) bucketHz = 60;
        resolve({
          estimatedHz: bucketHz,
          rawHz,
          frameMs: round1(1000 / bucketHz),
          medianDeltaMs: round1(med),
          samples: deltas.length,
        });
      }
    }

    requestAnimationFrame(tick);
  });
}

export class MetricsTracker {
  constructor() {
    this.startedAtIso = new Date().toISOString();
    this.staticFeatures = detectStaticFeatures();
    this.storagePersist = { supported: false, persisted: null, usageMB: null, quotaMB: null, error: null };
    this.audioStoreInfo = null;
    this.swState = 'bekliyor';

    this.libs = {
      pdfjs: { loaded: false, version: null, status: 'yükleniyor' },
      perfectFreehand: { loaded: false, status: 'yükleniyor' },
    };

    this.refreshRate = {
      estimatedHz: 60,
      rawHz: null,
      frameMs: 16.7,
      medianDeltaMs: null,
      samples: 0,
      source: 'idle',
    };
    this.activeDrawFrameDeltas = [];

    // D1 Kalem ölçümleri
    this.d1 = {
      latencySamplesMs: [],
      moveWithoutDown: 0,
      pointerCancelCount: 0,
      strokesCompleted: 0,
      pointsRecorded: 0,
      coalescedMultiCount: 0,
      mouseFallbackUsed: false,
      modesUsed: new Set(),
    };

    // D2 PDF ölçümleri
    this.d2 = {
      openAttempts: [],
      jumpTimes: [],
      canvasConfig: { maxDpr: 2, maxPixelsPerCanvas: 4000000 },
    };

    // D3 Kayıt ölçümleri
    this.d3 = {
      selectedMime: null,
      segmentGapsMs: [],
      wakeLockState: 'bekliyor',
      wakeLockAcquireCount: 0,
      wakeLockLastError: null,
      visibilityEvents: [],
      redAlerts: [],
    };
  }

  recordActiveFrameDelta(dtMs) {
    if (typeof dtMs !== 'number' || Number.isNaN(dtMs) || dtMs <= 2 || dtMs >= 100) return;
    const deltas = this.activeDrawFrameDeltas;
    if (deltas.length >= 120) {
      deltas.shift();
    }
    deltas.push(dtMs);
    if (deltas.length < 6) return;
    const med = percentile(deltas, 50);
    if (!med) return;
    const rawHz = Math.round(1000 / med);
    let bucketHz = rawHz;
    if (rawHz >= 95) bucketHz = 120;
    else if (rawHz >= 78) bucketHz = 90;
    else if (rawHz >= 48) bucketHz = 60;
    this.refreshRate = {
      estimatedHz: bucketHz,
      rawHz,
      frameMs: round1(1000 / bucketHz),
      medianDeltaMs: round1(med),
      samples: deltas.length,
      source: 'active-draw',
    };
  }

  recordLatencyMs(ms) {
    if (typeof ms !== 'number' || Number.isNaN(ms) || ms < 0 || ms > 2000) return;
    const arr = this.d1.latencySamplesMs;
    if (arr.length >= MAX_LATENCY_SAMPLES) {
      arr.shift();
    }
    arr.push(ms);
  }

  resetD1() {
    this.d1.latencySamplesMs = [];
    this.d1.moveWithoutDown = 0;
    this.d1.pointerCancelCount = 0;
    this.d1.strokesCompleted = 0;
    this.d1.pointsRecorded = 0;
    this.d1.coalescedMultiCount = 0;
    this.d1.mouseFallbackUsed = false;
    this.d1.modesUsed.clear();
    this.activeDrawFrameDeltas = [];
  }

  getD1Summary() {
    const arr = this.d1.latencySamplesMs;
    const p50 = round1(percentile(arr, 50));
    const p95 = round1(percentile(arr, 95));
    const max = arr.length ? round1(Math.max(...arr)) : null;
    const frameMs = this.refreshRate.frameMs || 16.7;
    return {
      sampleCount: arr.length,
      p50Ms: p50,
      p95Ms: p95,
      maxMs: max,
      p95Frames: p95 != null ? round1(p95 / frameMs) : null,
      moveWithoutDown: this.d1.moveWithoutDown,
      pointerCancelCount: this.d1.pointerCancelCount,
      strokesCompleted: this.d1.strokesCompleted,
      pointsRecorded: this.d1.pointsRecorded,
      coalescedMultiCount: this.d1.coalescedMultiCount,
      mouseFallbackUsed: this.d1.mouseFallbackUsed,
      modesUsed: Array.from(this.d1.modesUsed),
    };
  }

  recordPdfOpen(entry) {
    this.d2.openAttempts.push({
      iso: new Date().toISOString(),
      ...entry,
    });
  }

  recordPdfJump(fromPage, toPage, ms) {
    this.d2.jumpTimes.push({
      iso: new Date().toISOString(),
      fromPage,
      toPage,
      ms: round1(ms),
    });
  }

  getD2Summary() {
    const jumps = this.d2.jumpTimes.map((j) => j.ms).filter((v) => typeof v === 'number');
    return {
      openAttempts: this.d2.openAttempts,
      jumpCount: this.d2.jumpTimes.length,
      lastJumpMs: jumps.length ? jumps[jumps.length - 1] : null,
      p50JumpMs: round1(percentile(jumps, 50)),
      maxJumpMs: jumps.length ? round1(Math.max(...jumps)) : null,
      jumpTimes: this.d2.jumpTimes.slice(-30),
      canvasConfig: this.d2.canvasConfig,
    };
  }

  recordSegmentGap(sira, gapMs) {
    this.d3.segmentGapsMs.push({
      iso: new Date().toISOString(),
      sira,
      gapMs: round1(gapMs),
    });
  }

  recordVisibilityEvent(ev) {
    this.d3.visibilityEvents.push(ev);
  }

  recordRedAlert(reason) {
    this.d3.redAlerts.push({
      ts: Date.now(),
      iso: new Date().toISOString(),
      reason,
    });
  }

  getD3Summary(extra = {}) {
    const gaps = this.d3.segmentGapsMs.map((g) => g.gapMs).filter((v) => typeof v === 'number');
    return {
      selectedMime: this.d3.selectedMime,
      segmentGapCount: gaps.length,
      lastGapMs: gaps.length ? gaps[gaps.length - 1] : null,
      p50GapMs: round1(percentile(gaps, 50)),
      maxGapMs: gaps.length ? round1(Math.max(...gaps)) : null,
      segmentGaps: this.d3.segmentGapsMs.slice(-40),
      wakeLockState: this.d3.wakeLockState,
      wakeLockAcquireCount: this.d3.wakeLockAcquireCount,
      wakeLockLastError: this.d3.wakeLockLastError,
      visibilityEvents: this.d3.visibilityEvents.slice(-40),
      redAlerts: this.d3.redAlerts,
      ...extra,
    };
  }

  buildReport(runtimeExtra = {}) {
    return {
      schema: 'tipnot-asama0-report-v1',
      generatedAt: new Date().toISOString(),
      sessionStartedAt: this.startedAtIso,
      device: getDeviceInfo(),
      refreshRate: this.refreshRate,
      features: {
        ...this.staticFeatures,
        storagePersist: this.storagePersist,
        audioStore: this.audioStoreInfo,
        serviceWorkerState: this.swState,
        libraries: this.libs,
      },
      d1_pen: this.getD1Summary(),
      d2_pdf: this.getD2Summary(),
      d3_audio: this.getD3Summary(runtimeExtra.audio || {}),
      totals: runtimeExtra.totals || {},
    };
  }
}
