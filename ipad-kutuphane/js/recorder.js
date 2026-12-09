// D3 Ses Kayıtçısı: 90 sn'lik bağımsız parçalar, OPFS/IDB disk yazımı, Wake Lock,
// kesinti kırmızı uyarısı, çizgi/⭐ zamanından sese atlama ve D5 ⭐ dışa aktarımı

import { saveSegmentMeta, getAllSegments, deleteSegmentMeta } from './db.js';
import { writeAudioSegment, readAudioSegment, deleteAudioSegment } from './audio-store.js';

const MIME_CANDIDATES = [
  { mime: 'audio/mp4;codecs=mp4a.40.2', ext: 'mp4' },
  { mime: 'audio/mp4', ext: 'mp4' },
  { mime: 'audio/webm;codecs=opus', ext: 'webm' },
  { mime: 'audio/webm', ext: 'webm' },
  { mime: 'audio/ogg;codecs=opus', ext: 'ogg' },
];

export function pickSupportedAudioMime() {
  if (typeof window.MediaRecorder === 'undefined') {
    return { supported: false, mime: null, ext: 'mp4' };
  }
  if (typeof MediaRecorder.isTypeSupported === 'function') {
    for (const c of MIME_CANDIDATES) {
      try {
        if (MediaRecorder.isTypeSupported(c.mime)) {
          return { supported: true, mime: c.mime, ext: c.ext };
        }
      } catch (_) {}
    }
  }
  // Tarayıcı varsayılanı
  return { supported: true, mime: '', ext: 'mp4' };
}

function makeKayitId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

export class AudioRecorderManager {
  constructor(options) {
    this.metrics = options.metrics;
    this.audioEl = options.audioEl;
    this.onStateChange = options.onStateChange || (() => {});
    this.onTimerTick = options.onTimerTick || (() => {});
    this.onSegmentsChange = options.onSegmentsChange || (() => {});
    this.onWakeLockChange = options.onWakeLockChange || (() => {});
    this.onGapMeasured = options.onGapMeasured || (() => {});
    this.onRedAlert = options.onRedAlert || (() => {});
    this.onPlaybackChange = options.onPlaybackChange || (() => {});
    this.onToast = options.onToast || (() => {});

    this.state = 'idle'; // 'idle' | 'starting' | 'recording' | 'paused'
    this.segmentDurationSec = 90;

    this.kayitId = null;
    this.sira = 0;
    this.stream = null;
    this.audioTrack = null;
    this.recorder = null;
    this.activeSegment = null;
    this.currentSegmentStartMs = null;
    this.currentDosya = null;
    this.rotateStopPerf = null;

    this.mimePick = pickSupportedAudioMime();
    this.metrics.d3.selectedMime = this.mimePick.supported
      ? (this.mimePick.mime || '(varsayılan)')
      : 'yok';

    this.elapsedRecordedMs = 0;
    this.segmentTimerId = null;
    this.uiTimerId = null;
    this.watchdogId = null;

    this.wakeLockSentinel = null;
    this.lastHiddenAt = null;
    this.wasRecordingBeforeHide = false;

    this.segments = [];
    this.currentPlayObjectUrl = null;
    this.currentPlayingDosya = null;
    this._playSeq = 0;

    this._bindVisibilityListener();
  }

  async init() {
    this.segments = await getAllSegments().catch(() => []);
    this.onSegmentsChange(this.segments);

    if (!('wakeLock' in navigator) || !navigator.wakeLock) {
      this.metrics.d3.wakeLockState = 'yok';
      this.onWakeLockChange('yok');
    } else {
      this.metrics.d3.wakeLockState = 'hazır';
      this.onWakeLockChange('hazır');
    }
  }

  async reloadSegments() {
    this.segments = await getAllSegments().catch(() => []);
    this.onSegmentsChange(this.segments);
    return this.segments;
  }

  setSegmentDurationSec(sec) {
    const n = Math.max(10, Math.min(600, Number(sec) || 90));
    this.segmentDurationSec = n;
  }

  async startRecording() {
    if (this.state !== 'idle') return;
    if (!this.mimePick.supported) {
      this.onToast('MediaRecorder bu tarayıcıda yok');
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      this.onToast('Mikrofon API (getUserMedia) yok');
      return;
    }

    this.state = 'starting';
    this.onStateChange(this.state);

    let stream = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: true,
          },
        });
      } catch (_) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    } catch (err) {
      this.state = 'idle';
      this.onStateChange(this.state);
      this.onToast('Mikrofon izni alınamadı: ' + (err.message || err));
      return;
    }

    if (this.state !== 'starting') {
      for (const t of stream.getTracks()) {
        try { t.stop(); } catch (_) {}
      }
      return;
    }

    this.stream = stream;
    this.audioTrack = this.stream.getAudioTracks()[0] || null;
    if (this.audioTrack) {
      this.audioTrack.addEventListener('ended', () => {
        if (this.state === 'recording' || this.state === 'paused') {
          this._handleUnexpectedInterruption('Mikrofon ses izi (track) beklenmedik şekilde sonlandı.');
        }
      });
      this.audioTrack.addEventListener('mute', () => {
        if (this.state === 'recording' || this.state === 'paused') {
          this._handleUnexpectedInterruption('Mikrofon ses izi sessize alındı (arka plan/çağrı kesintisi).');
        }
      });
    }

    this.kayitId = makeKayitId();
    this.sira = 0;
    this.elapsedRecordedMs = 0;
    this.state = 'recording';
    this.onStateChange(this.state);

    await this.acquireWakeLock();
    if (this.state !== 'recording') return;
    this._startNextSegment(false);
    this._startTimers();
  }

  pauseRecording() {
    if (this.state !== 'recording') return;
    this._clearRotationTimer();
    this.state = 'paused';
    if (this.currentSegmentStartMs) {
      this.elapsedRecordedMs += Date.now() - this.currentSegmentStartMs;
    }
    this.onStateChange(this.state);

    if (this.recorder && this.recorder.state === 'recording') {
      if (this.activeSegment) this.activeSegment.setStopReason('pause');
      try {
        this.recorder.stop();
      } catch (err) {
        this.onToast('Duraklatma hatası: ' + err.message);
      }
    }
  }

  async resumeRecording() {
    if (this.state !== 'paused') return;
    if (!this.stream || !this.audioTrack || this.audioTrack.readyState !== 'live' || this.audioTrack.muted) {
      this._handleUnexpectedInterruption('Devam edilemedi: mikrofon izi kapalı veya sessize alınmış.');
      return;
    }
    this.state = 'recording';
    this.onStateChange(this.state);
    this._startNextSegment(false);
    await this.acquireWakeLock();
  }

  stopRecording() {
    if (this.state === 'idle' || this.state === 'starting') return;
    this._clearAllTimers();

    const wasRecording = this.state === 'recording';
    if (wasRecording && this.currentSegmentStartMs) {
      this.elapsedRecordedMs += Date.now() - this.currentSegmentStartMs;
    }
    this.state = 'idle';
    this.onStateChange(this.state);

    if (this.recorder && this.recorder.state !== 'inactive') {
      if (this.activeSegment) this.activeSegment.setStopReason('stop');
      try {
        this.recorder.stop();
      } catch (_) {
        this._cleanupStream();
      }
    } else {
      this._cleanupStream();
    }

    this.releaseWakeLock();
  }

  _startNextSegment(isRotation) {
    if (this.state !== 'recording' || !this.stream) return;

    this.sira += 1;
    const kayitId = this.kayitId;
    const siraNum = this.sira;
    const siraStr = String(siraNum).padStart(3, '0');
    let startEpochMs = Date.now();
    const ext = this.mimePick.ext || 'mp4';
    const dosya = `seg-${kayitId}-${siraStr}-${startEpochMs}.${ext}`;
    const recStream = this.stream;

    const chunks = [];
    let stopReason = null;
    this.currentSegmentStartMs = startEpochMs;
    this.currentDosya = dosya;

    let rec;
    try {
      const opts = this.mimePick.mime ? { mimeType: this.mimePick.mime } : undefined;
      rec = opts ? new MediaRecorder(this.stream, opts) : new MediaRecorder(this.stream);
    } catch (err) {
      try {
        rec = new MediaRecorder(this.stream);
      } catch (err2) {
        this._handleUnexpectedInterruption('MediaRecorder başlatılamadı: ' + (err2.message || err2));
        return;
      }
    }

    const segSession = {
      rec,
      setStopReason: (r) => { stopReason = r; },
      getStopReason: () => stopReason,
    };
    this.recorder = rec;
    this.activeSegment = segSession;
    const actualMime = rec.mimeType || this.mimePick.mime || 'audio/mp4';

    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    rec.onstart = () => {
      if (this.recorder !== rec) return;
      startEpochMs = Date.now();
      this.currentSegmentStartMs = startEpochMs;
      if (isRotation && this.rotateStopPerf !== null) {
        const gapMs = Math.max(0, performance.now() - this.rotateStopPerf);
        this.rotateStopPerf = null;
        this.metrics.recordSegmentGap(siraNum, gapMs);
        this.onGapMeasured(gapMs);
      }
      this._scheduleNextRotation();
    };

    rec.onerror = (ev) => {
      if (this.recorder !== rec) return;
      const msg = (ev && ev.error && ev.error.message) ? ev.error.message : 'MediaRecorder hatası';
      this._handleUnexpectedInterruption(`Kaydedici hatası: ${msg}`);
    };

    rec.onstop = () => {
      const reason = stopReason;
      const isCurrent = this.recorder === rec;
      const bitisEpochMs = Date.now();

      const finalMime = rec.mimeType || (chunks[0] && chunks[0].type) || actualMime;
      const blob = new Blob(chunks, { type: finalMime });
      chunks.length = 0;
      const segInfo = {
        kayitId,
        sira: siraNum,
        baslangicEpochMs: startEpochMs,
        bitisEpochMs,
        dosya,
        mimeType: finalMime,
        bytes: blob.size,
      };

      // Parçayı hemen arka planda diske yaz (bir sonraki parçanın başlangıcını geciktirme)
      if (blob.size > 0) {
        this._persistSegment(segInfo, blob);
      } else if (bitisEpochMs - startEpochMs >= 1000) {
        const emptyMsg = `Ses parçası boş (0 bayt) üretildi: ${dosya}`;
        this.metrics.recordRedAlert(emptyMsg);
        this.onRedAlert(emptyMsg);
      }

      if (reason === 'rotate' && isCurrent && this.state === 'recording') {
        this.elapsedRecordedMs += bitisEpochMs - startEpochMs;
        this.currentSegmentStartMs = null;
        this._startNextSegment(true);
      } else if (reason === 'pause') {
        if (isCurrent) this.currentSegmentStartMs = null;
      } else if (reason === 'stop' || reason === 'interrupt') {
        if (isCurrent) {
          this.currentSegmentStartMs = null;
          this._cleanupStream();
        } else if (recStream && recStream !== this.stream) {
          for (const t of recStream.getTracks()) {
            try { t.stop(); } catch (_) {}
          }
        }
      } else if (isCurrent && this.state === 'recording') {
        // Biz istemeden durdu -> BÜYÜK KIRMIZI UYARI!
        this._handleUnexpectedInterruption(
          'MediaRecorder biz durdurmadan kendiliğinden durdu (iPadOS arka plan/bellek/kesinti).'
        );
      }
    };

    try {
      rec.start();
    } catch (err) {
      this._handleUnexpectedInterruption('Kaydedici start() hatası: ' + (err.message || err));
    }
  }

  async _persistSegment(segInfo, blob) {
    try {
      const res = await writeAudioSegment(segInfo.dosya, blob);
      const record = {
        kayitId: segInfo.kayitId,
        sira: segInfo.sira,
        baslangicEpochMs: segInfo.baslangicEpochMs,
        bitisEpochMs: segInfo.bitisEpochMs,
        dosya: segInfo.dosya,
        mimeType: segInfo.mimeType,
        bytes: res.bytes || blob.size,
        storageBackend: res.backend,
      };
      await saveSegmentMeta(record);
      this.segments = await getAllSegments();
      this.onSegmentsChange(this.segments);
    } catch (err) {
      const msg = 'Parça diske yazılamadı: ' + (err.message || err);
      this.onToast(msg);
      this.metrics.recordRedAlert(msg);
      this.onRedAlert(msg);
    }
  }

  _scheduleNextRotation() {
    this._clearRotationTimer();
    this.segmentTimerId = setTimeout(() => {
      if (this.state !== 'recording' || !this.recorder || this.recorder.state !== 'recording') {
        return;
      }
      if (this.activeSegment) this.activeSegment.setStopReason('rotate');
      this.rotateStopPerf = performance.now();
      try {
        this.recorder.stop();
      } catch (err) {
        this._handleUnexpectedInterruption('Parça geçişinde stop() hatası: ' + err.message);
      }
    }, this.segmentDurationSec * 1000);
  }

  _clearRotationTimer() {
    if (this.segmentTimerId) {
      clearTimeout(this.segmentTimerId);
      this.segmentTimerId = null;
    }
  }

  _startTimers() {
    this._clearAllTimers();
    this.uiTimerId = setInterval(() => {
      const liveMs =
        this.state === 'recording' && this.currentSegmentStartMs
          ? Date.now() - this.currentSegmentStartMs
          : 0;
      this.onTimerTick(this.elapsedRecordedMs + liveMs, this.state);
    }, 500);

    // 2 saniyelik bekçi: kayıt beklenmedik şekilde inaktif olduysa yakala
    this.watchdogId = setInterval(() => {
      if (this.state !== 'recording') return;
      if (this.activeSegment && this.activeSegment.getStopReason() === 'rotate') return;
      const trackDead = !this.audioTrack || this.audioTrack.readyState !== 'live' || this.audioTrack.muted;
      const recDead = !this.recorder || this.recorder.state !== 'recording';
      if (trackDead || recDead) {
        this._handleUnexpectedInterruption(
          `Bekçi tespiti: kaydedici=${this.recorder ? this.recorder.state : 'yok'}, ses izi=${this.audioTrack ? (this.audioTrack.muted ? 'muted' : this.audioTrack.readyState) : 'yok'}.`
        );
      }
    }, 2000);
  }

  _clearAllTimers() {
    this._clearRotationTimer();
    if (this.uiTimerId) {
      clearInterval(this.uiTimerId);
      this.uiTimerId = null;
    }
    if (this.watchdogId) {
      clearInterval(this.watchdogId);
      this.watchdogId = null;
    }
  }

  _cleanupStream() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch (_) {}
      }
      this.stream = null;
      this.audioTrack = null;
    }
    this.recorder = null;
    this.activeSegment = null;
  }

  _handleUnexpectedInterruption(reason) {
    const activeRec = this.recorder;
    const activeSeg = this.activeSegment;
    this._clearAllTimers();
    this.state = 'idle';
    this.onStateChange(this.state);

    if (activeRec && activeRec.state !== 'inactive') {
      if (activeSeg && activeSeg.rec === activeRec) {
        activeSeg.setStopReason('interrupt');
      }
      try {
        activeRec.stop();
        setTimeout(() => {
          if (this.recorder === activeRec) {
            this._cleanupStream();
          }
        }, 1500);
      } catch (_) {
        this._cleanupStream();
      }
    } else {
      this._cleanupStream();
    }

    this.releaseWakeLock();
    this.metrics.recordRedAlert(reason);
    this.onRedAlert(reason);
  }

  // --- Wake Lock ve Visibility ---
  async acquireWakeLock() {
    if (!('wakeLock' in navigator) || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
      this.metrics.d3.wakeLockState = 'yok';
      this.onWakeLockChange('yok');
      return false;
    }
    try {
      if (this.wakeLockSentinel && !this.wakeLockSentinel.released) {
        this.metrics.d3.wakeLockState = 'aktif';
        this.onWakeLockChange('aktif');
        return true;
      }
      const sentinel = await navigator.wakeLock.request('screen');
      this.wakeLockSentinel = sentinel;
      this.metrics.d3.wakeLockAcquireCount += 1;
      this.metrics.d3.wakeLockState = 'aktif';
      this.metrics.d3.wakeLockLastError = null;
      this.onWakeLockChange('aktif');

      sentinel.addEventListener('release', () => {
        if (this.wakeLockSentinel === sentinel) {
          this.wakeLockSentinel = null;
          this.metrics.d3.wakeLockState = 'serbest';
          this.onWakeLockChange('serbest');
        }
      });
      return true;
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      this.metrics.d3.wakeLockState = 'hata';
      this.metrics.d3.wakeLockLastError = msg;
      this.onWakeLockChange('hata');
      return false;
    }
  }

  async releaseWakeLock() {
    if (this.wakeLockSentinel) {
      try {
        await this.wakeLockSentinel.release();
      } catch (_) {}
      this.wakeLockSentinel = null;
    }
    if (this.metrics.d3.wakeLockState !== 'yok') {
      this.metrics.d3.wakeLockState = 'serbest';
      this.onWakeLockChange('serbest');
    }
  }

  _bindVisibilityListener() {
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'hidden') {
        this.lastHiddenAt = Date.now();
        this.wasRecordingBeforeHide = this.state === 'recording';
        return;
      }

      if (document.visibilityState === 'visible') {
        const now = Date.now();
        const hiddenMs = this.lastHiddenAt ? now - this.lastHiddenAt : 0;
        const wasRec = this.wasRecordingBeforeHide;
        this.lastHiddenAt = null;
        this.wasRecordingBeforeHide = false;

        if (wasRec) {
          // Görünür olunca Wake Lock'u yeniden iste
          if (this.state === 'recording') {
            await this.acquireWakeLock();
          }

          const trackAlive = Boolean(
            this.audioTrack && this.audioTrack.readyState === 'live' && !this.audioTrack.muted
          );
          const isRotating = Boolean(
            this.activeSegment && this.activeSegment.getStopReason() === 'rotate'
          );
          const recAlive = isRotating || Boolean(this.recorder && this.recorder.state === 'recording');
          const survived = this.state === 'recording' && trackAlive && recAlive;

          this.metrics.recordVisibilityEvent({
            hiddenAt: new Date(now - hiddenMs).toISOString(),
            visibleAt: new Date(now).toISOString(),
            hiddenMs,
            wasRecording: true,
            survived,
          });

          if (!survived) {
            if (this.state !== 'idle') {
              this._handleUnexpectedInterruption(
                `Sayfa ${Math.round(hiddenMs / 1000)} sn gizlendi/kilitlendi ve dönüldüğünde kayıt kesilmişti.`
              );
            }
          } else {
            this.onToast(`Arka plandan dönüldü (${Math.round(hiddenMs / 1000)} sn) — kayıt sürüyor`);
          }
        }
      }
    });
  }

  // --- Oynatma ve Zaman Eşleştirme ---
  findSegmentForEpoch(epochMs, starId = null) {
    // 0) Doğrudan ⭐ kimliğiyle bağlı parça (içe aktarılan sesler)
    if (starId) {
      for (const seg of this.segments) {
        if (Array.isArray(seg.starIds) && seg.starIds.includes(starId)) {
          return { seg, offsetSec: Math.max(0, (epochMs - seg.baslangicEpochMs) / 1000) };
        }
      }
    }
    // 1) Tam kapsayan parça
    for (const seg of this.segments) {
      if (epochMs >= seg.baslangicEpochMs && epochMs <= seg.bitisEpochMs) {
        return { seg, offsetSec: Math.max(0, (epochMs - seg.baslangicEpochMs) / 1000) };
      }
    }
    // 2) Parça geçiş boşluğuna denk geldiyse ±5 sn içindeki en yakın parça
    let best = null;
    let bestDiff = 5000;
    for (const seg of this.segments) {
      const diffStart = Math.abs(epochMs - seg.baslangicEpochMs);
      const diffEnd = Math.abs(epochMs - seg.bitisEpochMs);
      const minD = Math.min(diffStart, diffEnd);
      if (minD < bestDiff) {
        bestDiff = minD;
        const offsetSec =
          epochMs < seg.baslangicEpochMs
            ? 0
            : Math.max(0, (seg.bitisEpochMs - seg.baslangicEpochMs) / 1000 - 1);
        best = { seg, offsetSec };
      }
    }
    return best;
  }

  async playSegment(seg, offsetSec = 0) {
    const seq = ++this._playSeq;
    try {
      if (this.currentPlayingDosya !== seg.dosya || !this.audioEl.src) {
        const file = await readAudioSegment(seg.dosya, seg.mimeType, seg.storageBackend);
        if (seq !== this._playSeq) return false;
        if (this.currentPlayObjectUrl) {
          URL.revokeObjectURL(this.currentPlayObjectUrl);
        }
        this.currentPlayObjectUrl = URL.createObjectURL(file);
        this.currentPlayingDosya = seg.dosya;
        this.audioEl.src = this.currentPlayObjectUrl;
        this.audioEl.load();

        await new Promise((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            this.audioEl.removeEventListener('loadedmetadata', done);
            this.audioEl.removeEventListener('canplay', done);
            this.audioEl.removeEventListener('error', done);
            resolve();
          };
          const timer = setTimeout(done, 5000);
          this.audioEl.addEventListener('loadedmetadata', done);
          this.audioEl.addEventListener('canplay', done);
          this.audioEl.addEventListener('error', done);
        });
        if (seq !== this._playSeq) return false;
      }

      const dur = Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : null;
      const targetSec = dur != null ? Math.min(Math.max(0, offsetSec), Math.max(0, dur - 0.3)) : Math.max(0, offsetSec);
      try {
        this.audioEl.currentTime = targetSec;
      } catch (_) {}

      await this.audioEl.play().catch(() => {});
      if (seq !== this._playSeq) return false;
      if (targetSec > 0 && Math.abs((this.audioEl.currentTime || 0) - targetSec) > 1.5) {
        try {
          this.audioEl.currentTime = targetSec;
        } catch (_) {}
      }
      this.onPlaybackChange(seg, targetSec);
      return true;
    } catch (err) {
      if (seq === this._playSeq) {
        this.onToast('Parça çalınamadı: ' + (err.message || err));
      }
      return false;
    }
  }

  async seekToEpochMs(epochMs, starId = null) {
    const match = this.findSegmentForEpoch(epochMs, starId);
    if (match) {
      return this.playSegment(match.seg, match.offsetSec);
    }

    if (
      this.state === 'recording' &&
      this.currentSegmentStartMs &&
      epochMs >= this.currentSegmentStartMs
    ) {
      this.onToast('Bu an hâlâ kaydedilen aktif parçada; parça bitince çalınabilir.');
      return false;
    }

    this.onToast('Bu zaman damgasına karşılık gelen ses parçası yok');
    return false;
  }

  async removeSegment(dosya) {
    if (this.currentPlayingDosya === dosya) {
      try { this.audioEl.pause(); } catch (_) {}
      this.audioEl.removeAttribute('src');
      if (this.currentPlayObjectUrl) {
        URL.revokeObjectURL(this.currentPlayObjectUrl);
        this.currentPlayObjectUrl = null;
      }
      this.currentPlayingDosya = null;
    }
    await deleteAudioSegment(dosya);
    await deleteSegmentMeta(dosya);
    this.segments = await getAllSegments().catch(() => []);
    this.onSegmentsChange(this.segments);
  }

  // --- D5 için ⭐ ±2 dk dışa aktarma ---
  async exportStarSegments(stars) {
    if (!stars || stars.length === 0) {
      return { ok: false, message: 'Henüz hiç ⭐ işareti yok.' };
    }
    const WINDOW_MS = 2 * 60 * 1000; // ±2 dk
    const selectedMap = new Map();

    const starEntries = stars.map((st) => {
      const winStart = st.epochMs - WINDOW_MS;
      const winEnd = st.epochMs + WINDOW_MS;
      const matchedFiles = [];
      for (const seg of this.segments) {
        if (seg.bitisEpochMs >= winStart && seg.baslangicEpochMs <= winEnd) {
          selectedMap.set(seg.dosya, seg);
          matchedFiles.push(seg.dosya);
        }
      }
      return {
        id: st.id,
        docId: st.docId,
        page: st.page,
        epochMs: st.epochMs,
        iso: new Date(st.epochMs).toISOString(),
        windowStartMs: winStart,
        windowEndMs: winEnd,
        matchedFiles,
      };
    });

    const selectedSegments = Array.from(selectedMap.values()).sort(
      (a, b) => a.baslangicEpochMs - b.baslangicEpochMs
    );

    const mapJson = {
      exportedAt: new Date().toISOString(),
      windowMinutesEachSide: 2,
      stars: starEntries,
      segments: selectedSegments.map((s) => ({
        kayitId: s.kayitId,
        sira: s.sira,
        baslangicEpochMs: s.baslangicEpochMs,
        bitisEpochMs: s.bitisEpochMs,
        dosya: s.dosya,
        mimeType: s.mimeType,
        bytes: s.bytes,
      })),
    };

    const mapFile = new File(
      [JSON.stringify(mapJson, null, 2)],
      'bolum-haritasi.json',
      { type: 'application/json' }
    );

    const files = [mapFile];
    const missing = [];
    for (const seg of selectedSegments) {
      try {
        const f = await readAudioSegment(seg.dosya, seg.mimeType, seg.storageBackend);
        files.push(f);
      } catch (_) {
        missing.push(seg.dosya);
      }
    }

    // 1) iPad paylaşım menüsü (navigator.share dosyalarla)
    if (
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files })
    ) {
      try {
        await navigator.share({
          title: 'TipNot ⭐ Parçaları (D5)',
          text: `${stars.length} ⭐ işareti için ${selectedSegments.length} ses parçası + bolum-haritasi.json`,
          files,
        });
        return {
          ok: true,
          method: 'share',
          fileCount: files.length,
          missing,
          files,
          message: `Paylaşım menüsüyle gönderildi (${files.length} dosya).`,
        };
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return {
            ok: false,
            method: 'share-aborted',
            fileCount: files.length,
            missing,
            files,
            message: 'Paylaşım iptal edildi; aşağıdan tek tek indirebilirsiniz.',
          };
        }
      }
    }

    // 2) Yedek: doğrudan indirme + tek tek tıklanabilir bağlantılar
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      setTimeout(() => {
        const url = URL.createObjectURL(f);
        const a = document.createElement('a');
        a.href = url;
        a.download = f.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }, i * 350);
    }

    return {
      ok: true,
      method: 'download',
      fileCount: files.length,
      missing,
      files,
      message: `İndirme başlatıldı (${files.length} dosya: bolum-haritasi.json + ${files.length - 1} parça).`,
    };
  }
}
