// TipNot Aşama 0 — D4 (Gemini Notebook API) + D5 (Gemini API Ses Dökümü)
// Atılacak deneme kodu. Gizli bilgiler koda girmez; yalnız localStorage'da (jeton yalnız bellekte) tutulur
// ve dışa aktarılan JSON'a asla eklenmez.

const LS_PREFIX = 'tipnot_a0_g_';
const MAX_INLINE_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_PDF_BYTES = 200 * 1024 * 1024;   // 200 MiB (belgeden)

const DEFAULT_PROMPT = [
  'Bu bir Türkçe tıp dersi ses kaydıdır. Sesi birebir yazıya dök.',
  'Kurallar:',
  '- Her cümle veya konuşma bloğunun başına parça başına göre [mm:ss] zaman damgası koy.',
  '- Duyulmayan veya emin olunmayan yerlere [anlaşılmıyor] yaz.',
  '- Seste olmayan hiçbir kelime, cümle, açıklama veya tıbbi bilgi ekleme.',
  '- Özetleme yapma, konuşmacının cümlelerini düzeltme veya yeniden yazma.',
  '- Tıbbi terimleri söylendiği gibi yaz; yalnız düz döküm satırlarını döndür.'
].join('\n');

// ---------- DOM yardımcısı ----------
const $ = (id) => document.getElementById(id);

// ---------- Uygulama durumu ----------
const state = {
  gisLoaded: false,
  tokenClient: null,
  tokenClientKey: '',
  accessToken: '',        // Yalnız bellekte; localStorage'a ve JSON'a ASLA yazılmaz
  tokenExpiresAt: 0,
  countdownTimer: null,
  popupOpened: false,
  tokenReceived: false,
  lastSourceName: '',
  activeXhr: null,

  d4Logs: [],             // JSON dışa aktarımı için yapılandırılmış D4 olayları
  audioItems: [],         // Seçilen ses dosyaları + meta
  audioObjectUrls: [],
  segmentMap: null,       // İsteğe bağlı bolum-haritasi.json
  d5Running: false,
  d5AbortController: null,
  d5RunCounter: 0,
  d5ActiveRunId: null,
  d5Requests: [],         // Her istek için sonuç, süre, usageMetadata
  transcriptLines: [],    // { id, fileName, segStartMs, relTime, relSec, absTime, text, meaningErr, hallucination }
  knownSecrets: new Set() // Oturum boyunca girilen/alınan anahtar ve jetonlar (yalnız bellekte)
};

// ---------- Biçimlendirme ve gizlilik ----------
function nowIso() {
  return new Date().toISOString();
}

function fmtTimeClock(epochMs) {
  if (!Number.isFinite(epochMs)) return '—';
  const d = new Date(epochMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function fmtBytes(bytes) {
  if (!Number.isFinite(bytes)) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtMmSs(totalSec) {
  if (!Number.isFinite(totalSec) || totalSec < 0) return '00:00';
  const s = Math.floor(totalSec);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function setBadge(el, text, kind) {
  el.textContent = text;
  el.className = `badge badge-${kind}`;
}

function rememberSecret(val) {
  const v = String(val ?? '').trim();
  if (v.length >= 4) {
    state.knownSecrets.add(v);
  }
}

function getSecretValues() {
  rememberSecret(state.accessToken);
  rememberSecret($('d4ClientId')?.value);
  rememberSecret($('d4ProjectId')?.value);
  rememberSecret($('d5ApiKey')?.value);
  return Array.from(state.knownSecrets).sort((a, b) => b.length - a.length);
}

function redactSecrets(input) {
  let out = String(input ?? '');
  for (const secret of getSecretValues()) {
    out = out.split(secret).join('[GİZLENDİ]');
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [GİZLENDİ]');
  out = out.replace(/([?&]key=)[^&\s"']+/gi, '$1[GİZLENDİ]');
  return out;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// ---------- localStorage kalıcılığı ----------
const PERSISTED_FIELDS = [
  'd4ClientId',
  'd4ProjectId',
  'd4Scope',
  'd4ApiBase',
  'd4UploadBase',
  'd4SendProjectHeader',
  'd4NotebookTitle',
  'd4TargetNotebook',
  'd5ApiKey',
  'd5Model',
  'd5ApiBase',
  'd5FallbackSegSec',
  'd5Prompt',
  'd5QuotaRpm',
  'd5QuotaTpm',
  'd5QuotaRpd',
  'd5BusyDayMinutes',
  'd5Notes'
];

function loadSavedFields() {
  for (const id of PERSISTED_FIELDS) {
    const el = $(id);
    if (!el) continue;
    const raw = localStorage.getItem(LS_PREFIX + id);
    if (raw === null) continue;
    if (el.type === 'checkbox') {
      el.checked = raw === '1';
    } else {
      el.value = raw;
    }
  }
  if (!$('d5Prompt').value.trim()) {
    $('d5Prompt').value = DEFAULT_PROMPT;
  }
  rememberSecret($('d4ClientId')?.value);
  rememberSecret($('d5ApiKey')?.value);
}

function bindFieldPersistence() {
  for (const id of PERSISTED_FIELDS) {
    const el = $(id);
    if (!el) continue;
    const evt = el.type === 'checkbox' ? 'change' : 'input';
    el.addEventListener(evt, () => {
      const val = el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value;
      if (id === 'd4ClientId' || id === 'd5ApiKey') {
        rememberSecret(val);
      }
      localStorage.setItem(LS_PREFIX + id, val);
      if (id.startsWith('d5Quota') || id === 'd5BusyDayMinutes' || id === 'd5FallbackSegSec') {
        updateD5TotalsAndQuota();
      }
    });
  }
}

function clearLocalFields() {
  rememberSecret(state.accessToken);
  rememberSecret($('d4ClientId').value);
  rememberSecret($('d5ApiKey').value);
  for (const id of PERSISTED_FIELDS) {
    localStorage.removeItem(LS_PREFIX + id);
  }
  $('d4ClientId').value = '';
  $('d4ProjectId').value = '';
  $('d5ApiKey').value = '';
  $('d4NotebookTitle').value = '';
  $('d4TargetNotebook').value = '';
  $('d5Notes').value = '';
  $('d5Prompt').value = DEFAULT_PROMPT;
  logD4('Yerel depolama (localStorage) temizlendi.');
}

// ---------- Ortam ve GIS yükleme ----------
function isStandalonePwa() {
  const mql = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = window.navigator.standalone === true;
  return Boolean(mql || iosStandalone);
}

async function refreshStoragePersistStatus() {
  const el = $('statusPersist');
  if (!navigator.storage || typeof navigator.storage.persisted !== 'function') {
    setBadge(el, 'API yok', 'warn');
    $('btnRequestPersist').disabled = true;
    return;
  }
  try {
    const persisted = await navigator.storage.persisted();
    setBadge(el, persisted ? 'Evet (kalıcı)' : 'Hayır (geçici)', persisted ? 'ok' : 'warn');
  } catch (err) {
    setBadge(el, 'Okunamadı', 'err');
  }
}

async function requestStoragePersist() {
  const el = $('statusPersist');
  if (!navigator.storage || typeof navigator.storage.persist !== 'function') {
    setBadge(el, 'API yok', 'warn');
    return;
  }
  try {
    const granted = await navigator.storage.persist();
    setBadge(el, granted ? 'Evet (onaylandı)' : 'Reddedildi', granted ? 'ok' : 'warn');
  } catch (err) {
    setBadge(el, 'Hata', 'err');
  }
}

function loadGisScript() {
  const el = $('statusGis');
  if (window.google?.accounts?.oauth2) {
    state.gisLoaded = true;
    setBadge(el, 'Hazır', 'ok');
    return;
  }
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client';
  s.async = true;
  s.defer = true;
  s.onload = () => {
    state.gisLoaded = Boolean(window.google?.accounts?.oauth2);
    setBadge(el, state.gisLoaded ? 'Hazır' : 'Yüklendi ama oauth2 yok', state.gisLoaded ? 'ok' : 'err');
  };
  s.onerror = () => {
    state.gisLoaded = false;
    setBadge(el, 'Yüklenemedi (ağ/engel)', 'err');
  };
  document.head.appendChild(s);
}

// ---------- D4: Günlük ve GIS OAuth ----------
function logD4(message, meta = null) {
  const cleanMsg = redactSecrets(message);
  const entry = { ts: nowIso(), message: cleanMsg, ...(meta ? { meta } : {}) };
  state.d4Logs.push(entry);

  const box = $('d4ResultsLog');
  const line = `[${fmtTimeClock(Date.now())}] ${cleanMsg}`;
  if (box.textContent.startsWith('Henüz D4 işlemi')) {
    box.textContent = line;
  } else {
    box.textContent = `${line}\n${box.textContent}`;
  }
}

function updateCountdownUi() {
  const el = $('d4Countdown');
  if (!state.accessToken || !state.tokenExpiresAt) {
    el.textContent = '--:--';
    return;
  }
  const leftSec = Math.floor((state.tokenExpiresAt - Date.now()) / 1000);
  if (leftSec <= 0) {
    el.textContent = '00:00 (Süresi doldu)';
    rememberSecret(state.accessToken);
    state.accessToken = '';
    setBadge($('statusToken'), 'Süresi doldu', 'err');
    $('btnOneTapRefresh').classList.remove('hidden');
    if (state.countdownTimer) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }
    return;
  }
  el.textContent = fmtMmSs(leftSec);
}

function startCountdown(expiresInSec) {
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  state.tokenExpiresAt = Date.now() + expiresInSec * 1000;
  $('btnOneTapRefresh').classList.add('hidden');
  $('btnForceRefreshTest').disabled = false;
  $('btnSimulateExpiry').disabled = false;
  updateCountdownUi();
  state.countdownTimer = setInterval(updateCountdownUi, 1000);
}

function ensureTokenClient() {
  const clientId = $('d4ClientId').value.trim();
  const scope = $('d4Scope').value.trim();
  if (!clientId) {
    logD4('Hata: OAuth istemci kimliği boş.');
    return null;
  }
  if (!scope) {
    logD4('Hata: OAuth kapsamı boş.');
    return null;
  }
  if (!window.google?.accounts?.oauth2) {
    logD4('Hata: GIS betiği (accounts.google.com/gsi/client) henüz hazır değil.');
    return null;
  }

  const key = `${clientId}::${scope}`;
  if (state.tokenClient && state.tokenClientKey === key) {
    return state.tokenClient;
  }

  state.tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope,
    callback: (resp) => {
      if (resp.error) {
        state.tokenReceived = false;
        setBadge($('statusToken'), `Hata: ${resp.error}`, 'err');
        logD4(`OAuth hatası: ${resp.error} (${resp.error_description || ''})`, {
          type: 'oauth_error',
          error: resp.error
        });
        return;
      }
      state.accessToken = resp.access_token || '';
      rememberSecret(state.accessToken);
      state.tokenReceived = Boolean(state.accessToken);
      const expiresIn = Number(resp.expires_in) || 3600;
      setBadge($('statusToken'), state.tokenReceived ? `Evet (${expiresIn} sn)` : 'Hayır', state.tokenReceived ? 'ok' : 'err');
      if (state.tokenReceived) {
        startCountdown(expiresIn);
        logD4(`Jeton alındı. Geçerlilik: ${expiresIn} sn, kapsam: ${resp.scope || scope}`, {
          type: 'oauth_ok',
          expiresIn
        });
      }
    },
    error_callback: (err) => {
      const kind = err?.type || 'unknown';
      setBadge($('statusPopup'), `Hata (${kind})`, 'err');
      logD4(`Giriş penceresi hatası: ${kind} (${err?.message || ''})`, {
        type: 'oauth_popup_error',
        errorType: kind
      });
    }
  });
  state.tokenClientKey = key;
  return state.tokenClient;
}

// Doğrudan dokunuşa bağlı çağrılır (arada await yok — iPad PWA popup engeline takılmamak için)
function triggerGoogleLogin(promptMode) {
  const client = ensureTokenClient();
  if (!client) return;
  try {
    state.popupOpened = true;
    setBadge($('statusPopup'), 'Açıldı (istek gönderildi)', 'ok');
    client.requestAccessToken({ prompt: promptMode });
    logD4(`Google giriş/yenileme istendi (prompt="${promptMode}").`);
  } catch (err) {
    setBadge($('statusPopup'), 'Açılamadı', 'err');
    logD4(`Giriş penceresi başlatılamadı: ${err.message}`);
  }
}

function buildD4Headers(extra = {}) {
  const headers = { ...extra };
  if (state.accessToken) {
    headers.Authorization = `Bearer ${state.accessToken}`;
  }
  const projectId = $('d4ProjectId').value.trim();
  if ($('d4SendProjectHeader').checked && projectId) {
    headers['x-goog-user-project'] = projectId;
  }
  return headers;
}

function trimTrailingSlash(url) {
  return url.trim().replace(/\/+$/, '');
}

// Jeton/anahtar yalnız https://*.googleapis.com'a gider; düzenlenebilir taban adresle başka sunucuya sızmasın.
function googleApiUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`Geçersiz adres: ${url}`); }
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.googleapis.com') || u.username || u.password) {
    throw new Error(`Güvenlik: yalnız https://*.googleapis.com adreslerine istek gönderilir (${u.origin}).`);
  }
  return u.href;
}

async function runD4CorsTest() {
  const base = trimTrailingSlash($('d4ApiBase').value);
  if (!base) {
    logD4('Hata: API taban uç noktası boş.');
    return;
  }
  const url = `${base}/notebooks?pageSize=5`;
  const t0 = performance.now();
  logD4(`CORS ön testi başlıyor: GET ${url}`);
  try {
    const res = await fetch(googleApiUrl(url), {
      method: 'GET',
      headers: buildD4Headers()
    });
    const ms = Math.round(performance.now() - t0);
    const bodyText = redactSecrets(await res.text());
    const snippet = bodyText.slice(0, 400);
    logD4(
      `CORS GEÇTİ (HTTP ${res.status}, ${ms} ms). Yanıt: ${snippet}`,
      { type: 'd4_cors_test', corsPassed: true, status: res.status, durationMs: ms, ok: res.ok }
    );
  } catch (err) {
    const ms = Math.round(performance.now() - t0);
    const isLikelyCors = err instanceof TypeError;
    logD4(
      `İstek başarısız (${ms} ms) — ${isLikelyCors ? 'OLASI CORS veya AĞ ENGELİ' : 'Hata'}: ${err.message}`,
      { type: 'd4_cors_test', corsPassed: false, likelyCors: isLikelyCors, durationMs: ms, error: redactSecrets(err.message) }
    );
  }
}

async function runCreateNotebook() {
  if (!state.accessToken) {
    logD4('Hata: Önce Google ile giriş yapın (erişim jetonu yok).');
    return;
  }
  const base = trimTrailingSlash($('d4ApiBase').value);
  const title = $('d4NotebookTitle').value.trim() || `TipNot Deneme ${new Date().toLocaleTimeString('tr-TR')}`;
  const url = `${base}/notebooks`;
  const t0 = performance.now();
  logD4(`Defter oluşturuluyor: "${title}"`);
  try {
    const res = await fetch(googleApiUrl(url), {
      method: 'POST',
      headers: buildD4Headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ displayName: title })
    });
    const ms = Math.round(performance.now() - t0);
    const rawText = await res.text();
    let data = null;
    try { data = JSON.parse(rawText); } catch { /* ham metin */ }

    if (res.ok && data?.name) {
      $('d4TargetNotebook').value = data.name;
      localStorage.setItem(LS_PREFIX + 'd4TargetNotebook', data.name);
      logD4(`Defter oluşturuldu (HTTP ${res.status}, ${ms} ms): ${data.name}`, {
        type: 'd4_create_notebook', ok: true, status: res.status, durationMs: ms, notebookName: data.name
      });
    } else {
      logD4(`Defter oluşturulamadı (HTTP ${res.status}, ${ms} ms): ${redactSecrets(rawText).slice(0, 400)}`, {
        type: 'd4_create_notebook', ok: false, status: res.status, durationMs: ms
      });
    }
  } catch (err) {
    const ms = Math.round(performance.now() - t0);
    logD4(`Defter oluşturma ağ/CORS hatası (${ms} ms): ${err.message}`, {
      type: 'd4_create_notebook', ok: false, likelyCors: err instanceof TypeError, durationMs: ms
    });
  }
}

function runUploadPdf() {
  if (!state.accessToken) {
    logD4('Hata: Önce Google ile giriş yapın.');
    return;
  }
  const file = $('d4PdfFile').files?.[0];
  if (!file) {
    logD4('Hata: Önce bir PDF dosyası seçin.');
    return;
  }
  const notebookName = $('d4TargetNotebook').value.trim().replace(/^\/+/, '');
  if (!notebookName) {
    logD4('Hata: Hedef defter kaynak adı boş (ör. notebooks/...).');
    return;
  }
  if (file.size > MAX_PDF_BYTES) {
    logD4(`Uyarı: PDF boyutu (${fmtBytes(file.size)}) belgedeki 200 MiB sınırını aşıyor.`);
  }

  const uploadBase = trimTrailingSlash($('d4UploadBase').value);
  let url;
  try {
    url = googleApiUrl(`${uploadBase}/${notebookName}/sources:upload?uploadType=media&source.displayName=${encodeURIComponent(file.name)}`);
  } catch (err) {
    logD4(`Hata: ${err.message}`);
    return;
  }
  const t0 = performance.now();

  const xhr = new XMLHttpRequest();
  state.activeXhr = xhr;
  $('btnUploadPdf').disabled = true;
  $('btnAbortUpload').classList.remove('hidden');
  $('d4UploadProgress').value = 0;
  $('d4UploadProgressText').textContent = `Yükleniyor: ${file.name} (${fmtBytes(file.size)})...`;
  logD4(`PDF yükleme başladı: ${file.name} (${fmtBytes(file.size)}) → ${notebookName}`);

  xhr.upload.onprogress = (ev) => {
    if (ev.lengthComputable && ev.total > 0) {
      const pct = Math.round((ev.loaded / ev.total) * 100);
      $('d4UploadProgress').value = pct;
      $('d4UploadProgressText').textContent = `${pct}% (${fmtBytes(ev.loaded)} / ${fmtBytes(ev.total)})`;
    }
  };

  const cleanup = () => {
    state.activeXhr = null;
    $('btnUploadPdf').disabled = false;
    $('btnAbortUpload').classList.add('hidden');
  };

  xhr.onload = () => {
    cleanup();
    const ms = Math.round(performance.now() - t0);
    const rawText = xhr.responseText || '';
    let data = null;
    try { data = JSON.parse(rawText); } catch { /* ham */ }

    if (xhr.status >= 200 && xhr.status < 300) {
      $('d4UploadProgress').value = 100;
      $('d4UploadProgressText').textContent = `Tamamlandı (HTTP ${xhr.status}, ${(ms / 1000).toFixed(1)} sn).`;
      const sourceName = data?.name || data?.source?.name || '';
      if (sourceName) {
        state.lastSourceName = sourceName;
        $('btnCheckSourceState').disabled = false;
      }
      logD4(`PDF yüklendi (HTTP ${xhr.status}, ${ms} ms). Kaynak: ${sourceName || redactSecrets(rawText).slice(0, 250)}`, {
        type: 'd4_upload_pdf', ok: true, status: xhr.status, durationMs: ms, fileSizeBytes: file.size, sourceName
      });
    } else {
      $('d4UploadProgressText').textContent = `Başarısız (HTTP ${xhr.status}, ${(ms / 1000).toFixed(1)} sn).`;
      logD4(`PDF yüklenemedi (HTTP ${xhr.status}, ${ms} ms): ${redactSecrets(rawText).slice(0, 400)}`, {
        type: 'd4_upload_pdf', ok: false, status: xhr.status, durationMs: ms, fileSizeBytes: file.size
      });
    }
  };

  xhr.onerror = () => {
    cleanup();
    const ms = Math.round(performance.now() - t0);
    $('d4UploadProgressText').textContent = `Ağ veya CORS hatası (${(ms / 1000).toFixed(1)} sn).`;
    logD4(`PDF yükleme ağ/CORS hatası (${ms} ms). Tarayıcı CORS engeli olabilir.`, {
      type: 'd4_upload_pdf', ok: false, likelyCors: true, durationMs: ms, fileSizeBytes: file.size
    });
  };

  xhr.onabort = () => {
    cleanup();
    $('d4UploadProgressText').textContent = 'Yükleme kullanıcı tarafından iptal edildi.';
    logD4('PDF yükleme iptal edildi.');
  };

  xhr.open('POST', url, true);
  const headers = buildD4Headers({ 'Content-Type': 'application/pdf' });
  for (const [k, v] of Object.entries(headers)) {
    xhr.setRequestHeader(k, v);
  }
  xhr.send(file);
}

async function checkLastSourceState() {
  if (!state.lastSourceName) return;
  if (!state.accessToken) {
    logD4('Hata: Jeton yok.');
    return;
  }
  const base = trimTrailingSlash($('d4ApiBase').value);
  const url = `${base}/${state.lastSourceName.replace(/^\/+/, '')}`;
  const t0 = performance.now();
  try {
    const res = await fetch(googleApiUrl(url), { method: 'GET', headers: buildD4Headers() });
    const ms = Math.round(performance.now() - t0);
    const raw = redactSecrets(await res.text());
    logD4(`Kaynak durumu (HTTP ${res.status}, ${ms} ms): ${raw.slice(0, 400)}`, {
      type: 'd4_check_source', ok: res.ok, status: res.status, durationMs: ms
    });
  } catch (err) {
    logD4(`Kaynak durumu sorgulanamadı: ${err.message}`);
  }
}

// ---------- D5: Ses dosyaları, bölüm haritası ve döküm ----------
function parseSegmentFilename(name) {
  // Biçim: seg-<kayitId>-<sira>-<baslangicEpochMs>.<uzanti>
  const m = name.match(/^seg-(.+)-(\d+)-(\d{10,16})\.([^.]+)$/i);
  if (!m) return null;
  let epochMs = Number(m[3]);
  if (m[3].length === 10) epochMs *= 1000; // saniye verilmişse ms'ye çevir
  return {
    recordingId: m[1],
    seq: Number(m[2]),
    startEpochMs: Number.isFinite(epochMs) ? epochMs : null,
    ext: m[4].toLowerCase()
  };
}

function guessAudioMime(file) {
  if (file.type && file.type.startsWith('audio/')) return file.type;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const map = {
    m4a: 'audio/mp4',
    mp4: 'audio/mp4',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    webm: 'audio/webm',
    ogg: 'audio/ogg',
    opus: 'audio/ogg',
    aac: 'audio/aac',
    flac: 'audio/flac'
  };
  return map[ext] || 'audio/mp4';
}

function readAudioDurationSec(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    const done = (val) => {
      URL.revokeObjectURL(url);
      resolve(val);
    };
    audio.onloadedmetadata = () => {
      done(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null);
    };
    audio.onerror = () => done(null);
    audio.src = url;
  });
}

function lookupSegmentMap(fileName, parsed) {
  const sm = state.segmentMap;
  if (!sm) return null;
  const list = Array.isArray(sm) ? sm : (sm.segments || sm.parcalar || sm.items || null);
  if (Array.isArray(list)) {
    const byName = list.find((it) =>
      it?.dosya === fileName ||
      it?.fileName === fileName ||
      it?.dosyaAdi === fileName ||
      it?.name === fileName
    );
    if (byName) return byName;

    if (parsed) {
      const byRecAndSeq = list.find((it) => {
        const recId = it?.kayitId ?? it?.recordingId;
        const seq = it?.sira ?? it?.seq;
        return recId != null &&
          String(recId) === String(parsed.recordingId) &&
          String(seq) === String(parsed.seq);
      });
      if (byRecAndSeq) return byRecAndSeq;
    }
    return null;
  }
  if (typeof sm === 'object' && sm[fileName]) {
    return sm[fileName];
  }
  return null;
}

function applySegmentMapToAudioItems() {
  for (const item of state.audioItems) {
    const hit = lookupSegmentMap(item.file.name, item.parsed);
    if (!hit) continue;
    const startMs = Number(hit.startEpochMs ?? hit.baslangicEpochMs ?? hit.startMs);
    if (Number.isFinite(startMs) && startMs > 0) item.startEpochMs = startMs;
    const endMs = Number(hit.endEpochMs ?? hit.bitisEpochMs ?? hit.endMs);
    const explicitDur = Number(hit.durationSec ?? hit.sureSn ?? (hit.durationMs ? hit.durationMs / 1000 : NaN));
    if (Number.isFinite(explicitDur) && explicitDur > 0) {
      item.durationSec = explicitDur;
    } else if (
      !(Number.isFinite(item.durationSec) && item.durationSec > 0) &&
      Number.isFinite(startMs) &&
      Number.isFinite(endMs) &&
      endMs > startMs
    ) {
      item.durationSec = (endMs - startMs) / 1000;
    }
  }
  renderSelectedAudioTable();
}

function estimateRequestBytes(fileSize) {
  const base64Bytes = Math.ceil(fileSize / 3) * 4;
  const promptBytes = new Blob([$('d5Prompt').value || DEFAULT_PROMPT]).size;
  return base64Bytes + promptBytes + 512;
}

function renderSelectedAudioTable() {
  const tbody = $('d5SelectedFilesBody');
  if (!state.audioItems.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="color:var(--muted);">Henüz ses dosyası seçilmedi.</td></tr>';
    return;
  }
  const fallbackSec = Number($('d5FallbackSegSec').value) || 60;
  tbody.innerHTML = state.audioItems.map((it, idx) => {
    const recSeq = it.parsed ? `${escapeHtml(it.parsed.recordingId)} / #${it.parsed.seq}` : 'Ad eşleşmedi';
    const startStr = it.startEpochMs ? fmtTimeClock(it.startEpochMs) : 'Bilinmiyor';
    const durStr = it.durationSec ? `${it.durationSec.toFixed(1)} sn` : `~${fallbackSec} sn (varsayılan)`;
    const estBytes = estimateRequestBytes(it.file.size);
    const over = estBytes > MAX_INLINE_BYTES;
    const sizeHtml = `${fmtBytes(it.file.size)} / <strong>${fmtBytes(estBytes)}</strong>${over ? ' <span class="badge badge-err">>20 MB (gönderilmez)</span>' : ''}`;
    return `<tr>
      <td>${idx + 1}</td>
      <td>${escapeHtml(it.file.name)}</td>
      <td>${recSeq}</td>
      <td>${startStr}</td>
      <td>${durStr}</td>
      <td>${sizeHtml}</td>
    </tr>`;
  }).join('');
}

function renderAudioPlayers() {
  for (const u of state.audioObjectUrls) URL.revokeObjectURL(u);
  state.audioObjectUrls = [];
  const box = $('d5AudioPlayers');
  box.innerHTML = '';
  for (const it of state.audioItems) {
    const url = URL.createObjectURL(it.file);
    state.audioObjectUrls.push(url);
    const div = document.createElement('div');
    div.className = 'audio-item';
    const startLabel = it.startEpochMs ? ` · Başlangıç ${fmtTimeClock(it.startEpochMs)}` : '';
    div.innerHTML = `<div><strong>${escapeHtml(it.file.name)}</strong>${startLabel}</div>`;
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.preload = 'metadata';
    audio.src = url;
    div.appendChild(audio);
    box.appendChild(div);
  }
}

async function handleAudioFilesSelected(fileList) {
  const files = Array.from(fileList || []);
  state.audioItems = [];
  for (const file of files) {
    const parsed = parseSegmentFilename(file.name);
    const durationSec = await readAudioDurationSec(file);
    state.audioItems.push({
      file,
      mimeType: guessAudioMime(file),
      parsed,
      startEpochMs: parsed?.startEpochMs ?? null,
      durationSec
    });
  }
  state.audioItems.sort((a, b) => {
    if (a.startEpochMs && b.startEpochMs) return a.startEpochMs - b.startEpochMs;
    return a.file.name.localeCompare(b.file.name);
  });
  applySegmentMapToAudioItems();
  renderAudioPlayers();
}

async function handleSegmentMapSelected(file) {
  const statusEl = $('d5SegmentMapStatus');
  if (!file) {
    state.segmentMap = null;
    statusEl.textContent = 'Bölüm haritası seçilmedi (zaman dosya adından okunur).';
    return;
  }
  try {
    const text = await file.text();
    state.segmentMap = JSON.parse(text);
    statusEl.textContent = `Yüklendi: ${file.name}`;
    applySegmentMapToAudioItems();
  } catch (err) {
    state.segmentMap = null;
    statusEl.textContent = `JSON okunamadı: ${err.message}`;
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Dosya okunamadı'));
    reader.readAsDataURL(file);
  });
}

async function listGeminiModels() {
  const apiKey = $('d5ApiKey').value.trim();
  const base = trimTrailingSlash($('d5ApiBase').value);
  if (!apiKey) {
    alert('Önce Gemini API anahtarını girin.');
    return;
  }
  const btn = $('btnListModels');
  btn.disabled = true;
  btn.textContent = 'Yükleniyor...';
  try {
    const res = await fetch(googleApiUrl(`${base}/models?pageSize=100`), {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey }
    });
    const data = await res.json();
    if (!res.ok) {
      alert(`Modeller alınamadı (HTTP ${res.status}): ${redactSecrets(data?.error?.message || '')}`);
      return;
    }
    const models = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => m.name.replace(/^models\//, ''));
    const sel = $('d5ModelsSelect');
    sel.innerHTML = '<option value="">API\'den dönen bir model seçin...</option>' +
      models.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
    sel.classList.remove('hidden');
  } catch (err) {
    alert(`Model listeleme hatası: ${redactSecrets(err.message)}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Modelleri listele';
  }
}

function parseTimestampSec(tsStr) {
  const parts = tsStr.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function parseTranscriptTextToLines(rawText, item) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return lines.map((line, i) => {
    const m = line.match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.*)$/);
    const relTime = m ? `[${m[1]}]` : '[00:00]';
    const relSec = m ? parseTimestampSec(m[1]) : 0;
    const text = m ? m[2] : line;
    const absTime = (item.startEpochMs && Number.isFinite(relSec))
      ? fmtTimeClock(item.startEpochMs + relSec * 1000)
      : '—';
    return {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${i}`,
      fileName: item.file.name,
      segStartMs: item.startEpochMs,
      relTime,
      relSec: Number.isFinite(relSec) ? relSec : 0,
      absTime,
      text,
      meaningErr: false,
      hallucination: false
    };
  });
}

async function transcribeSingleItem(item, { shortTest = false, signal } = {}) {
  const apiKey = $('d5ApiKey').value.trim();
  const base = trimTrailingSlash($('d5ApiBase').value);
  const model = $('d5Model').value.trim();
  const prompt = $('d5Prompt').value.trim() || DEFAULT_PROMPT;
  const fallbackSec = Number($('d5FallbackSegSec').value) || 60;
  const durationSec = item.durationSec || fallbackSec;

  const estBytes = estimateRequestBytes(item.file.size);
  if (estBytes > MAX_INLINE_BYTES) {
    return {
      fileName: item.file.name,
      shortTest,
      durationSec,
      requestBytes: estBytes,
      latencyMs: 0,
      httpStatus: 0,
      ok: false,
      usage: null,
      error: `İstek boyutu 20 MB sınırını aşıyor (${fmtBytes(estBytes)}); gönderilmedi.`
    };
  }

  const base64Data = await fileToBase64(item.file);
  const payload = {
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: item.mimeType,
              data: base64Data
            }
          },
          { text: prompt }
        ]
      }
    ],
    generationConfig: {
      temperature: 0
    }
  };
  const bodyStr = JSON.stringify(payload);
  const bodyBytes = new Blob([bodyStr]).size;

  if (bodyBytes > MAX_INLINE_BYTES) {
    return {
      fileName: item.file.name,
      shortTest,
      durationSec,
      requestBytes: bodyBytes,
      latencyMs: 0,
      httpStatus: 0,
      ok: false,
      usage: null,
      error: `Gerçek istek gövdesi 20 MB sınırını aşıyor (${fmtBytes(bodyBytes)}); gönderilmedi.`
    };
  }

  const url = `${base}/models/${encodeURIComponent(model)}:generateContent`;
  const t0 = performance.now();
  try {
    const res = await fetch(googleApiUrl(url), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: bodyStr,
      signal
    });
    const latencyMs = Math.round(performance.now() - t0);
    const rawText = await res.text();
    let data = null;
    try { data = JSON.parse(rawText); } catch { /* ham */ }

    const usage = data?.usageMetadata ? {
      promptTokenCount: Number(data.usageMetadata.promptTokenCount) || 0,
      candidatesTokenCount: Number(data.usageMetadata.candidatesTokenCount) || 0,
      thoughtsTokenCount: Number(data.usageMetadata.thoughtsTokenCount) || 0,
      totalTokenCount: Number(data.usageMetadata.totalTokenCount) || 0
    } : null;

    if (!res.ok) {
      const errMsg = data?.error?.message || rawText.slice(0, 220);
      return {
        fileName: item.file.name,
        shortTest,
        durationSec,
        requestBytes: bodyBytes,
        latencyMs,
        httpStatus: res.status,
        ok: false,
        usage,
        error: redactSecrets(errMsg)
      };
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p.text || '').join('\n').trim();
    const parsedLines = parseTranscriptTextToLines(text, item);
    state.transcriptLines.push(...parsedLines);

    // Kesik veya boş döküm başarılı sayılırsa süresi hata oranını haksız yere düşürür.
    const finish = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || 'yanıtta aday yok';
    if (finish !== 'STOP' || !text) {
      return {
        fileName: item.file.name,
        shortTest,
        durationSec,
        requestBytes: bodyBytes,
        latencyMs,
        httpStatus: res.status,
        ok: false,
        usage,
        lineCount: parsedLines.length,
        error: `Döküm eksik veya boş (${finish}).`
      };
    }

    return {
      fileName: item.file.name,
      shortTest,
      durationSec,
      requestBytes: bodyBytes,
      latencyMs,
      httpStatus: res.status,
      ok: true,
      usage,
      lineCount: parsedLines.length,
      error: ''
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - t0);
    const aborted = err.name === 'AbortError';
    return {
      fileName: item.file.name,
      shortTest,
      durationSec,
      requestBytes: bodyBytes,
      latencyMs,
      httpStatus: 0,
      ok: false,
      usage: null,
      error: aborted ? 'Durduruldu' : `${err instanceof TypeError ? 'CORS/Ağ hatası: ' : ''}${redactSecrets(err.message)}`
    };
  }
}

async function runD5Batch(onlyFirst) {
  if (state.d5Running) return;
  if (!$('d5ApiKey').value.trim()) {
    alert('Önce Gemini API anahtarını girin.');
    return;
  }
  if (!$('d5Model').value.trim()) {
    alert('Model adı boş olamaz.');
    return;
  }
  if (!state.audioItems.length) {
    alert('Önce en az bir ses dosyası seçin.');
    return;
  }

  state.d5Running = true;
  state.d5AbortController = new AbortController();
  $('btnD5ShortTest').disabled = true;
  $('btnD5TranscribeAll').disabled = true;
  $('btnD5Stop').classList.remove('hidden');

  const targets = onlyFirst ? [state.audioItems[0]] : state.audioItems;
  state.d5RunCounter += 1;
  const runId = state.d5RunCounter;
  const runModel = $('d5Model').value.trim();
  state.d5ActiveRunId = runId;
  state.transcriptLines = [];
  renderTranscriptLines();
  updateD5TotalsAndQuota();

  try {
    for (const item of targets) {
      if (state.d5AbortController.signal.aborted) break;
      const result = await transcribeSingleItem(item, {
        shortTest: onlyFirst,
        signal: state.d5AbortController.signal
      });
      state.d5Requests.push({ ...result, runId, model: runModel });
      renderD5RequestTable();
      renderTranscriptLines();
      updateD5TotalsAndQuota();
    }
  } finally {
    state.d5Running = false;
    state.d5AbortController = null;
    $('btnD5ShortTest').disabled = false;
    $('btnD5TranscribeAll').disabled = false;
    $('btnD5Stop').classList.add('hidden');
  }
}

function renderD5RequestTable() {
  const tbody = $('d5RequestTableBody');
  if (!state.d5Requests.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="color:var(--muted);">Henüz döküm isteği gönderilmedi.</td></tr>';
    return;
  }
  tbody.innerHTML = state.d5Requests.map((r) => {
    const u = r.usage;
    const usageStr = u
      ? `${u.promptTokenCount} / ${u.candidatesTokenCount} / ${u.thoughtsTokenCount} / <strong>${u.totalTokenCount}</strong>`
      : '—';
    const statusHtml = r.ok
      ? `<span class="badge badge-ok">Tamam (${r.lineCount ?? 0} satır)</span>`
      : `<span class="badge badge-err">${escapeHtml(r.error || 'Hata')}</span>`;
    return `<tr>
      <td>${escapeHtml(r.fileName)}${r.shortTest ? ' <span class="badge badge-warn">kısa test</span>' : ''}</td>
      <td>${fmtBytes(r.requestBytes)}</td>
      <td>${r.latencyMs}</td>
      <td>${r.httpStatus || '—'}</td>
      <td>${usageStr}</td>
      <td>${statusHtml}</td>
    </tr>`;
  }).join('');
}

function getActiveD5Requests() {
  if (state.d5ActiveRunId == null) return [];
  return state.d5Requests.filter((r) => r.runId === state.d5ActiveRunId);
}

function getTranscribedMinutes() {
  const okReqs = getActiveD5Requests().filter((r) => r.ok);
  const totalSec = okReqs.reduce((acc, r) => acc + (r.durationSec || 0), 0);
  return totalSec / 60;
}

function computeQuotaReport() {
  const okReqs = getActiveD5Requests().filter((r) => r.ok);
  const totalAudioMin = getTranscribedMinutes();
  const totalTokens = okReqs.reduce((acc, r) => acc + (r.usage?.totalTokenCount || 0), 0);
  const totalPromptTokens = okReqs.reduce((acc, r) => acc + (r.usage?.promptTokenCount || 0), 0);
  const busyDayMin = Number($('d5BusyDayMinutes').value) || 80;
  const rpm = Number($('d5QuotaRpm').value) || null;
  const tpm = Number($('d5QuotaTpm').value) || null;
  const rpd = Number($('d5QuotaRpd').value) || null;

  if (!okReqs.length || totalAudioMin <= 0) {
    return { ready: false, totalAudioMin, totalTokens, busyDayMin, rpm, tpm, rpd };
  }

  const avgSegMin = totalAudioMin / okReqs.length;
  const avgTokensPerReq = totalTokens / okReqs.length;
  const tokensPerMinAudio = totalTokens / totalAudioMin;
  const estRequests = Math.ceil(busyDayMin / avgSegMin);
  const estTotalTokens = Math.round(tokensPerMinAudio * busyDayMin);
  const maxSingleReqTokens = Math.max(...okReqs.map((r) => r.usage?.totalTokenCount || 0));

  const rpdOk = rpd ? estRequests <= rpd : null;
  const minMinutesByRpm = rpm ? estRequests / rpm : null;
  const rpmOk = rpm ? (rpm >= 1 && minMinutesByRpm <= busyDayMin) : null;
  const tpmSingleOk = tpm ? maxSingleReqTokens <= tpm : null;
  const minMinutesByTpm = tpm ? estTotalTokens / tpm : null;
  const tpmRateOk = tpm ? minMinutesByTpm <= busyDayMin : null;
  const tpmOk = tpm ? (tpmSingleOk && tpmRateOk) : null;
  const fits = (rpdOk !== false) && (rpmOk !== false) && (tpmOk !== false);

  return {
    ready: true,
    okCount: okReqs.length,
    totalAudioMin,
    totalTokens,
    totalPromptTokens,
    avgSegMin,
    avgTokensPerReq,
    tokensPerMinAudio,
    busyDayMin,
    estRequests,
    estTotalTokens,
    maxSingleReqTokens,
    rpm,
    tpm,
    rpd,
    rpdOk,
    rpmOk,
    tpmSingleOk,
    tpmRateOk,
    tpmOk,
    minMinutesByRpm,
    minMinutesByTpm,
    fits
  };
}

function updateD5TotalsAndQuota() {
  const r = computeQuotaReport();
  const activeReqs = getActiveD5Requests();
  const okCount = activeReqs.filter((x) => x.ok).length;
  const historyNote = state.d5Requests.length > activeReqs.length
    ? ` (toplam geçmiş: ${state.d5Requests.length})`
    : '';
  $('d5TotalsSummary').textContent =
    `Aktif çalışma: ${activeReqs.length} istek (${okCount} başarılı)${historyNote} | ${r.totalAudioMin.toFixed(2)} dk ses | ${r.totalTokens.toLocaleString('tr-TR')} toplam jeton`;

  const verdictEl = $('d5QuotaVerdict');
  if (!r.ready) {
    verdictEl.className = 'note-box';
    verdictEl.textContent = 'Kota değerlendirmesi için en az bir başarılı döküm isteği çalıştırın ve yukarıdaki RPM / TPM / RPD sınırlarını girin.';
    updateErrorCounters();
    return;
  }

  const lines = [
    `Ölçülen ortalama: parça başına ${r.avgSegMin.toFixed(2)} dk, ${Math.round(r.avgTokensPerReq).toLocaleString('tr-TR')} jeton (ses dakikası başına ~${Math.round(r.tokensPerMinAudio).toLocaleString('tr-TR')} jeton).`,
    `${r.busyDayMin} dk yoğun gün tahmini: ~${r.estRequests} istek, ~${r.estTotalTokens.toLocaleString('tr-TR')} toplam jeton.`
  ];

  if (!r.rpm && !r.tpm && !r.rpd) {
    verdictEl.className = 'note-box warn-note';
    lines.push('RPM / TPM / RPD sınırları henüz girilmedi (doğrulanmadı); AI Studio panelinden girerek sığma kontrolünü tamamlayın.');
  } else {
    if (r.rpd) {
      lines.push(`RPD (${r.rpd}): ${r.estRequests} istek → ${r.rpdOk ? 'SIĞAR' : 'SIĞMAZ (günlük sınır aşılır)'}.`);
    }
    if (r.rpm) {
      lines.push(`RPM (${r.rpm}): en az ~${r.minMinutesByRpm.toFixed(1)} dk sürer → ${r.rpmOk ? 'SIĞAR' : 'SIĞMAZ (dakikalık istek hızı yetersiz)'}.`);
    }
    if (r.tpm) {
      lines.push(`TPM (${r.tpm.toLocaleString('tr-TR')}): en büyük tek istek ${r.maxSingleReqTokens.toLocaleString('tr-TR')} jeton (${r.tpmSingleOk ? 'sınır içi' : 'AŞAR'}); tüm gün için en az ~${r.minMinutesByTpm.toFixed(1)} dk pencere gerekir → ${r.tpmOk ? 'SIĞAR' : 'SIĞMAZ (dakikalık jeton hızı yetersiz)'}.`);
    }
    verdictEl.className = r.fits ? 'note-box' : 'note-box warn-note';
    lines.push(`Genel sonuç: ${r.fits ? 'Girilen sınırlara SIĞAR görünüyor.' : 'Girilen sınırlara SIĞMIYOR.'}`);
  }

  verdictEl.textContent = lines.join('\n');
  verdictEl.style.whiteSpace = 'pre-line';
  updateErrorCounters();
}

// ---------- Döküm satırları ve hata işaretleme ----------
function updateErrorCounters() {
  const total = state.transcriptLines.length;
  const meaning = state.transcriptLines.filter((l) => l.meaningErr).length;
  const halluc = state.transcriptLines.filter((l) => l.hallucination).length;
  const totalMin = getTranscribedMinutes();
  const per2Min = totalMin > 0 ? meaning / (totalMin / 2) : 0;

  $('cntTotalLines').textContent = String(total);
  setBadge($('cntMeaningError'), String(meaning), meaning === 0 ? 'ok' : 'warn');
  setBadge($('cntMeaningPer2Min'), per2Min.toFixed(2), per2Min <= 2 ? 'ok' : 'err');
  setBadge($('cntHallucination'), String(halluc), halluc === 0 ? 'ok' : 'err');
}

function syncRawTextareaFromLines() {
  $('d5RawEditableText').value = state.transcriptLines
    .map((l) => `${l.relTime} ${l.text}`)
    .join('\n');
}

function renderTranscriptLines() {
  const container = $('d5TranscriptLines');
  if (!state.transcriptLines.length) {
    container.innerHTML = '<div style="color:var(--muted);font-size:0.88rem;">Henüz döküm satırı yok.</div>';
    syncRawTextareaFromLines();
    updateErrorCounters();
    return;
  }

  container.innerHTML = '';
  for (const line of state.transcriptLines) {
    const row = document.createElement('div');
    row.className = 't-row' +
      (line.meaningErr ? ' has-meaning-err' : '') +
      (line.hallucination ? ' has-hallucination' : '');

    const head = document.createElement('div');
    head.className = 't-head';

    const timeSpan = document.createElement('span');
    timeSpan.className = 't-time';
    timeSpan.textContent = `${line.fileName} · ${line.relTime} → ${line.absTime}`;

    const tags = document.createElement('div');
    tags.className = 't-tags';

    const btnMeaning = document.createElement('button');
    btnMeaning.type = 'button';
    btnMeaning.className = `tag-btn${line.meaningErr ? ' active-meaning' : ''}`;
    btnMeaning.textContent = 'Anlam bozan hata';
    btnMeaning.addEventListener('click', (e) => {
      e.stopPropagation();
      line.meaningErr = !line.meaningErr;
      renderTranscriptLines();
    });

    const btnHalluc = document.createElement('button');
    btnHalluc.type = 'button';
    btnHalluc.className = `tag-btn${line.hallucination ? ' active-hallucination' : ''}`;
    btnHalluc.textContent = 'Uydurma';
    btnHalluc.addEventListener('click', (e) => {
      e.stopPropagation();
      line.hallucination = !line.hallucination;
      renderTranscriptLines();
    });

    // Satır başlığına dokununca hızlı işaretleme: anlam bozan hatayı aç/kapat
    head.addEventListener('click', () => {
      line.meaningErr = !line.meaningErr;
      renderTranscriptLines();
    });

    tags.append(btnMeaning, btnHalluc);
    head.append(timeSpan, tags);

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 't-input';
    input.value = line.text;
    input.addEventListener('input', () => {
      line.text = input.value;
      syncRawTextareaFromLines();
    });

    row.append(head, input);
    container.appendChild(row);
  }

  syncRawTextareaFromLines();
  updateErrorCounters();
}

function applyRawTextChanges() {
  const rawLines = $('d5RawEditableText').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const updated = rawLines.map((raw, idx) => {
    const prev = state.transcriptLines[idx];
    const m = raw.match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.*)$/);
    const relTime = m ? `[${m[1]}]` : (prev?.relTime || '[00:00]');
    const relSec = m ? (parseTimestampSec(m[1]) ?? 0) : (prev?.relSec || 0);
    const text = m ? m[2] : raw;
    const segStartMs = prev?.segStartMs ?? null;
    const absTime = (segStartMs && Number.isFinite(relSec))
      ? fmtTimeClock(segStartMs + relSec * 1000)
      : (prev?.absTime || '—');
    return {
      id: prev?.id || `raw_${Date.now()}_${idx}`,
      fileName: prev?.fileName || 'elle-duzenlendi',
      segStartMs,
      relTime,
      relSec,
      absTime,
      text,
      meaningErr: prev?.meaningErr || false,
      hallucination: prev?.hallucination || false
    };
  });
  state.transcriptLines = updated;
  renderTranscriptLines();
}

// ---------- JSON dışa aktar / paylaş (anahtar ve jeton ASLA dahil değil) ----------
function buildExportPayload() {
  const quota = computeQuotaReport();
  const meaningCount = state.transcriptLines.filter((l) => l.meaningErr).length;
  const hallucCount = state.transcriptLines.filter((l) => l.hallucination).length;
  const totalMin = getTranscribedMinutes();

  const payload = {
    schemaVersion: 1,
    exportedAt: nowIso(),
    environment: {
      userAgent: navigator.userAgent,
      standalonePwa: isStandalonePwa(),
      gisLoaded: state.gisLoaded,
      storagePersistStatus: $('statusPersist').textContent
    },
    d4NotebookApi: {
      scope: $('d4Scope').value.trim(),
      apiBase: $('d4ApiBase').value.trim(),
      uploadBase: $('d4UploadBase').value.trim(),
      sendProjectHeader: $('d4SendProjectHeader').checked,
      oauthClientConfigured: Boolean($('d4ClientId').value.trim()),
      projectConfigured: Boolean($('d4ProjectId').value.trim()),
      popupOpened: state.popupOpened,
      tokenReceived: state.tokenReceived,
      events: state.d4Logs
    },
    d5Transcription: {
      model: $('d5Model').value.trim(),
      apiBase: $('d5ApiBase').value.trim(),
      apiKeyConfigured: Boolean($('d5ApiKey').value.trim()),
      fallbackSegSec: Number($('d5FallbackSegSec').value) || 60,
      audioFiles: state.audioItems.map((it) => ({
        name: it.file.name,
        sizeBytes: it.file.size,
        mimeType: it.mimeType,
        durationSec: it.durationSec,
        startEpochMs: it.startEpochMs
      })),
      requests: state.d5Requests,
      quota,
      qualityReview: {
        totalLines: state.transcriptLines.length,
        meaningErrorCount: meaningCount,
        meaningErrorPer2Min: totalMin > 0 ? Number((meaningCount / (totalMin / 2)).toFixed(2)) : 0,
        hallucinationCount: hallucCount,
        maxDriftSec: $('d5MaxDriftSec').value ? Number($('d5MaxDriftSec').value) : null
      },
      transcriptLines: $('chkIncludeTranscript').checked ? state.transcriptLines : []
    },
    notes: redactSecrets($('d5Notes').value.trim())
  };

  // Son güvenlik katmanı: tüm serileştirilmiş JSON üzerinde gizli bilgi maskelemesi
  const jsonText = redactSecrets(JSON.stringify(payload, null, 2));
  $('jsonPreview').textContent = jsonText;
  return jsonText;
}

function downloadResultsJson() {
  const jsonText = buildExportPayload();
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  a.href = url;
  a.download = `tipnot-asama0-google-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // hemen iptal edilirse iOS indirmeyi kaçırabilir
  $('jsonExportStatus').textContent = `JSON indirildi (${fmtBytes(blob.size)}). Anahtar ve jeton hariç tutuldu.`;
}

async function shareResultsJson() {
  const jsonText = buildExportPayload();
  const statusEl = $('jsonExportStatus');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `tipnot-asama0-google-${stamp}.json`;

  try {
    const file = new File([jsonText], fileName, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ title: 'TipNot Aşama 0 D4+D5 Sonuçları', files: [file] });
      statusEl.textContent = 'JSON dosyası paylaşıldı.';
      return;
    }
    if (navigator.share) {
      await navigator.share({ title: 'TipNot Aşama 0 D4+D5 Sonuçları', text: jsonText });
      statusEl.textContent = 'JSON metni paylaşıldı.';
      return;
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      statusEl.textContent = 'Paylaşım iptal edildi.';
      return;
    }
  }

  try {
    await navigator.clipboard.writeText(jsonText);
    statusEl.textContent = 'Paylaşım API yok/başarısız; JSON panoya kopyalandı.';
  } catch {
    statusEl.textContent = 'Panoya kopyalanamadı; aşağıdaki JSON ön izlemesinden kopyalayabilirsiniz.';
  }
}

// ---------- Başlatma ----------
function init() {
  loadSavedFields();
  bindFieldPersistence();

  const standalone = isStandalonePwa();
  setBadge($('statusStandalone'), standalone ? 'Evet (PWA standalone)' : 'Hayır (tarayıcı sekmesi)', standalone ? 'ok' : 'warn');
  refreshStoragePersistStatus();
  loadGisScript();

  $('btnClearLocal').addEventListener('click', clearLocalFields);
  $('btnRequestPersist').addEventListener('click', requestStoragePersist);

  // D4 olayları (Google giriş/yenileme doğrudan click'e bağlı)
  $('btnGoogleLogin').addEventListener('click', () => triggerGoogleLogin('consent'));
  $('btnOneTapRefresh').addEventListener('click', () => triggerGoogleLogin(''));
  $('btnForceRefreshTest').addEventListener('click', () => triggerGoogleLogin(''));
  $('btnSimulateExpiry').addEventListener('click', () => {
    state.tokenExpiresAt = Date.now() - 1000;
    updateCountdownUi();
    logD4('Jeton süre bitişi simüle edildi. "Tek dokunuşla yenile" düğmesini deneyin.');
  });

  $('btnD4CorsTest').addEventListener('click', runD4CorsTest);
  $('btnCreateNotebook').addEventListener('click', runCreateNotebook);
  $('d4PdfFile').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    $('d4PdfFileInfo').textContent = f
      ? `Seçili: ${f.name} (${fmtBytes(f.size)})${f.size > MAX_PDF_BYTES ? ' — 200 MiB sınırını aşıyor!' : ''}`
      : 'Henüz dosya seçilmedi.';
  });
  $('btnUploadPdf').addEventListener('click', runUploadPdf);
  $('btnAbortUpload').addEventListener('click', () => {
    if (state.activeXhr) state.activeXhr.abort();
  });
  $('btnCheckSourceState').addEventListener('click', checkLastSourceState);

  // D5 olayları
  $('btnToggleApiKey').addEventListener('click', () => {
    const inp = $('d5ApiKey');
    const hidden = inp.type === 'password';
    inp.type = hidden ? 'text' : 'password';
    $('btnToggleApiKey').textContent = hidden ? 'Gizle' : 'Göster';
  });

  document.querySelectorAll('[data-model-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.getAttribute('data-model-preset');
      $('d5Model').value = m;
      localStorage.setItem(LS_PREFIX + 'd5Model', m);
    });
  });

  $('btnListModels').addEventListener('click', listGeminiModels);
  $('d5ModelsSelect').addEventListener('change', (e) => {
    if (!e.target.value) return;
    $('d5Model').value = e.target.value;
    localStorage.setItem(LS_PREFIX + 'd5Model', e.target.value);
  });

  $('d5AudioFiles').addEventListener('change', (e) => handleAudioFilesSelected(e.target.files));
  $('d5SegmentMapFile').addEventListener('change', (e) => handleSegmentMapSelected(e.target.files?.[0] || null));
  $('btnD5ShortTest').addEventListener('click', () => runD5Batch(true));
  $('btnD5TranscribeAll').addEventListener('click', () => runD5Batch(false));
  $('btnD5Stop').addEventListener('click', () => {
    if (state.d5AbortController) state.d5AbortController.abort();
  });
  $('btnSyncRawText').addEventListener('click', applyRawTextChanges);

  // Dışa aktar
  $('btnDownloadJson').addEventListener('click', downloadResultsJson);
  $('btnShareJson').addEventListener('click', shareResultsJson);
}

init();
