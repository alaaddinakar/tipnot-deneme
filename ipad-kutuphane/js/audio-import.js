// Ses Notları içe aktarma: başlangıç hesabı, ⭐ aralığı birleştirme, 16 kHz mono WAV kodlama

import { readFramesForWindow, framesToAdts } from './m4a.js';

export const TARGET_SAMPLE_RATE = 16000;
export const STAR_WINDOW_SEC = 120;
export const LONG_AUDIO_WARN_SEC = 3600; // 60 dakika

const pad2 = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');

export function computeEstimatedStartMs(lastModifiedMs, durationSec) {
  if (!Number.isFinite(lastModifiedMs)) {
    throw new Error('Geçersiz dosya zamanı (lastModified)');
  }
  if (!Number.isFinite(durationSec) || durationSec < 0) {
    throw new Error('Geçersiz ses süresi');
  }
  return Math.round(lastModifiedMs - durationSec * 1000);
}

export function formatTimeHHMMSS(epochMs) {
  const d = new Date(epochMs);
  if (Number.isNaN(d.getTime())) return '00:00:00';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function formatTimeCompactHHMMSS(epochMs) {
  const d = new Date(epochMs);
  if (Number.isNaN(d.getTime())) return '000000';
  return `${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

export function parseTimeOverrideMs(baseStartEpochMs, timeStr) {
  if (!Number.isFinite(baseStartEpochMs) || typeof timeStr !== 'string') return null;
  const trimmed = timeStr.trim();
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] !== undefined ? Number(match[3]) : 0;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59 || seconds < 0 || seconds > 59) {
    return null;
  }

  const d = new Date(baseStartEpochMs);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(hours, minutes, seconds, 0);
  return d.getTime();
}

export function buildStarCutPlan(stars, startEpochMs, durationSec, windowSec = STAR_WINDOW_SEC) {
  if (!Number.isFinite(startEpochMs) || !Number.isFinite(durationSec) || durationSec <= 0) {
    return { groups: [], matchedStars: [] };
  }

  const endEpochMs = startEpochMs + durationSec * 1000;
  const entries = [];

  for (const st of Array.isArray(stars) ? stars : []) {
    if (!st || !Number.isFinite(st.epochMs)) continue;
    if (st.epochMs < startEpochMs || st.epochMs > endEpochMs) continue;
    const sec = (st.epochMs - startEpochMs) / 1000;
    const clipStartSec = Math.max(0, sec - windowSec);
    const clipEndSec = Math.min(durationSec, sec + windowSec);
    entries.push({ star: st, sec, clipStartSec, clipEndSec });
  }

  entries.sort((a, b) => a.clipStartSec - b.clipStartSec || a.star.epochMs - b.star.epochMs);

  const groups = [];
  for (const entry of entries) {
    const prev = groups[groups.length - 1];
    if (prev && entry.clipStartSec <= prev.endSec) {
      prev.endSec = Math.max(prev.endSec, entry.clipEndSec);
      prev.stars.push(entry.star);
    } else {
      groups.push({
        startSec: entry.clipStartSec,
        endSec: entry.clipEndSec,
        stars: [entry.star],
      });
    }
  }

  for (const g of groups) {
    g.stars.sort((a, b) => a.epochMs - b.epochMs);
    g.baslangicEpochMs = Math.round(startEpochMs + g.startSec * 1000);
    g.bitisEpochMs = Math.round(startEpochMs + g.endSec * 1000);
  }

  return {
    groups,
    matchedStars: entries.map((e) => e.star),
  };
}

export function sanitizeFilenamePart(name) {
  const cleaned = String(name || '')
    .replace(/\.pdf$/i, '')
    .replace(/[^a-zA-Z0-9çğıöşüÇĞİÖŞÜ_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return cleaned || 'sunum';
}

export function computeDocStarOrdinals(allStars) {
  const byDoc = new Map();
  for (const st of Array.isArray(allStars) ? allStars : []) {
    if (!st || !st.id) continue;
    const key = st.docId || 'blank';
    if (!byDoc.has(key)) byDoc.set(key, []);
    byDoc.get(key).push(st);
  }
  const ordinals = new Map();
  for (const list of byDoc.values()) {
    list.sort((a, b) => (a.epochMs || 0) - (b.epochMs || 0) || String(a.id).localeCompare(String(b.id)));
    list.forEach((st, idx) => ordinals.set(st.id, idx + 1));
  }
  return ordinals;
}

export function buildSegmentFilename(primaryStar, docNameMap, starOrdinalMap) {
  const docId = primaryStar && primaryStar.docId ? primaryStar.docId : 'blank';
  const rawName = (docNameMap && docNameMap.get(docId)) || docId || 'sunum';
  const sunumAdi = sanitizeFilenamePart(rawName);
  const n = (starOrdinalMap && primaryStar && starOrdinalMap.get(primaryStar.id)) || 1;
  const hhmmss = formatTimeCompactHHMMSS(primaryStar ? primaryStar.epochMs : 0);
  return `${sunumAdi}-yildiz${n}-${hhmmss}.wav`;
}

export function mixdownAndResampleLinear(
  channelArrays,
  srcSampleRate,
  startSample,
  endSample,
  targetSampleRate = TARGET_SAMPLE_RATE
) {
  if (!Array.isArray(channelArrays) || channelArrays.length === 0) {
    return new Float32Array(0);
  }
  if (!Number.isFinite(srcSampleRate) || srcSampleRate <= 0) {
    throw new Error('Geçersiz kaynak örnekleme hızı');
  }
  if (!Number.isFinite(targetSampleRate) || targetSampleRate <= 0) {
    throw new Error('Geçersiz hedef örnekleme hızı');
  }

  const srcLen = channelArrays[0].length;
  const s0 = Math.max(0, Math.min(srcLen, Math.floor(startSample)));
  const s1 = Math.max(s0, Math.min(srcLen, Math.ceil(endSample)));
  const sliceLen = s1 - s0;
  if (sliceLen <= 0) return new Float32Array(0);

  const chCount = channelArrays.length;
  const invCh = 1 / chCount;
  const readMono = (idx) => {
    let sum = 0;
    for (let c = 0; c < chCount; c++) {
      sum += channelArrays[c][idx];
    }
    return sum * invCh;
  };

  if (srcSampleRate === targetSampleRate) {
    const out = new Float32Array(sliceLen);
    for (let i = 0; i < sliceLen; i++) {
      out[i] = readMono(s0 + i);
    }
    return out;
  }

  const outLen = Math.max(1, Math.round((sliceLen * targetSampleRate) / srcSampleRate));
  const out = new Float32Array(outLen);
  const ratio = srcSampleRate / targetSampleRate;

  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.min(sliceLen - 1, Math.floor(pos));
    const i1 = Math.min(sliceLen - 1, i0 + 1);
    const frac = pos - i0;
    const v0 = readMono(s0 + i0);
    const v1 = readMono(s0 + i1);
    out[i] = v0 + (v1 - v0) * frac;
  }
  return out;
}

function writeAscii(view, offset, str) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

export function encodeWavPcm16Mono(samplesFloat32, sampleRate = TARGET_SAMPLE_RATE) {
  const numSamples = samplesFloat32 ? samplesFloat32.length : 0;
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataByteLength = numSamples * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM alt başlık boyutu
  view.setUint16(20, 1, true); // PCM formatı
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samplesFloat32[i]));
    const int16 = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    view.setInt16(44 + i * 2, int16, true);
  }

  return new Uint8Array(buffer);
}

export function isStarLinkedToAudio(star, segments) {
  if (!star || !Number.isFinite(star.epochMs)) return false;
  for (const seg of Array.isArray(segments) ? segments : []) {
    if (!seg) continue;
    if (Array.isArray(seg.starIds) && star.id && seg.starIds.includes(star.id)) {
      return true;
    }
    if (
      Number.isFinite(seg.baslangicEpochMs) &&
      Number.isFinite(seg.bitisEpochMs) &&
      star.epochMs >= seg.baslangicEpochMs - 5000 &&
      star.epochMs <= seg.bitisEpochMs + 5000
    ) {
      return true;
    }
  }
  return false;
}

export function countUnlinkedStarDocs(stars, segments) {
  const unlinkedDocs = new Set();
  let unlinkedStarCount = 0;
  for (const st of Array.isArray(stars) ? stars : []) {
    if (!st) continue;
    if (!isStarLinkedToAudio(st, segments)) {
      unlinkedStarCount += 1;
      unlinkedDocs.add(st.docId || 'blank');
    }
  }
  return {
    count: unlinkedDocs.size,
    docIds: Array.from(unlinkedDocs),
    unlinkedStarCount,
  };
}

export async function decodeAudioFile(file) {
  const AudioCtx =
    typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  if (!AudioCtx) {
    throw new Error('Bu tarayıcıda Web Audio API (AudioContext) desteklenmiyor');
  }
  const arrayBuffer = await file.arrayBuffer();
  const ctx = new AudioCtx();
  try {
    const audioBuffer = await new Promise((resolve, reject) => {
      try {
        const ret = ctx.decodeAudioData(
          arrayBuffer,
          (decoded) => resolve(decoded),
          (err) => reject(err || new Error('Ses dosyası çözülemedi'))
        );
        if (ret && typeof ret.then === 'function') {
          ret.then(resolve, reject);
        }
      } catch (err) {
        reject(err);
      }
    });
    return audioBuffer;
  } finally {
    try {
      await ctx.close();
    } catch (_) {}
  }
}

export function sliceAudioBufferToWavBlob(
  audioBuffer,
  startSec,
  endSec,
  targetSampleRate = TARGET_SAMPLE_RATE
) {
  const channels = [];
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }
  const startSample = Math.max(0, Math.floor(startSec * audioBuffer.sampleRate));
  const endSample = Math.min(audioBuffer.length, Math.ceil(endSec * audioBuffer.sampleRate));
  const monoSamples = mixdownAndResampleLinear(
    channels,
    audioBuffer.sampleRate,
    startSample,
    endSample,
    targetSampleRate
  );
  const wavBytes = encodeWavPcm16Mono(monoSamples, targetSampleRate);
  return new Blob([wavBytes], { type: 'audio/wav' });
}

// --- m4a: yalnız ⭐ penceresini çöz (dosyanın tamamı belleğe alınmaz) ---

function concatPlanar(chunks, channels) {
  let total = 0;
  for (const c of chunks) total += c[0].length;
  const out = [];
  for (let ch = 0; ch < channels; ch++) {
    const arr = new Float32Array(total);
    let o = 0;
    for (const c of chunks) {
      arr.set(c[Math.min(ch, c.length - 1)], o);
      o += c[0].length;
    }
    out.push(arr);
  }
  return out;
}

// WebCodecs AudioDecoder ile çöz. Desteklenmiyorsa null döner.
async function decodeWithWebCodecs(win, info) {
  if (typeof AudioDecoder === 'undefined' || !info.isAac) return null;
  const config = {
    codec: `mp4a.40.${info.ascInfo.aot}`,
    sampleRate: info.sampleRate,
    numberOfChannels: info.channels,
    description: info.asc,
  };
  try {
    const sup = await AudioDecoder.isConfigSupported(config);
    if (!sup || !sup.supported) return null;
  } catch (_) {
    return null;
  }
  const chunks = [];
  let rate = info.sampleRate;
  let firstTsUs = null;
  let failure = null;
  const dec = new AudioDecoder({
    output(ad) {
      try {
        if (firstTsUs === null) firstTsUs = ad.timestamp;
        rate = ad.sampleRate;
        const planes = [];
        for (let ch = 0; ch < ad.numberOfChannels; ch++) {
          const arr = new Float32Array(ad.numberOfFrames);
          ad.copyTo(arr, { planeIndex: ch, format: 'f32-planar' });
          planes.push(arr);
        }
        chunks.push(planes);
      } finally {
        ad.close();
      }
    },
    error(e) {
      failure = e;
    },
  });
  dec.configure(config);
  for (const f of win.frames) {
    dec.decode(
      new EncodedAudioChunk({
        type: 'key',
        timestamp: Math.round(f.timeSec * 1e6),
        duration: Math.round(f.durSec * 1e6),
        data: f.data,
      })
    );
  }
  await dec.flush();
  dec.close();
  if (failure) throw failure;
  if (!chunks.length) return null;
  const channels = Math.max(...chunks.map((c) => c.length));
  return { channels: concatPlanar(chunks, channels), sampleRate: rate, startSec: firstTsUs / 1e6 };
}

// ADTS + decodeAudioData ile çöz (16 kHz OfflineAudioContext: az bellek).
async function decodeWithAdts(win, info) {
  const adts = framesToAdts(win.frames, info.ascInfo);
  const Off = typeof window !== 'undefined' && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
  const Ctx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  let ctx = null;
  try {
    ctx = Off ? new Off(1, 1, TARGET_SAMPLE_RATE) : new Ctx();
  } catch (_) {
    ctx = new Ctx();
  }
  try {
    const buf = await new Promise((resolve, reject) => {
      const ret = ctx.decodeAudioData(adts.buffer, resolve, (e) => reject(e || new Error('ADTS çözülemedi')));
      if (ret && typeof ret.then === 'function') ret.then(resolve, reject);
    });
    const channels = [];
    for (let c = 0; c < buf.numberOfChannels; c++) channels.push(buf.getChannelData(c));
    return { channels, sampleRate: buf.sampleRate, startSec: win.firstTimeSec };
  } finally {
    if (ctx && typeof ctx.close === 'function' && !Off) {
      try {
        await ctx.close();
      } catch (_) {}
    }
  }
}

export async function cutM4aWindowToWavBlob(file, info, startSec, endSec, targetSampleRate = TARGET_SAMPLE_RATE) {
  const win = await readFramesForWindow(file, info, startSec, endSec);
  if (!win.frames.length) throw new Error('Bu aralıkta ses karesi yok');
  let pcm = null;
  let yol = '';
  try {
    pcm = await decodeWithWebCodecs(win, info);
    if (pcm) yol = 'webcodecs';
  } catch (_) {
    pcm = null;
  }
  if (!pcm) {
    pcm = await decodeWithAdts(win, info);
    yol = 'adts';
  }
  const startSample = Math.max(0, (startSec - pcm.startSec) * pcm.sampleRate);
  const endSample = Math.max(startSample, (endSec - pcm.startSec) * pcm.sampleRate);
  const mono = mixdownAndResampleLinear(pcm.channels, pcm.sampleRate, startSample, endSample, targetSampleRate);
  const wav = encodeWavPcm16Mono(mono, targetSampleRate);
  return { blob: new Blob([wav], { type: 'audio/wav' }), yol };
}
