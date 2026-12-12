// Ses Notları (.m4a) okuyucu: dosyanın tamamını çözmeden
// - kayıt başlangıç saatini (mvhd creation_time) okur,
// - yalnız istenen zaman aralığındaki AAC karelerini çıkarır.
// Kütüphane yok. Dosya Blob.slice ile parça parça okunur.

const MP4_EPOCH_OFFSET_SEC = 2082844800; // 1904-01-01 → 1970-01-01
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'udta', 'wave']);

async function readRange(blob, start, len) {
  const end = Math.min(blob.size, start + len);
  if (end <= start) return new Uint8Array(0);
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

function u32(b, o) {
  return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
}
function u64(b, o) {
  return u32(b, o) * 4294967296 + u32(b, o + 4);
}
function i32(b, o) {
  return u32(b, o) | 0;
}
function u16(b, o) {
  return (b[o] << 8) | b[o + 1];
}
function fourcc(b, o) {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

// Bellekteki kutu listesini gez: [{type, start (içerik), end}]
function listBoxes(b, start, end) {
  const out = [];
  let o = start;
  while (o + 8 <= end) {
    let size = u32(b, o);
    const type = fourcc(b, o + 4);
    let hdr = 8;
    if (size === 1) {
      size = u64(b, o + 8);
      hdr = 16;
    } else if (size === 0) {
      size = end - o;
    }
    if (size < hdr || o + size > end) break;
    out.push({ type, start: o + hdr, end: o + size });
    o += size;
  }
  return out;
}

function findChild(b, box, type) {
  return listBoxes(b, box.start, box.end).find((x) => x.type === type) || null;
}

function findPath(b, box, path) {
  let cur = box;
  for (const t of path) {
    cur = cur && findChild(b, cur, t);
    if (!cur) return null;
  }
  return cur;
}

// Dosyanın üst düzey kutularını yalnız başlıklarını okuyarak tara, moov'u bul.
async function findTopLevelMoov(blob) {
  let o = 0;
  let sawFtyp = false;
  for (let guard = 0; guard < 1000 && o + 8 <= blob.size; guard++) {
    const h = await readRange(blob, o, 16);
    if (h.length < 8) break;
    let size = u32(h, 0);
    const type = fourcc(h, 4);
    let hdr = 8;
    if (size === 1) {
      size = u64(h, 8);
      hdr = 16;
    } else if (size === 0) {
      size = blob.size - o;
    }
    if (guard === 0) sawFtyp = type === 'ftyp';
    if (size < hdr) break;
    if (type === 'moov') {
      if (size > 64 * 1024 * 1024) throw new Error('moov kutusu beklenmedik kadar büyük');
      const body = await readRange(blob, o, size);
      return { bytes: body, box: { type, start: hdr, end: body.length } };
    }
    o += size;
  }
  if (!sawFtyp) return null; // MP4 değil
  throw new Error('m4a dosyasında moov kutusu bulunamadı (kayıt yarım kalmış olabilir)');
}

function parseTimes(b, box) {
  const ver = b[box.start];
  const p = box.start + 4;
  if (ver === 1) {
    return { creation: u64(b, p), timescale: u32(b, p + 16), duration: u64(b, p + 20) };
  }
  return { creation: u32(b, p), timescale: u32(b, p + 8), duration: u32(b, p + 12) };
}

// esds içindeki AudioSpecificConfig (ASC) ve nesne türü
function parseEsds(b, box) {
  let o = box.start + 4;
  const end = box.end;
  const readLen = () => {
    let len = 0;
    for (let i = 0; i < 4 && o < end; i++) {
      const c = b[o++];
      len = (len << 7) | (c & 0x7f);
      if (!(c & 0x80)) break;
    }
    return len;
  };
  let objectType = 0;
  while (o < end) {
    const tag = b[o++];
    const len = readLen();
    if (tag === 0x03) {
      o += 2;
      const flags = b[o++];
      if (flags & 0x80) o += 2;
      if (flags & 0x40) o += 1 + b[o];
      if (flags & 0x20) o += 2;
      continue; // alt tanımlayıcılara gir
    }
    if (tag === 0x04) {
      objectType = b[o];
      o += 13;
      continue;
    }
    if (tag === 0x05) {
      return { objectType, asc: b.slice(o, o + len) };
    }
    o += len;
  }
  return { objectType, asc: null };
}

// ASC: AOT (5 bit), örnekleme indeksi (4), kanal (4)
const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
export function parseAsc(asc) {
  if (!asc || asc.length < 2) return null;
  const aot = asc[0] >> 3;
  const sfi = ((asc[0] & 7) << 1) | (asc[1] >> 7);
  const chan = (asc[1] >> 3) & 0xf;
  return { aot, sfi, chan, sampleRate: SAMPLE_RATES[sfi] || 0 };
}

function parseSampleEntry(b, stsd) {
  const first = listBoxes(b, stsd.start + 8, stsd.end)[0];
  if (!first) return null;
  const s = first.start;
  const ver = u16(b, s + 8);
  const channels = u16(b, s + 16);
  const sampleRate = u32(b, s + 24) / 65536;
  let childStart = s + 28;
  if (ver === 1) childStart += 16;
  else if (ver === 2) childStart += 36;
  const entry = { codec: first.type, channels, sampleRate, asc: null, objectType: 0 };
  const walk = (start, end) => {
    for (const c of listBoxes(b, start, end)) {
      if (c.type === 'esds') Object.assign(entry, parseEsds(b, c));
      else if (c.type === 'wave') walk(c.start, c.end);
    }
  };
  walk(childStart, first.end);
  return entry;
}

function parseSampleTable(b, stbl) {
  const stts = findChild(b, stbl, 'stts');
  const stsc = findChild(b, stbl, 'stsc');
  const stsz = findChild(b, stbl, 'stsz');
  const stco = findChild(b, stbl, 'stco');
  const co64 = findChild(b, stbl, 'co64');
  if (!stts || !stsc || !stsz || !(stco || co64)) throw new Error('m4a örnek tablosu eksik');

  const fixedSize = u32(b, stsz.start + 4);
  const count = u32(b, stsz.start + 8);
  const sizes = new Uint32Array(count);
  for (let i = 0; i < count; i++) sizes[i] = fixedSize || u32(b, stsz.start + 12 + i * 4);

  const dts = new Float64Array(count + 1);
  {
    const n = u32(b, stts.start + 4);
    let k = 0;
    let t = 0;
    for (let e = 0; e < n; e++) {
      const cnt = u32(b, stts.start + 8 + e * 8);
      const delta = u32(b, stts.start + 12 + e * 8);
      for (let j = 0; j < cnt && k < count; j++) {
        dts[k++] = t;
        t += delta;
      }
    }
    for (; k <= count; k++) dts[k] = t;
  }

  const chunkOffsets = [];
  if (co64) {
    const n = u32(b, co64.start + 4);
    for (let i = 0; i < n; i++) chunkOffsets.push(u64(b, co64.start + 8 + i * 8));
  } else {
    const n = u32(b, stco.start + 4);
    for (let i = 0; i < n; i++) chunkOffsets.push(u32(b, stco.start + 8 + i * 4));
  }

  const offsets = new Float64Array(count);
  const runs = [];
  const nr = u32(b, stsc.start + 4);
  for (let r = 0; r < nr; r++) {
    runs.push({ first: u32(b, stsc.start + 8 + r * 12), per: u32(b, stsc.start + 12 + r * 12) });
  }
  let si = 0;
  for (let c = 0; c < chunkOffsets.length && si < count; c++) {
    let per = 0;
    for (const r of runs) if (r.first <= c + 1) per = r.per;
    let off = chunkOffsets[c];
    for (let j = 0; j < per && si < count; j++) {
      offsets[si] = off;
      off += sizes[si];
      si++;
    }
  }
  if (si < count) throw new Error('m4a parça tablosu tutarsız');
  return { count, sizes, offsets, dts };
}

function parseEditMediaTime(b, trak) {
  const elst = findPath(b, trak, ['edts', 'elst']);
  if (!elst) return 0;
  const ver = b[elst.start];
  const n = u32(b, elst.start + 4);
  let o = elst.start + 8;
  for (let i = 0; i < n; i++) {
    const mediaTime = ver === 1 ? u64(b, o + 8) : i32(b, o + 4);
    o += ver === 1 ? 20 : 12;
    if (mediaTime >= 0 && mediaTime < 2 ** 52) return mediaTime;
  }
  return 0;
}

// Ana giriş: dosya MP4/m4a değilse null döner.
export async function parseM4aFile(blob) {
  const moov = await findTopLevelMoov(blob);
  if (!moov) return null;
  const b = moov.bytes;
  const mvhd = findChild(b, moov.box, 'mvhd');
  const movie = mvhd ? parseTimes(b, mvhd) : null;

  let track = null;
  for (const trak of listBoxes(b, moov.box.start, moov.box.end).filter((x) => x.type === 'trak')) {
    const hdlr = findPath(b, trak, ['mdia', 'hdlr']);
    if (!hdlr || fourcc(b, hdlr.start + 8) !== 'soun') continue;
    const mdhd = findPath(b, trak, ['mdia', 'mdhd']);
    const stbl = findPath(b, trak, ['mdia', 'minf', 'stbl']);
    const stsd = stbl && findChild(b, stbl, 'stsd');
    if (!mdhd || !stbl || !stsd) continue;
    const times = parseTimes(b, mdhd);
    const entry = parseSampleEntry(b, stsd);
    track = {
      timescale: times.timescale,
      mediaTime: parseEditMediaTime(b, trak),
      creation: times.creation,
      ...entry,
      table: parseSampleTable(b, stbl),
    };
    break;
  }
  if (!track) throw new Error('m4a dosyasında ses izi yok');

  const asc = parseAsc(track.asc);
  const ts = track.timescale;
  const lastDts = track.table.dts[track.table.count];
  const durationSec = Math.max(0, (lastDts - track.mediaTime) / ts);

  const rawCreation = (movie && movie.creation) || track.creation || 0;
  let creationEpochMs = null;
  if (rawCreation > MP4_EPOCH_OFFSET_SEC) {
    const ms = (rawCreation - MP4_EPOCH_OFFSET_SEC) * 1000;
    // 2015 öncesi veya yarından sonrası: güvenilmez say
    if (ms > Date.UTC(2015, 0, 1) && ms < Date.now() + 86400000) creationEpochMs = ms;
  }

  return {
    codec: track.codec, // 'mp4a' veya 'alac'
    isAac: track.codec === 'mp4a' && track.objectType === 0x40 && !!asc && asc.aot >= 1 && asc.aot <= 4,
    asc: track.asc,
    ascInfo: asc,
    channels: (asc && asc.chan) || track.channels,
    sampleRate: (asc && asc.sampleRate) || track.sampleRate || ts,
    timescale: ts,
    mediaTime: track.mediaTime,
    durationSec,
    creationEpochMs,
    table: track.table,
  };
}

// [startSec, endSec] aralığındaki kareleri dosyadan oku (öncesine 2 ısınma karesi ekler).
export async function readFramesForWindow(blob, info, startSec, endSec) {
  const { table, timescale, mediaTime } = info;
  const tOf = (i) => (table.dts[i] - mediaTime) / timescale;
  let lo = 0;
  let hi = table.count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tOf(mid + 1) <= startSec) lo = mid + 1;
    else hi = mid;
  }
  const i0 = Math.max(0, lo - 2);
  let i1 = lo;
  while (i1 < table.count && tOf(i1) < endSec) i1++;
  if (i1 <= i0) return { frames: [], firstTimeSec: startSec };

  const byteStart = table.offsets[i0];
  const byteEnd = table.offsets[i1 - 1] + table.sizes[i1 - 1];
  const contiguous = byteEnd - byteStart < 256 * 1024 * 1024;
  const region = contiguous ? await readRange(blob, byteStart, byteEnd - byteStart) : null;

  const frames = [];
  for (let i = i0; i < i1; i++) {
    const rel = table.offsets[i] - byteStart;
    const data =
      region && rel >= 0 && rel + table.sizes[i] <= region.length
        ? region.subarray(rel, rel + table.sizes[i])
        : await readRange(blob, table.offsets[i], table.sizes[i]);
    frames.push({ data, timeSec: tOf(i), durSec: tOf(i + 1) - tOf(i) });
  }
  return { frames, firstTimeSec: tOf(i0) };
}

// AAC karelerini ADTS akışına sar (decodeAudioData için).
export function framesToAdts(frames, ascInfo) {
  if (!ascInfo || ascInfo.aot < 1 || ascInfo.aot > 4 || ascInfo.sfi > 12) {
    throw new Error('Bu AAC türü ADTS ile sarılamıyor');
  }
  let total = 0;
  for (const f of frames) total += 7 + f.data.length;
  const out = new Uint8Array(total);
  let o = 0;
  const profile = ascInfo.aot - 1;
  const chan = ascInfo.chan;
  for (const f of frames) {
    const len = 7 + f.data.length;
    out[o] = 0xff;
    out[o + 1] = 0xf1;
    out[o + 2] = (profile << 6) | (ascInfo.sfi << 2) | ((chan >> 2) & 1);
    out[o + 3] = ((chan & 3) << 6) | ((len >> 11) & 3);
    out[o + 4] = (len >> 3) & 0xff;
    out[o + 5] = ((len & 7) << 5) | 0x1f;
    out[o + 6] = 0xfc;
    out.set(f.data, o + 7);
    o += len;
  }
  return out;
}
