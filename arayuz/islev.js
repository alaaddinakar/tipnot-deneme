// TipNot arayüz taslağı: gerçek işlevler (çizim, silgi, kement, nesneler, belgeler, menüler, ses, zamanlayıcı).
// app.js'ten sonra yüklenir; oradaki genel değişkenleri (svg, MENU, PALET, arac, menuAc, menuKapat...) kullanır.

// ---------- Yardımcılar ----------
const $ = (s, k = document) => k.querySelector(s);
const $$ = (s, k = document) => [...k.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 10);
const kopya = o => JSON.parse(JSON.stringify(o));
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function bildir(metin) {
  toast.textContent = metin;
  kapali();
}

// Basit diyalog: { baslik, mesaj, girdi, butonlar:[{ad, deger, tehlike}] } → Promise<{deger, metin}>
function diyalog({ baslik, mesaj = '', girdi = null, butonlar = [{ ad: 'Tamam', deger: true }], icerik = '' }) {
  return new Promise(coz => {
    const d = document.createElement('div');
    d.className = 'dlg-arka';
    d.innerHTML = `<div class="dlg" role="dialog" aria-modal="true" aria-label="${esc(baslik)}">
      <div class="dlg-baslik">${esc(baslik)}</div>
      ${mesaj ? `<div class="dlg-mesaj">${mesaj}</div>` : ''}
      ${icerik}
      ${girdi !== null ? `<input class="dlg-girdi" value="${esc(girdi)}">` : ''}
      <div class="dlg-butonlar">${butonlar.map((b, i) => `<button data-dlg="${i}" class="${b.tehlike ? 'danger' : ''}${b.ana ? ' ana' : ''}">${esc(b.ad)}</button>`).join('')}</div>
    </div>`;
    document.body.appendChild(d);
    const inp = $('.dlg-girdi', d);
    if (inp) { inp.focus(); inp.select(); }
    const bitir = deger => { d.remove(); coz({ deger, metin: inp ? inp.value : '', kutu: d }); };
    d.addEventListener('click', e => {
      const b = e.target.closest('[data-dlg]');
      if (b) bitir(butonlar[+b.dataset.dlg].deger);
      else if (e.target === d) bitir(null);
    });
    d.addEventListener('keydown', e => {
      if (e.key === 'Enter' && inp) bitir(butonlar[butonlar.length - 1].deger);
      if (e.key === 'Escape') { e.stopPropagation(); bitir(null); }
    });
    d.diyalogKutu = d;
    diyalog.son = d;
  });
}
const onayla = (baslik, mesaj, ad = 'Sil') =>
  diyalog({ baslik, mesaj, butonlar: [{ ad: 'Vazgeç', deger: false }, { ad, deger: true, tehlike: true }] }).then(r => r.deger === true);

function dosyaSec(accept, capture) {
  return new Promise(coz => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = !capture;
    if (capture) i.setAttribute('capture', 'environment');
    i.hidden = true;
    document.body.appendChild(i);
    i.onchange = () => { coz([...i.files]); i.remove(); };
    i.click();
  });
}
const dosyaOku = f => new Promise((coz, red) => { const r = new FileReader(); r.onload = () => coz(r.result); r.onerror = red; r.readAsDataURL(f); });

function indir(ad, veri) {
  const a = document.createElement('a');
  a.href = veri instanceof Blob ? URL.createObjectURL(veri) : veri;
  a.download = ad;
  document.body.appendChild(a); a.click(); a.remove();
}

// ---------- Belge verisi ----------
const SAKLA = 'tipnot.belgeler';
const BASLIKLAR = ['Meme anatomisi', 'Lenf drenajı', 'Klinik muayene', 'Görüntüleme bulguları', 'Evreleme ve takip'];
const VARS_ORAN = 210 / 297;
const yeniSayfa = (tip = 'cizgili', baslik = 'Yeni sayfa', ek = {}) => ({ id: uid(), tip, baslik, fav: false, rot: 0, anahat: false, cizgiler: [], nesneler: [], ...ek });
const oranOf = s => s.oran || VARS_ORAN;
const donOlc = s => s.rot % 180 ? Math.min(oranOf(s), 1 / oranOf(s)) : 1;

// ---------- Sayfa görselleri (içe aktarılan PDF/PPTX/DOCX sayfaları) IndexedDB'de ----------
let gorselDb;
function gdb() {
  if (!gorselDb) gorselDb = new Promise((coz, red) => {
    const r = indexedDB.open('tipnot-gorsel', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('g');
    r.onsuccess = () => coz(r.result); r.onerror = () => red(r.error);
  });
  return gorselDb;
}
async function gorselYaz(id, blob) { const d = await gdb(); return new Promise((c, r) => { const t = d.transaction('g', 'readwrite'); t.objectStore('g').put(blob, id); t.oncomplete = c; t.onerror = () => r(t.error); }); }
const gorselUrl = new Map();
async function gorselAl(id) {
  if (gorselUrl.has(id)) return gorselUrl.get(id);
  const d = await gdb();
  const blob = await new Promise(c => { const r = d.transaction('g').objectStore('g').get(id); r.onsuccess = () => c(r.result); r.onerror = () => c(null); });
  const url = blob ? URL.createObjectURL(blob) : '';
  gorselUrl.set(id, url);
  return url;
}
// İçe aktarılan her dosya tek biçimde (PDF) saklanır: IndexedDB 'g' deposunda 'pdf:<id>' anahtarıyla.
async function blobAl(id) { const d = await gdb(); return new Promise(c => { const r = d.transaction('g').objectStore('g').get(id); r.onsuccess = () => c(r.result || null); r.onerror = () => c(null); }); }
const pdfBelgeler = new Map(), pdfUrl = new Map();
function pdfBelge(kaynak) {
  if (!pdfBelgeler.has(kaynak)) pdfBelgeler.set(kaynak, blobAl('pdf:' + kaynak).then(b => { if (!b) throw new Error('PDF bulunamadı'); return TipNotIceAktar.pdfAc(b); }).catch(e => { pdfBelgeler.delete(kaynak); throw e; }));
  return pdfBelgeler.get(kaynak);
}
let pdfKuyruk = Promise.resolve();
function pdfGorsel(kaynak, sn, genislik) {
  const k = `${kaynak}:${sn}:${genislik}`;
  if (!pdfUrl.has(k)) {
    const is = pdfKuyruk.then(async () => {
      const c = await TipNotIceAktar.pdfSayfaCiz(await pdfBelge(kaynak), sn, genislik);
      const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .9));
      c.width = c.height = 0;
      return URL.createObjectURL(b);
    });
    pdfKuyruk = is.catch(() => {});
    pdfUrl.set(k, is.catch(e => { console.warn(e); pdfUrl.delete(k); return ''; }));
  }
  return pdfUrl.get(k);
}
const pdfGozlemci = new IntersectionObserver(es => es.forEach(async e => {
  if (!e.isIntersecting) return;
  const im = e.target; pdfGozlemci.unobserve(im);
  const url = await pdfGorsel(im.dataset.pdf, +im.dataset.sn, +(im.dataset.gen || 1600));
  if (url) im.src = url;
}), { rootMargin: '800px' });
function gorselleriYukle(kok = document) {
  $$('img[data-gorsel]', kok).forEach(async im => { if (!im.src) im.src = await gorselAl(im.dataset.gorsel); });
  $$('img[data-pdf]', kok).forEach(im => { if (!im.src) pdfGozlemci.observe(im); });
}
const sayfaResmi = (s, gen) => s.tip === 'pdf' ? `<img data-pdf="${s.kaynak}" data-sn="${s.sn}" data-gen="${gen}" alt="">` : s.tip === 'gorsel' ? `<img data-gorsel="${s.gorsel}" alt="">` : '';

function ornekBelge() {
  return {
    id: uid(), ad: '7. Meme', ilkNo: 89, toplamEk: 0, olusturma: Date.now(), degisme: Date.now(),
    sayfalar: BASLIKLAR.map(b => ({ ...yeniSayfa('slayt', b), anahat: true })),
  };
}

let depo;
try { depo = JSON.parse(localStorage.getItem(SAKLA)); } catch { depo = null; }
if (!depo || !Array.isArray(depo.belgeler) || !depo.belgeler.length) {
  const b = ornekBelge();
  depo = { belgeler: [b], aktif: b.id, gizliAraclar: [] };
}
let belge = depo.belgeler.find(b => b.id === depo.aktif) || depo.belgeler[0];

let kayitT;
function kaydet() {
  belge.degisme = Date.now();
  clearTimeout(kayitT);
  kayitT = setTimeout(() => {
    try { localStorage.setItem(SAKLA, JSON.stringify(depo)); }
    catch { bildir('Kaydedilemedi: depolama dolu (büyük resimleri silin)'); }
  }, 250);
}

const sayfaNo = i => belge.ilkNo + i;
const sonNo = () => belge.ilkNo + belge.sayfalar.length - 1;
const sayfaIdx = no => no - belge.ilkNo;
const aktifIdx = () => Math.max(0, Math.min(belge.sayfalar.length - 1, sayfaIdx(aktifSayfa)));
const aktifSayfaV = () => belge.sayfalar[aktifIdx()];

// ---------- Geri al / Yinele ----------
let geriY = [], ileriY = [];
const undoBtn = $('[data-i="undo"]'), redoBtn = $('[data-i="redo"]');
function anlik() { return JSON.stringify(belge.sayfalar); }
function degisimOncesi() {
  geriY.push(anlik());
  if (geriY.length > 60) geriY.shift();
  ileriY = [];
  geriDurum();
}
function geriDurum() {
  undoBtn.classList.toggle('dim', !geriY.length);
  redoBtn.classList.toggle('dim', !ileriY.length);
}
function geriAl() {
  if (!geriY.length) return bildir('Geri alınacak işlem yok');
  ileriY.push(anlik());
  belge.sayfalar = JSON.parse(geriY.pop());
  secimTemizle(); hepsiniCiz(); kaydet(); geriDurum();
}
function yinele() {
  if (!ileriY.length) return bildir('Yinelenecek işlem yok');
  geriY.push(anlik());
  belge.sayfalar = JSON.parse(ileriY.pop());
  secimTemizle(); hepsiniCiz(); kaydet(); geriDurum();
}

// ---------- Sayfaları çizme ----------
let TOPLAM = () => sonNo();
let kenarAcik = false;
const pagesEl = $('#pages');
const pagePill = $('#pagePill');
const sidebarEl = $('#sidebar');
const sidebarBtn = $('[data-i="sidebar"]');
const sbThumbs = $('#sbThumbs');
const sbOutline = $('#sbOutline');
let aktifSayfa = belge.ilkNo + Math.min(2, belge.sayfalar.length - 1);

function arkaPlan(s) {
  if (s.tip === 'gorsel') return `<img class="bg-img" data-gorsel="${s.gorsel}" alt="" draggable="false">`;
  if (s.tip === 'pdf') return `<img class="bg-img" data-pdf="${s.kaynak}" data-sn="${s.sn}" data-gen="1600" alt="" draggable="false">`;
  if (s.tip === 'slayt') return `<div class="slide"><span class="slide-a">A</span><span class="slide-b">B</span><span class="slide-title">${esc(s.baslik)}</span><span class="slide-cap">Slayt görseli</span></div><div class="notes"></div>`;
  return '';
}

function sayfaHTML(s, i) {
  return `<section class="sheet${oranOf(s) > 1 ? ' dikey' : ''}" data-page="${sayfaNo(i)}" data-id="${s.id}" aria-label="Sayfa ${sayfaNo(i)}" style="--oran:${oranOf(s)}">
    <div class="sheet-in" style="--rot:${s.rot}deg;--olc:${donOlc(s)}">
      <div class="bg bg-${s.tip}">${arkaPlan(s)}</div>
      <canvas class="ink"></canvas>
      <canvas class="ink-canli" aria-hidden="true"></canvas>
      <div class="objs"></div>
    </div>
    ${s.fav ? `<span class="fav-isaret" title="Sık kullanılan">${svg('star')}</span>` : ''}
  </section>`;
}

const gozlemci = new IntersectionObserver(entries => {
  entries.forEach(e => oranlar.set(+e.target.dataset.page, e.intersectionRatio));
  let enNo = aktifSayfa, enOran = -1;
  oranlar.forEach((o, no) => { if (o > enOran) { enOran = o; enNo = no; } });
  if (enOran > 0) sayfaGuncelle(enNo);
}, { root: pagesEl, threshold: [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1] });
const oranlar = new Map();

function hepsiniCiz(kaydir) {
  const ust = pagesEl.scrollTop;
  gozlemci.disconnect(); oranlar.clear();
  pagesEl.innerHTML = belge.sayfalar.map(sayfaHTML).join('');
  $$('.sheet', pagesEl).forEach(el => { gozlemci.observe(el); sayfaCiz(el); });
  kenarCiz();
  gorselleriYukle();
  $('.tab-title').firstChild.textContent = belge.ad + ' ';
  document.title = belge.ad + ' · TipNot';
  if (aktifSayfa > sonNo()) aktifSayfa = sonNo();
  if (aktifSayfa < belge.ilkNo) aktifSayfa = belge.ilkNo;
  pagePill.textContent = `${aktifSayfa} / ${TOPLAM()}`;
  if (kaydir) sayfayaGit(kaydir, false);
  else pagesEl.scrollTop = ust;
  if (zoom.acik) zoomCiz();
}

function kenarCiz() {
  sbThumbs.innerHTML = belge.sayfalar.map((s, i) => `
    <button class="sb-thumb${sayfaNo(i) === aktifSayfa ? ' on' : ''}" data-jump="${sayfaNo(i)}" aria-label="Sayfa ${sayfaNo(i)}">
      <span class="sb-card sb-${s.tip}" style="transform:rotate(${s.rot}deg);aspect-ratio:1 / ${oranOf(s)}">${s.tip === 'gorsel' || s.tip === 'pdf' ? sayfaResmi(s, 320) : `${s.tip === 'slayt' ? '<span class="sb-slide"></span>' : ''}<span class="sb-lines"></span>`}</span>
      <span class="sb-num">${s.fav ? '★ ' : ''}${sayfaNo(i)}</span>
    </button>`).join('');
  const an = belge.sayfalar.map((s, i) => [s, i]).filter(([s]) => s.anahat);
  sbOutline.innerHTML = an.length ? an.map(([s, i]) => `
    <button class="sb-out-item${sayfaNo(i) === aktifSayfa ? ' on' : ''}" data-jump="${sayfaNo(i)}">
      <span class="sb-out-title">${esc(s.baslik)}</span><span class="sb-out-no">${sayfaNo(i)}</span>
    </button>`).join('') : '<p class="sb-bos">Anahat boş. "Daha fazlası → Sayfayı anahata ekle" ile ekleyin.</p>';
}

function sayfaGuncelle(no) {
  if (no === aktifSayfa) return;
  aktifSayfa = no;
  pagePill.textContent = `${aktifSayfa} / ${TOPLAM()}`;
  $$('[data-jump]', sidebarEl).forEach(el => el.classList.toggle('on', +el.dataset.jump === aktifSayfa));
  if (acik?.dataset.menu === 'dahaFazla') {
    const head = $('.pop-head', pop);
    if (head) head.innerHTML = `<span class="pop-thumb"></span>Sayfa ${aktifSayfa}`;
  }
  if (zoom.acik) { zoom.x = .05; zoom.y = .05; zoomCiz(); }
}

function sayfayaGit(no, yumusak = true) {
  const el = $(`[data-page="${no}"]`, pagesEl);
  if (!el) return false;
  el.scrollIntoView({ block: 'start', behavior: yumusak ? 'smooth' : 'auto' });
  sayfaGuncelle(no);
  return true;
}

function kenarAyarla(ac) {
  kenarAcik = ac;
  if (!ac && sidebarEl.contains(document.activeElement)) sidebarBtn.focus();
  sidebarEl.classList.toggle('open', ac);
  sidebarEl.setAttribute('aria-hidden', String(!ac));
  sidebarBtn.classList.toggle('on', ac);
  setTimeout(tuvalleriYenile, 230);
}
function kenarSekme(sekme) {
  $$('[data-sb-tab]', sidebarEl).forEach(b => {
    const secili = b.dataset.sbTab === sekme;
    b.classList.toggle('on', secili);
    b.setAttribute('aria-selected', String(secili));
  });
  sbThumbs.hidden = sekme !== 'thumbs';
  sbOutline.hidden = sekme !== 'outline';
}

// ---------- Çizgi çizimi ----------
// Koordinatlar sayfa genişliğine göre normalize: x, y ∈ sayfa genişliği birimi; kalınlık: genişlik/1000 birimi.
const KALEM_K = [1.6, 2.6, 4.2], VURGU_K = [10, 16, 24], SILGI_R = [8, 16, 28];

function tuvalBoyutla(sheet) {
  const c = $('.ink', sheet), inn = $('.sheet-in', sheet);
  const W = inn.offsetWidth, H = inn.offsetHeight, dpr = Math.min(2, devicePixelRatio || 1);
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  return { c, W, H, dpr };
}

function cizgiCiz(ctx, cz, W) {
  const p = cz.n;
  if (!p.length) return;
  if (window.TipNotKalem) return TipNotKalem.ciz(ctx, cz, W);
  ctx.save();
  ctx.strokeStyle = cz.renk; ctx.fillStyle = cz.renk;
  ctx.lineCap = cz.tur === 'vurgu' ? 'butt' : 'round'; ctx.lineJoin = 'round';
  if (cz.tur === 'vurgu') { ctx.globalAlpha = .38; ctx.globalCompositeOperation = 'multiply'; }
  const g = cz.k * W / 1000;
  const degisken = cz.tip === 'fountain' || cz.tip === 'brush';
  if (p.length === 1) { ctx.beginPath(); ctx.arc(p[0][0] * W, p[0][1] * W, g / 2, 0, 7); ctx.fill(); ctx.restore(); return; }
  if (!degisken || cz.tur === 'vurgu') {
    ctx.lineWidth = g;
    ctx.beginPath(); ctx.moveTo(p[0][0] * W, p[0][1] * W);
    for (let i = 1; i < p.length - 1; i++) {
      const mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2;
      ctx.quadraticCurveTo(p[i][0] * W, p[i][1] * W, mx * W, my * W);
    }
    const l = p[p.length - 1]; ctx.lineTo(l[0] * W, l[1] * W); ctx.stroke();
  } else {
    for (let i = 1; i < p.length; i++) {
      const b = p[i - 1][2], a = p[i][2], bas = (a + b) / 2;
      ctx.lineWidth = cz.tip === 'brush' ? g * (.3 + bas * 2.2) : g * (.5 + bas * 1.1);
      ctx.beginPath(); ctx.moveTo(p[i - 1][0] * W, p[i - 1][1] * W); ctx.lineTo(p[i][0] * W, p[i][1] * W); ctx.stroke();
    }
  }
  ctx.restore();
}

function sayfaCiz(sheet, gecici) {
  const s = belge.sayfalar.find(x => x.id === sheet.dataset.id);
  if (!s) return;
  const { c, W, H, dpr } = tuvalBoyutla(sheet);
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  // Önce vurgulayıcı, sonra kalem (vurgu yazının altında kalsın)
  s.cizgiler.filter(z => z.tur === 'vurgu').forEach(z => cizgiCiz(ctx, z, W));
  if (gecici?.tur === 'vurgu') cizgiCiz(ctx, gecici, W);
  s.cizgiler.filter(z => z.tur !== 'vurgu').forEach(z => cizgiCiz(ctx, z, W));
  if (gecici && gecici.tur !== 'vurgu') cizgiCiz(ctx, gecici, W);
  if (kement.yol && kement.sheet === sheet) {
    ctx.save(); ctx.setLineDash([6, 5]); ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent'); ctx.lineWidth = 1.5;
    ctx.beginPath(); kement.yol.forEach(([x, y], i) => i ? ctx.lineTo(x * W, y * W) : ctx.moveTo(x * W, y * W)); ctx.stroke(); ctx.restore();
  }
  nesneleriCiz(sheet, s);
}

// Canlı katman: yalnız o an çizilen çizgi bu tuvale çizilir; kalıcı katman çizim boyunca hiç yeniden çizilmez.
function canliKatman(sheet) {
  const c = $('.ink-canli', sheet), inn = $('.sheet-in', sheet);
  const W = inn.offsetWidth, H = inn.offsetHeight, dpr = Math.min(3, devicePixelRatio || 1);
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c._ctx = null; }
  if (!c._ctx) c._ctx = c.getContext('2d', { desynchronized: true }) || c.getContext('2d');
  return { c, ctx: c._ctx, W, H, dpr };
}
function canliCiz() {
  canliIstek = 0;
  if (!cizim || !cizim.canli) return;
  const { ctx, W, H, dpr } = cizim.canli;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (window.TipNotKalem) TipNotKalem.cizCanli(ctx, cizim.cz, W, cizim.tahmin);
  else cizgiCiz(ctx, cizim.cz, W);
}
let canliIstek = 0;
const canliIste = () => { if (!canliIstek) canliIstek = requestAnimationFrame(canliCiz); };
function canliTemizle(sheet) { const c = $('.ink-canli', sheet); if (c?._ctx) { c._ctx.setTransform(1, 0, 0, 1, 0, 0); c._ctx.clearRect(0, 0, c.width, c.height); } }

function tuvalleriYenile() { $$('.sheet', pagesEl).forEach(el => sayfaCiz(el)); if (zoom.acik) zoomCiz(); }
let boyutT;
window.addEventListener('resize', () => { if (acik) menuKapat(); clearTimeout(boyutT); boyutT = setTimeout(tuvalleriYenile, 120); });

// Ekran noktasını sayfa (normalize) koordinatına çevir; döndürmeyi hesaba katar.
function yerel(sheet, e) {
  const inn = $('.sheet-in', sheet), s = belge.sayfalar.find(x => x.id === sheet.dataset.id);
  const r = sheet.getBoundingClientRect();
  const W = inn.offsetWidth, H = inn.offsetHeight;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const olc = donOlc(s), a = -s.rot * Math.PI / 180;
  let vx = e.clientX - cx, vy = e.clientY - cy;
  const rx = (vx * Math.cos(a) - vy * Math.sin(a)) / olc, ry = (vx * Math.sin(a) + vy * Math.cos(a)) / olc;
  return [(rx + W / 2) / W, (ry + H / 2) / W, W];
}

// ---------- Şekil tanıma ----------
function sekleCevir(n) {
  if (n.length < 3) return n;
  const xs = n.map(p => p[0]), ys = n.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const diag = Math.hypot(x1 - x0, y1 - y0);
  const ilk = n[0], son = n[n.length - 1];
  const kapali = Math.hypot(son[0] - ilk[0], son[1] - ilk[1]) < diag * .3;
  if (!kapali || diag < .01) return [ilk, [son[0], son[1], ilk[2]]];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2 || 1e-6, ry = (y1 - y0) / 2 || 1e-6;
  // Elipse göre sapma: köşeli şekilde köşeler elipsin dışına taşar
  const sap = n.map(p => Math.hypot((p[0] - cx) / rx, (p[1] - cy) / ry));
  const ort = sap.reduce((a, b) => a + b, 0) / sap.length;
  const varyans = sap.reduce((a, b) => a + (b - ort) ** 2, 0) / sap.length;
  const b = ilk[2];
  if (Math.sqrt(varyans) < .11) return Array.from({ length: 61 }, (_, i) => { const t = i / 60 * Math.PI * 2; return [cx + rx * Math.cos(t), cy + ry * Math.sin(t), b]; });
  return [[x0, y0, b], [x1, y0, b], [x1, y1, b], [x0, y1, b], [x0, y0, b]];
}

// ---------- Kalem, vurgulayıcı, silgi, kement: işaretçi olayları ----------
let cizim = null;
const kement = { yol: null, sheet: null, secili: null };
const saltOkunur = () => document.body.classList.contains('salt-okunur');

function renkAl(tur) { const p = PALET[tur]; return p.renkler[p.renk]; }

pagesEl.addEventListener('pointerdown', e => {
  const sheet = e.target.closest('.sheet');
  if (!sheet || e.target.closest('.obj, .kement-kutu')) return;
  if (e.pointerType === 'pen') kalemGoruldu = true;
  // Avuç içi reddi: kalem çizerken gelen dokunuşlar yok sayılır
  if (e.pointerType === 'touch' && cizim) return;
  // Parmakla dokunuş: sayfayı kaydır (çizim yalnız kalem/fare ile)
  if (e.pointerType === 'touch') {
    const baslaY = e.clientY, baslaUst = pagesEl.scrollTop;
    const hareket = ev => { if (ev.pointerId === e.pointerId) pagesEl.scrollTop = baslaUst - (ev.clientY - baslaY); };
    const bit = ev => { if (ev.pointerId !== e.pointerId) return; removeEventListener('pointermove', hareket); removeEventListener('pointerup', bit); removeEventListener('pointercancel', bit); };
    addEventListener('pointermove', hareket); addEventListener('pointerup', bit); addEventListener('pointercancel', bit);
    return;
  }
  if (e.button > 0) return;
  if (saltOkunur()) return bildir('Salt okunur mod açık');
  if (!e.target.closest('.kement-kutu')) secimTemizle();
  const [x, y, W] = yerel(sheet, e);
  const s = belge.sayfalar.find(z => z.id === sheet.dataset.id);
  const bas = e.pressure && e.pointerType === 'pen' ? e.pressure : .5;
  sayfaGuncelle(+sheet.dataset.page);

  if (arac === 'pen' || arac === 'highlighter' || arac === 'sticker') {
    e.preventDefault();
    const vurgu = arac === 'highlighter', p = PALET[vurgu ? 'highlighter' : 'pen'];
    const sensor = e.pointerType === 'pen' && e.pressure > 0 && e.pressure !== .5;
    cizim = {
      sheet, s, tur: vurgu ? 'vurgu' : 'kalem', id: e.pointerId, tipGirdi: e.pointerType, sensor,
      cz: { tur: vurgu ? 'vurgu' : 'kalem', tip: vurgu ? 'vurgu' : arac === 'sticker' ? 'ballpoint' : p.tipler[p.tip],
        renk: renkAl(vurgu ? 'highlighter' : 'pen'), k: (vurgu ? VURGU_K : KALEM_K)[p.kalinlik], n: [[x, y, PALET.pen.basinc ? (sensor ? bas : .6) : .5]] },
      duz: p.cetvel, sekil: arac === 'sticker' || (!vurgu && p.sekil),
      canli: canliKatman(sheet), tahmin: null, sonT: e.timeStamp, sonPx: [x * W, y * W],
      filtre: window.TipNotKalem && !vurgu ? TipNotKalem.yeniFiltre(filtreAyari()) : null,
    };
    cizim.filtre?.filtrele(x * W, y * W, e.timeStamp);
    try { sheet.setPointerCapture(e.pointerId); } catch {}
    canliIste();
  } else if (arac === 'eraser') {
    e.preventDefault();
    cizim = { sheet, s, tur: 'silgi', id: e.pointerId, degisti: false, W };
    silAt(x, y);
    try { sheet.setPointerCapture(e.pointerId); } catch {}
  } else if (arac === 'lasso') {
    e.preventDefault();
    kement.yol = [[x, y]]; kement.sheet = sheet;
    cizim = { sheet, s, tur: 'kement', id: e.pointerId };
    try { sheet.setPointerCapture(e.pointerId); } catch {}
  } else if (arac === 'text') {
    e.preventDefault();
    nesneEkle(s, { tur: 'metin', x, y: y - .01, g: .3, metin: '', font: PALET.text.yazi, renk: renkAl('text'), kalin: PALET.text.kalin, hiza: PALET.text.hiza }, true);
  } else if (arac === 'note') {
    e.preventDefault();
    nesneEkle(s, { tur: 'not', x, y, g: .16, metin: '' }, true);
  } else if (arac === 'image') {
    resimBekle = { s, x, y }; // dosya seçici "click" olayında açılır (iPad Safari kullanıcı etkileşimi ister)
  } else if (arac === 'elements') {
    nesneEkle(s, { tur: 'oge', x: x - .02, y: y - .02, g: .045, ikon: OGELER[PALET.elements.oge].ikon, renk: renkAl('pen') });
  }
});

let resimBekle = null;
pagesEl.addEventListener('click', () => {
  if (!resimBekle || arac !== 'image') return;
  const { s, x, y } = resimBekle; resimBekle = null;
  dosyaSec('image/*').then(async fs => { if (fs[0]) nesneEkle(s, { tur: 'resim', x, y, g: .3, src: await kucult(await dosyaOku(fs[0])) }); });
});

function cizimHareket(e) {
  if (e.pointerType === 'pen' && !e.buttons) imlecGoster(e);
  if (!cizim || e.pointerId !== cizim.id) return;
  if (cizim.sekillendi) return;
  const evs = (e.getCoalescedEvents && e.getCoalescedEvents().length) ? e.getCoalescedEvents() : [e];
  if (cizim.tur === 'silgi') { evs.forEach(ev => { const [x, y] = yerel(cizim.sheet, ev); silAt(x, y); }); return; }
  if (cizim.tur === 'kement') { const [x, y] = yerel(cizim.sheet, e); kement.yol.push([x, y]); sayfaCiz(cizim.sheet); return; }
  const n = cizim.cz.n;
  for (const ev of evs) {
    if (ev.timeStamp && ev.timeStamp <= cizim.sonT && n.length > 1) continue; // pointerrawupdate + pointermove çift gelmesin
    const [x, y, W] = yerel(cizim.sheet, ev);
    const bas = noktaBasinci(ev, x * W, y * W, W);
    cizim.sonT = ev.timeStamp || cizim.sonT + 8;
    if (cizim.duz) { n.length = 1; n.push([x, y, bas]); continue; }
    if (cizim.filtre) { const [fx, fy] = cizim.filtre.filtrele(x * W, y * W, cizim.sonT); n.push([fx / W, fy / W, bas]); }
    else n.push([x, y, bas]);
  }
  // Çiz ve bekle: kalem ~0,6 sn durursa çizgi düz çizgiye / şekle döner
  if (cizim.tur !== 'silgi' && !cizim.duz) {
    const l = n[n.length - 1], W = cizim.canli.W;
    if (!cizim.bekleNokta || Math.hypot((l[0] - cizim.bekleNokta[0]) * W, (l[1] - cizim.bekleNokta[1]) * W) > 4) {
      cizim.bekleNokta = l; clearTimeout(cizim.bekleT);
      const c = cizim;
      cizim.bekleT = setTimeout(() => {
        if (cizim !== c || c.cz.n.length < 8) return;
        c.cz.n = c.tur === 'vurgu' ? [c.cz.n[0], c.cz.n[c.cz.n.length - 1]] : sekleCevir(c.cz.n);
        c.sekillendi = true; c.tahmin = null; canliIste();
        navigator.vibrate?.(8);
      }, 600);
    }
  }
  // Tahmin edilen noktalar (Chrome): yalnız ekranda, kayda girmez
  cizim.tahmin = null;
  const pe = !cizim.duz && e.getPredictedEvents ? e.getPredictedEvents() : [];
  if (pe.length) cizim.tahmin = pe.slice(0, 3).map(ev => { const [x, y] = yerel(cizim.sheet, ev); return [x, y, n[n.length - 1][2]]; });
  else if (!cizim.duz && n.length > 2) {
    // Safari tahmin vermez: son hızla ~1 kare ileri (en çok 10 px); yalnız ekranda, kayda girmez
    const l = n[n.length - 1], W = cizim.canli.W, onc = cizim.hizRef;
    if (onc && cizim.sonT > onc.t) {
      const dt = cizim.sonT - onc.t, vx = (l[0] - onc.x) / dt, vy = (l[1] - onc.y) / dt;
      let ox = vx * 12, oy = vy * 12; const d = Math.hypot(ox, oy) * W;
      if (d > 10) { ox *= 10 / d; oy *= 10 / d; }
      if (d > .5) cizim.tahmin = [[l[0] + ox, l[1] + oy, l[2]]];
    }
    if (!onc || cizim.sonT - onc.t > 24) cizim.hizRef = { x: l[0], y: l[1], t: cizim.sonT };
  }
  canliIste();
}
// Basınç: Pencil sensörü varsa o; yoksa hızdan sahte basınç (fare/parmak); kapalıysa sabit
function noktaBasinci(ev, px, py, W) {
  const c = cizim, onceki = c.cz.n[c.cz.n.length - 1][2];
  let b = .5;
  if (!PALET.pen.basinc || c.tur === 'vurgu') b = .5;
  else if (c.sensor && ev.pressure > 0) b = ev.pressure;
  else if (window.TipNotKalem) { const dt = Math.max(1, (ev.timeStamp || 0) - c.sonT); b = TipNotKalem.hizBasinci(onceki, Math.hypot(px - c.sonPx[0], py - c.sonPx[1]), dt); }
  c.sonPx = [px, py];
  return b;
}
// Düzeltme kaydırıcısı (0–100) One Euro filtresine: çok düzeltme = düşük kesim frekansı
const filtreAyari = () => { const d = PALET.pen.duzeltme / 100; return { minKesim: 4 - d * 3.4, beta: .03 - d * .02, dKesim: 1 }; };
let kalemGoruldu = false;
// Pencil havada (hover destekli iPad'lerde) uç önizlemesi
let imlec;
function imlecGoster(e) {
  const sheet = e.target.closest?.('.sheet');
  if (!sheet || !['pen', 'highlighter'].includes(arac)) { if (imlec) imlec.hidden = true; return; }
  if (!imlec) { imlec = document.createElement('div'); imlec.className = 'kalem-imlec'; document.body.appendChild(imlec); }
  const vurgu = arac === 'highlighter', p = PALET[vurgu ? 'highlighter' : 'pen'];
  const W = $('.sheet-in', sheet).offsetWidth * donOlc(belge.sayfalar.find(x => x.id === sheet.dataset.id) || {});
  const d = Math.max(3, (vurgu ? VURGU_K : KALEM_K)[p.kalinlik] * W / 1000);
  imlec.hidden = false;
  imlec.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - d / 2}px;top:${e.clientY - d / 2}px;background:${renkAl(vurgu ? 'highlighter' : 'pen')};opacity:${vurgu ? .35 : .55}`;
}
pagesEl.addEventListener('pointerleave', () => { if (imlec) imlec.hidden = true; });
pagesEl.addEventListener('pointerdown', () => { if (imlec) imlec.hidden = true; }, true);
pagesEl.addEventListener('pointermove', cizimHareket);
if ('onpointerrawupdate' in window) pagesEl.addEventListener('pointerrawupdate', cizimHareket);
// iPad: Pencil dokunuşunda Safari'nin kaydırma/büyüteç/seçim davranışını engelle
pagesEl.addEventListener('touchstart', e => { if (cizim || [...e.touches].some(t => t.touchType === 'stylus')) { if (e.target.closest('.ink, .ink-canli')) e.preventDefault(); } }, { passive: false });
pagesEl.addEventListener('touchmove', e => { if (cizim && e.cancelable) e.preventDefault(); }, { passive: false });

function cizimBitir(e) {
  if (!cizim || e.pointerId !== cizim.id) return;
  const c = cizim; cizim = null;
  clearTimeout(c.bekleT);
  if (canliIstek) { cancelAnimationFrame(canliIstek); canliIstek = 0; }
  if (c.canli) canliTemizle(c.sheet);
  if (c.tur === 'kalem' || c.tur === 'vurgu') {
    // Son noktayı filtresiz gerçek konuma çek (filtre gecikmesi uçta kısalma yapmasın)
    if (c.filtre && !c.sekillendi && e.clientX !== undefined && c.cz.n.length > 1) { const [x, y] = yerel(c.sheet, e); const l = c.cz.n[c.cz.n.length - 1]; if (Math.hypot(x - l[0], y - l[1]) > 1e-4) c.cz.n.push([x, y, l[2]]); }
    if (c.sekil) c.cz.n = sekleCevir(c.cz.n);
    degisimOncesi();
    c.s.cizgiler.push(c.cz);
    kaydet();
    sayfaCiz(c.sheet);
    if (zoom.acik) zoomCiz();
  } else if (c.tur === 'silgi') {
    if (c.degisti) kaydet();
    sayfaCiz(c.sheet);
  } else if (c.tur === 'kement') {
    kementSec(c.sheet, c.s);
  }
}
pagesEl.addEventListener('pointerup', cizimBitir);
pagesEl.addEventListener('pointercancel', cizimBitir);

function silAt(x, y) {
  const c = cizim, p = PALET.eraser, r = SILGI_R[p.boyut] / c.W;
  const tum = p.secenek[0][1], yalnizVurgu = p.secenek[1][1];
  const yeni = [];
  let degisti = false;
  for (const z of c.s.cizgiler) {
    if (yalnizVurgu && z.tur !== 'vurgu') { yeni.push(z); continue; }
    const ek = (z.k / 1000) / 2;
    const deger = n => Math.hypot(n[0] - x, n[1] - y) <= r + ek;
    if (!z.n.some(deger)) { yeni.push(z); continue; }
    degisti = true;
    if (tum || z.n.length < 3) continue;
    // Parçalı silme: değen noktaları çıkarıp çizgiyi böl
    let parca = [];
    z.n.forEach(n => {
      if (deger(n)) { if (parca.length > 1) yeni.push({ ...z, n: parca }); parca = []; }
      else parca.push(n);
    });
    if (parca.length > 1) yeni.push({ ...z, n: parca });
  }
  if (degisti) {
    if (!c.degisti) { degisimOncesi(); c.degisti = true; }
    c.s.cizgiler = yeni;
    sayfaCiz(c.sheet);
  }
}

// ---------- Kement seçimi ----------
function icinde([x, y], poli) {
  let ic = false;
  for (let i = 0, j = poli.length - 1; i < poli.length; j = i++) {
    const [xi, yi] = poli[i], [xj, yj] = poli[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ic = !ic;
  }
  return ic;
}
function nesneKutusu(o) { const el = $(`.obj[data-oid="${o.id}"]`); const h = el ? el.offsetHeight / el.parentElement.offsetWidth : o.g * .6; return [o.x, o.y, o.x + o.g, o.y + h]; }

function kementSec(sheet, s) {
  const yol = kement.yol; kement.yol = null;
  if (!yol || yol.length < 3) { sayfaCiz(sheet); return; }
  const [elYazi, resim, metin] = PALET.lasso.secenek.map(x => x[1]);
  const cz = elYazi ? s.cizgiler.filter(z => z.n.filter(n => icinde(n, yol)).length > z.n.length / 2) : [];
  const ns = s.nesneler.filter(o => {
    if (o.tur === 'resim' ? !resim : !metin) return false;
    const [a, b, c, d] = nesneKutusu(o);
    return icinde([(a + c) / 2, (b + d) / 2], yol);
  });
  if (!cz.length && !ns.length) { sayfaCiz(sheet); return bildir('Seçimde öğe yok'); }
  kement.secili = { sheet, s, cz, ns };
  sayfaCiz(sheet);
  kementKutusu();
}

function secimKutusu() {
  const { cz, ns } = kement.secili;
  let x0 = 9, y0 = 9, x1 = -9, y1 = -9;
  cz.forEach(z => z.n.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }));
  ns.forEach(o => { const [a, b, c, d] = nesneKutusu(o); x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d); });
  const p = .008;
  return [x0 - p, y0 - p, x1 + p, y1 + p];
}

function kementKutusu() {
  $$('.kement-kutu').forEach(k => k.remove());
  if (!kement.secili) return;
  const { sheet } = kement.secili;
  const inn = $('.sheet-in', sheet), W = inn.offsetWidth;
  const [x0, y0, x1, y1] = secimKutusu();
  const k = document.createElement('div');
  k.className = 'kement-kutu';
  Object.assign(k.style, { left: x0 * W + 'px', top: y0 * W + 'px', width: (x1 - x0) * W + 'px', height: (y1 - y0) * W + 'px' });
  k.innerHTML = `<div class="kement-arac"><button data-kement="kopyala">Kopyala</button><button data-kement="sil" class="danger">Sil</button></div>`;
  inn.appendChild(k);
  k.addEventListener('pointerdown', e => {
    if (e.target.closest('[data-kement]')) return;
    e.preventDefault(); e.stopPropagation();
    const [bx, by] = yerel(sheet, e);
    let dx = 0, dy = 0, oncesi = false;
    const hareket = ev => {
      const [x, y] = yerel(sheet, ev);
      const ddx = x - bx - dx, ddy = y - by - dy;
      if (!oncesi) { degisimOncesi(); oncesi = true; }
      dx += ddx; dy += ddy;
      kement.secili.cz.forEach(z => z.n.forEach(n => { n[0] += ddx; n[1] += ddy; }));
      kement.secili.ns.forEach(o => { o.x += ddx; o.y += ddy; });
      sayfaCiz(sheet); kementKutusu();
    };
    const bit = () => { removeEventListener('pointermove', hareket); removeEventListener('pointerup', bit); if (oncesi) kaydet(); };
    addEventListener('pointermove', hareket); addEventListener('pointerup', bit);
  });
}

function secimTemizle() {
  const vardi = kement.secili;
  kement.secili = null; kement.yol = null;
  $$('.kement-kutu').forEach(k => k.remove());
  if (vardi) sayfaCiz(vardi.sheet);
}

function kementIslem(ne) {
  const { sheet, s, cz, ns } = kement.secili;
  degisimOncesi();
  if (ne === 'sil') {
    s.cizgiler = s.cizgiler.filter(z => !cz.includes(z));
    s.nesneler = s.nesneler.filter(o => !ns.includes(o));
    secimTemizle();
  } else {
    const yc = cz.map(z => ({ ...kopya(z), n: z.n.map(([x, y, b]) => [x + .02, y + .02, b]) }));
    const yn = ns.map(o => ({ ...kopya(o), id: uid(), x: o.x + .02, y: o.y + .02 }));
    s.cizgiler.push(...yc); s.nesneler.push(...yn);
    kement.secili = { sheet, s, cz: yc, ns: yn };
    sayfaCiz(sheet); kementKutusu();
  }
  kaydet(); sayfaCiz(sheet);
}

// ---------- Nesneler: metin, not, resim, öğe ----------
const FONTLAR = ['-apple-system, "Segoe UI", system-ui, sans-serif', 'Georgia, "Times New Roman", serif', '"Bradley Hand", "Segoe Print", "Comic Sans MS", cursive'];

function nesneEkle(s, o, odak) {
  degisimOncesi();
  o.id = uid();
  s.nesneler.push(o);
  kaydet();
  const sheet = $(`.sheet[data-id="${s.id}"]`);
  nesneleriCiz(sheet, s);
  if (odak) { const ce = $(`.obj[data-oid="${o.id}"] [contenteditable]`); ce?.focus(); setTimeout(() => ce?.focus(), 0); }
}

function nesneleriCiz(sheet, s) {
  const kap = $('.objs', sheet);
  if (!kap) return;
  const W = $('.sheet-in', sheet).offsetWidth;
  const odakli = document.activeElement?.closest?.('.obj')?.dataset.oid;
  // Var olanları koru (yazarken odak kaybolmasın), yalnız konum güncelle
  const varOlan = new Map($$('.obj', kap).map(el => [el.dataset.oid, el]));
  s.nesneler.forEach(o => {
    let el = varOlan.get(o.id);
    varOlan.delete(o.id);
    $$(`.obj[data-oid="${o.id}"]`, kap).forEach(x => { if (x !== el) x.remove(); }); // yinelenenleri temizle
    if (!el || el.dataset.tur !== o.tur) { el?.remove(); el = nesneEl(o); kap.appendChild(el); }
    else if (o.id !== odakli && (o.tur === 'metin' || o.tur === 'not')) { const ic = $('[contenteditable]', el); if (ic.innerText !== o.metin) ic.innerText = o.metin; }
    Object.assign(el.style, { left: o.x * W + 'px', top: o.y * W + 'px', width: o.g * W + 'px' });
    if (o.tur === 'metin') Object.assign($('[contenteditable]', el).style, { fontFamily: FONTLAR[o.font], color: o.renk, fontWeight: o.kalin ? 700 : 400, textAlign: ['left', 'center', 'right'][o.hiza], fontSize: Math.max(10, W * .018) + 'px' });
    if (o.tur === 'not') $('[contenteditable]', el).style.fontSize = Math.max(10, W * .014) + 'px';
    const ce = $('[contenteditable]', el); if (ce) ce.contentEditable = String(!saltOkunur());
  });
  varOlan.forEach(el => el.remove());
}

function nesneEl(o) {
  const el = document.createElement('div');
  el.className = `obj obj-${o.tur}`;
  el.dataset.oid = o.id; el.dataset.tur = o.tur;
  const ic = o.tur === 'metin' ? `<div class="obj-metin-ic" contenteditable="true" spellcheck="false" data-placeholder="Metin yazın"></div>`
    : o.tur === 'not' ? `<div class="obj-not-ic" contenteditable="true" spellcheck="false" data-placeholder="Not"></div>`
    : o.tur === 'resim' ? `<img src="${o.src}" alt="" draggable="false">`
    : `<span class="obj-oge-ic" style="color:${o.renk}">${svg(o.ikon)}</span>`;
  el.innerHTML = `<span class="obj-tut" title="Taşı"></span>${ic}<button class="obj-sil" data-obj-sil aria-label="Sil">${svg('x')}</button>${o.tur === 'resim' || o.tur === 'not' ? '<span class="obj-boy" title="Boyutlandır"></span>' : ''}`;
  const ce = $('[contenteditable]', el);
  if (ce) {
    ce.innerText = o.metin || '';
    let oncesi = false;
    ce.addEventListener('focus', () => { oncesi = false; });
    ce.addEventListener('input', () => {
      const v = nesneBul(o.id);
      if (!v) return;
      if (!oncesi) { degisimOncesi(); oncesi = true; }
      v.o.metin = ce.innerText; kaydet();
    });
    ce.addEventListener('blur', () => {
      const v = nesneBul(o.id);
      if (v && v.o.tur === 'metin' && !ce.innerText.trim()) { v.s.nesneler = v.s.nesneler.filter(x => x !== v.o); kaydet(); el.remove(); }
    });
  }
  el.addEventListener('pointerdown', e => {
    if (e.target.closest('[data-obj-sil]')) return;
    $$('.obj.sel').forEach(x => x !== el && x.classList.remove('sel'));
    el.classList.add('sel');
    const tut = e.target.closest('.obj-tut, .obj-boy') || (o.tur === 'resim' || o.tur === 'oge' ? el : null);
    if (!tut || saltOkunur()) return;
    e.preventDefault(); e.stopPropagation();
    const boy = tut.classList.contains('obj-boy');
    const sheet = el.closest('.sheet');
    const [bx, by] = yerel(sheet, e);
    const v = nesneBul(o.id); if (!v) return;
    const ilk = { x: v.o.x, y: v.o.y, g: v.o.g };
    let oncesi = false;
    const hareket = ev => {
      const [x, y] = yerel(sheet, ev);
      if (!oncesi) { degisimOncesi(); oncesi = true; }
      if (boy) v.o.g = Math.max(.05, ilk.g + (x - bx));
      else { v.o.x = ilk.x + x - bx; v.o.y = ilk.y + y - by; }
      nesneleriCiz(sheet, v.s);
    };
    const bit = () => { removeEventListener('pointermove', hareket); removeEventListener('pointerup', bit); if (oncesi) kaydet(); };
    addEventListener('pointermove', hareket); addEventListener('pointerup', bit);
  });
  return el;
}

function nesneBul(id) {
  for (const s of belge.sayfalar) { const o = s.nesneler.find(x => x.id === id); if (o) return { s, o }; }
  return null;
}

// Büyük resimleri küçült (depolama dolmasın)
function kucult(src, max = 1400) {
  return new Promise(coz => {
    const im = new Image();
    im.onload = () => {
      const o = Math.min(1, max / Math.max(im.width, im.height));
      const c = document.createElement('canvas'); c.width = im.width * o; c.height = im.height * o;
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      coz(c.toDataURL('image/jpeg', .85));
    };
    im.onerror = () => coz(src);
    im.src = src;
  });
}

// ---------- Paneller (arama, yapay zekâ, kayıtlar, zamanlayıcı, zoom, belgeler) ----------
function panelAc(id, html, sinif = 'panel-sag') {
  let p = document.getElementById(id);
  if (p) { p.remove(); return null; }
  p = document.createElement('div');
  p.id = id; p.className = `panel ${sinif}`;
  p.innerHTML = html;
  $('.canvas').appendChild(p);
  return p;
}
function panelKapat(id) { document.getElementById(id)?.remove(); butonDurum(); }
function butonDurum() {
  $('[data-i="search"]').classList.toggle('on', !!$('#pnlAra'));
  $('[data-i="ai"]').classList.toggle('on', !!$('#pnlYz'));
  $('[data-i="timer"]').classList.toggle('on', !!$('#pnlSaat'));
  $('[data-i="readonly"]').classList.toggle('on', saltOkunur());
  $('[data-i="mic"]').classList.toggle('kayitta', !!ses.kaydedici);
}
const panelBaslik = (ad, id) => `<div class="panel-bas"><b>${ad}</b><button data-panel-kapat="${id}" aria-label="Kapat">${svg('x')}</button></div>`;

// Arama
function aramaAc() {
  const p = panelAc('pnlAra', `${panelBaslik('Ara', 'pnlAra')}<input class="ara-girdi" placeholder="Başlık, metin veya not ara" aria-label="Ara"><div class="ara-sonuc"></div>`);
  butonDurum();
  if (!p) return;
  const inp = $('.ara-girdi', p), sonuc = $('.ara-sonuc', p);
  const ara = () => {
    const q = inp.value.trim().toLocaleLowerCase('tr');
    if (!q) { sonuc.innerHTML = '<p class="panel-not">Aramak için yazın.</p>'; return; }
    const bul = [];
    belge.sayfalar.forEach((s, i) => {
      if (s.baslik.toLocaleLowerCase('tr').includes(q)) bul.push([sayfaNo(i), 'Başlık', s.baslik]);
      s.nesneler.forEach(o => { if ((o.metin || '').toLocaleLowerCase('tr').includes(q)) bul.push([sayfaNo(i), o.tur === 'not' ? 'Not' : 'Metin', o.metin]); });
    });
    sonuc.innerHTML = bul.length ? bul.map(([no, tur, m]) => `<button class="ara-oge" data-jump="${no}"><span>${esc(m.slice(0, 60))}</span><small>${tur} · Sayfa ${no}</small></button>`).join('') : '<p class="panel-not">Sonuç yok.</p>';
  };
  inp.addEventListener('input', ara); ara(); inp.focus();
}

// Yapay zekâ (örnek, çevrimdışı)
function yzAc() {
  const p = panelAc('pnlYz', `${panelBaslik('Yapay zekâ', 'pnlYz')}
    <p class="panel-not">Bu taslakta gerçek yapay zekâ bağlı değil. Yanıtlar <b>örnek</b>tir ve yalnız istediğinizde çalışır.</p>
    <div class="yz-dugmeler"><button data-yz="ozet">Bu sayfayı özetle</button><button data-yz="soru">Sınav sorusu üret</button><button data-yz="kavram">Anahtar kavramlar</button></div>
    <div class="yz-cikti"></div>`);
  butonDurum();
}
function yzYanit(ne) {
  const s = aktifSayfaV(), no = aktifSayfa;
  const metinler = s.nesneler.filter(o => o.metin).map(o => o.metin.trim()).filter(Boolean);
  const cikti = {
    ozet: `Sayfa ${no} — "${s.baslik}". Sayfada ${s.cizgiler.length} el yazısı çizgisi ve ${metinler.length} metin/not var.${metinler.length ? ' Notlarınız: ' + metinler.join(' · ') : ''}`,
    soru: `1) ${s.baslik} konusunda en sık görülen bulgu nedir?\n2) ${s.baslik} ile ilgili ayırıcı tanıda hangi durumlar düşünülür?\n3) Bu sayfadaki şemayı kendi cümlelerinizle açıklayın.`,
    kavram: `${s.baslik} · ${(metinler.join(' ').match(/[A-Za-zÇĞİÖŞÜçğıöşü]{5,}/g) || ['(not yok)']).slice(0, 6).join(' · ')}`,
  }[ne];
  const el = $('#pnlYz .yz-cikti');
  if (el) el.innerHTML = `<div class="yz-kart"><small>ÖRNEK YANIT</small><pre>${esc(cikti)}</pre></div>`;
}

// Zamanlayıcı
const saat = { mod: 'krono', calisiyor: false, ms: 0, hedef: 0, son: 0, t: null };
function saatAc() {
  const p = panelAc('pnlSaat', `${panelBaslik('Zamanlayıcı', 'pnlSaat')}
    <div class="seg saat-seg"><button data-saat-mod="krono" class="${saat.mod === 'krono' ? 'on' : ''}">Kronometre</button><button data-saat-mod="geri" class="${saat.mod === 'geri' ? 'on' : ''}">Geri sayım</button></div>
    <div class="saat-ekran">00:00</div>
    <div class="saat-hazir" ${saat.mod === 'geri' ? '' : 'hidden'}><button data-saat-dk="5">5 dk</button><button data-saat-dk="10">10 dk</button><button data-saat-dk="25">25 dk</button></div>
    <div class="saat-dugme"><button data-saat="bas" class="ana">${saat.calisiyor ? 'Duraklat' : 'Başlat'}</button><button data-saat="sifir">Sıfırla</button></div>`, 'panel-sol-alt');
  butonDurum();
  if (p) saatGoster();
}
function saatGoster() {
  const el = $('#pnlSaat .saat-ekran');
  const ms = saat.mod === 'geri' ? Math.max(0, saat.hedef - saat.ms) : saat.ms;
  const t = Math.ceil(ms / 1000), dk = Math.floor(t / 60), sn = t % 60;
  if (el) el.textContent = `${String(dk).padStart(2, '0')}:${String(sn).padStart(2, '0')}`;
  const b = $('#pnlSaat [data-saat="bas"]'); if (b) b.textContent = saat.calisiyor ? 'Duraklat' : 'Başlat';
}
function saatIslem(ne) {
  if (ne === 'bas') {
    if (saat.calisiyor) { saat.calisiyor = false; clearInterval(saat.t); }
    else {
      if (saat.mod === 'geri' && !saat.hedef) return bildir('Önce bir süre seçin');
      saat.calisiyor = true; saat.son = performance.now();
      saat.t = setInterval(() => {
        const sim = performance.now(); saat.ms += sim - saat.son; saat.son = sim;
        if (saat.mod === 'geri' && saat.ms >= saat.hedef) { saat.calisiyor = false; clearInterval(saat.t); bildir('Süre doldu'); }
        saatGoster();
      }, 250);
    }
  } else if (ne === 'sifir') { saat.calisiyor = false; clearInterval(saat.t); saat.ms = 0; }
  saatGoster();
}

// Ses kaydı (MediaRecorder + IndexedDB)
const ses = { kaydedici: null, parcalar: [], basla: 0, t: null, akis: null };
let dbSoz;
function db() {
  if (!dbSoz) dbSoz = new Promise((coz, red) => {
    const r = indexedDB.open('tipnot-ses', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kayit', { keyPath: 'id' });
    r.onsuccess = () => coz(r.result); r.onerror = () => red(r.error);
  });
  return dbSoz;
}
async function dbIs(mod, fn) { const d = await db(); return new Promise((coz, red) => { const t = d.transaction('kayit', mod); const r = fn(t.objectStore('kayit')); t.oncomplete = () => coz(r?.result); t.onerror = () => red(t.error); }); }

async function sesDegistir() {
  if (ses.kaydedici) { ses.kaydedici.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return bildir('Bu tarayıcı ses kaydını desteklemiyor');
  try { ses.akis = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { return bildir('Mikrofon izni verilmedi'); }
  const tur = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
  const k = new MediaRecorder(ses.akis, tur ? { mimeType: tur } : undefined);
  ses.parcalar = []; ses.basla = Date.now(); ses.kaydedici = k;
  k.ondataavailable = e => e.data.size && ses.parcalar.push(e.data);
  k.onstop = async () => {
    clearInterval(ses.t); ses.akis.getTracks().forEach(t => t.stop());
    const blob = new Blob(ses.parcalar, { type: k.mimeType || 'audio/webm' });
    const kayit = { id: uid(), ad: `${belge.ad} · Sayfa ${aktifSayfa}`, tarih: ses.basla, sure: Date.now() - ses.basla, blob };
    ses.kaydedici = null; $('#kayitSerit')?.remove(); butonDurum();
    try { await dbIs('readwrite', s => s.put(kayit)); bildir('Kayıt kaydedildi'); } catch { bildir('Kayıt saklanamadı'); }
    if ($('#pnlKayit')) { panelKapat('pnlKayit'); kayitlariGoster(); }
  };
  k.start(1000);
  const serit = document.createElement('div');
  serit.id = 'kayitSerit'; serit.className = 'kayit-serit';
  serit.innerHTML = `<span class="kayit-nokta"></span><span class="kayit-sure">00:00</span><button data-ses-dur>Durdur</button>`;
  $('.canvas').appendChild(serit);
  ses.t = setInterval(() => { const t = Math.floor((Date.now() - ses.basla) / 1000); $('.kayit-sure', serit).textContent = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; }, 500);
  butonDurum();
}

async function kayitlariGoster() {
  const p = panelAc('pnlKayit', `${panelBaslik('Kayıtlar', 'pnlKayit')}<div class="kayit-liste"><p class="panel-not">Yükleniyor…</p></div>`);
  if (!p) return;
  let liste = [];
  try { liste = (await dbIs('readonly', s => s.getAll())) || []; } catch {}
  liste.sort((a, b) => b.tarih - a.tarih);
  $('.kayit-liste', p).innerHTML = liste.length ? liste.map(k => `<div class="kayit-oge"><div><b>${esc(k.ad)}</b><small>${new Date(k.tarih).toLocaleString('tr-TR')} · ${Math.round(k.sure / 1000)} sn</small></div><audio controls preload="none" src="${URL.createObjectURL(k.blob)}"></audio><button class="danger" data-kayit-sil="${k.id}">Sil</button></div>`).join('')
    : '<p class="panel-not">Henüz kayıt yok. Araç çubuğundaki mikrofonla kayıt başlatın.</p>';
}

// Zoom penceresi: alt panelde büyütülmüş yazma alanı
const zoom = { acik: false, x: .05, y: .05, gen: .3 };
function zoomAc() {
  zoom.acik = !zoom.acik;
  $('#pnlZoom')?.remove(); $$('.zoom-cerceve').forEach(x => x.remove());
  if (!zoom.acik) return bildir('Zoom penceresi kapandı');
  const p = document.createElement('div');
  p.id = 'pnlZoom'; p.className = 'zoom-panel';
  p.innerHTML = `<canvas></canvas><div class="zoom-dugme"><button data-zoom="sol" aria-label="Sola">${svg('undo')}</button><button data-zoom="sag" aria-label="Sağa / sonraki satır">${svg('redo')}</button><button data-zoom="kapat" aria-label="Kapat">${svg('x')}</button></div>`;
  $('.canvas').appendChild(p);
  const c = $('canvas', p);
  let z = null;
  c.addEventListener('pointerdown', e => {
    if (saltOkunur()) return bildir('Salt okunur mod açık');
    e.preventDefault();
    const s = aktifSayfaV(), p2 = PALET.pen;
    z = { id: e.pointerId, cz: { tur: 'kalem', tip: p2.tipler[p2.tip], renk: renkAl('pen'), k: KALEM_K[p2.kalinlik], n: [zoomNokta(e)] } };
    c.setPointerCapture(e.pointerId);
  });
  c.addEventListener('pointermove', e => { if (z && e.pointerId === z.id) { z.cz.n.push(zoomNokta(e)); zoomCiz(z.cz); } });
  c.addEventListener('pointerup', () => {
    if (!z) return;
    degisimOncesi(); aktifSayfaV().cizgiler.push(z.cz); z = null; kaydet();
    const sh = $(`.sheet[data-id="${aktifSayfaV().id}"]`); if (sh) sayfaCiz(sh);
    zoomCiz();
  });
  zoomCiz();
}
function zoomNokta(e) {
  const c = $('#pnlZoom canvas'), r = c.getBoundingClientRect();
  return [zoom.x + (e.clientX - r.left) / r.width * zoom.gen, zoom.y + (e.clientY - r.top) / r.width * zoom.gen, e.pressure && e.pointerType === 'pen' ? e.pressure : .5];
}
function zoomCiz(gecici) {
  const c = $('#pnlZoom canvas');
  if (!c) return;
  const s = aktifSayfaV(), dpr = Math.min(2, devicePixelRatio || 1);
  const Wc = c.offsetWidth, Hc = c.offsetHeight;
  c.width = Wc * dpr; c.height = Hc * dpr;
  const ctx = c.getContext('2d'), olc = Wc / zoom.gen;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--paper'); ctx.fillRect(0, 0, Wc, Hc);
  ctx.strokeStyle = 'rgba(0,0,0,.08)';
  for (let y = 0; y < 1; y += .03) { const yy = (y - zoom.y) * olc; if (yy > 0 && yy < Hc) { ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(Wc, yy); ctx.stroke(); } }
  ctx.translate(-zoom.x * olc, -zoom.y * olc);
  [...s.cizgiler, ...(gecici ? [gecici] : [])].forEach(z => cizgiCiz(ctx, z, olc));
  // Sayfadaki çerçeve
  const sh = $(`.sheet[data-id="${s.id}"]`);
  $$('.zoom-cerceve').forEach(x => x.remove());
  if (sh) {
    const W = $('.sheet-in', sh).offsetWidth, k = document.createElement('div');
    k.className = 'zoom-cerceve';
    Object.assign(k.style, { left: zoom.x * W + 'px', top: zoom.y * W + 'px', width: zoom.gen * W + 'px', height: zoom.gen * W * Hc / Wc + 'px' });
    $('.sheet-in', sh).appendChild(k);
  }
}
function zoomKaydir(ne) {
  if (ne === 'kapat') return zoomAc();
  const sinir = 1 - zoom.gen;
  if (ne === 'sag') { zoom.x += zoom.gen * .8; if (zoom.x > sinir + .001) { zoom.x = .05; zoom.y += .05; } }
  else { zoom.x = Math.max(0, zoom.x - zoom.gen * .8); }
  zoomCiz();
}

// Belgeler ekranı
function belgelerAc() {
  menuKapat();
  let p = $('#belgeler');
  if (p) p.remove();
  p = document.createElement('div');
  p.id = 'belgeler'; p.className = 'belgeler';
  p.innerHTML = `<div class="belgeler-bas"><h1>Belgeler</h1><button data-belge-kapat>Kapat</button></div>
    <div class="belgeler-izgara">
      ${depo.belgeler.map(b => `<button class="belge-kart${b.id === belge.id ? ' on' : ''}" data-belge-ac="${b.id}"><span class="belge-kapak">${b.sayfalar[0] ? sayfaResmi(b.sayfalar[0], 320) : ''}<span></span></span><b>${esc(b.ad)}</b><small>${b.sayfalar.length} sayfa · ${new Date(b.degisme).toLocaleDateString('tr-TR')}</small></button>`).join('')}
      <button class="belge-kart yeni" data-belge-yeni><span class="belge-kapak">${svg('plus')}</span><b>Yeni not</b><small>Çizgili, 1 sayfa</small></button>
      <button class="belge-kart yeni" data-belge-aktar><span class="belge-kapak">${svg('download')}</span><b>İçe aktar</b><small>PDF, PPTX, DOCX</small></button>
    </div>`;
  document.body.appendChild(p);
  gorselleriYukle(p);
}
function belgeAc(id) {
  const b = depo.belgeler.find(x => x.id === id);
  if (!b) return;
  belge = b; depo.aktif = id; geriY = []; ileriY = []; geriDurum(); secimTemizle();
  aktifSayfa = belge.ilkNo;
  $('#belgeler')?.remove();
  hepsiniCiz(belge.ilkNo); kaydet();
}
function yeniBelge() {
  const b = { id: uid(), ad: 'Yeni not', ilkNo: 1, olusturma: Date.now(), degisme: Date.now(), sayfalar: [yeniSayfa('cizgili', 'Sayfa 1')] };
  depo.belgeler.push(b); belgeAc(b.id);
}

// ---------- Sayfa işlemleri ----------
let eklemeYeri = 'sonra';
function sayfaEkleTip(tip, baslik = 'Yeni sayfa', nesne) {
  degisimOncesi();
  const s = yeniSayfa(tip, baslik);
  if (nesne) s.nesneler.push({ ...nesne, id: uid() });
  const i = aktifIdx();
  const yer = eklemeYeri === 'once' ? i : eklemeYeri === 'son' ? belge.sayfalar.length : i + 1;
  belge.sayfalar.splice(yer, 0, s);
  kaydet(); menuKapat();
  hepsiniCiz(sayfaNo(yer));
  bildir(`Sayfa ${sayfaNo(yer)} eklendi`);
}

// Dosyaları içe aktar: resim, TipNot (.json), PDF, PPTX, DOCX. yeniBelge: her dosya yeni belge olur.
function ilerlemeGoster(metin) {
  let el = $('#aktarIlerleme');
  if (!metin) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'aktarIlerleme'; el.className = 'aktar-ilerleme'; el.innerHTML = '<span class="aktar-donen"></span><span class="aktar-metin"></span>'; document.body.appendChild(el); }
  $('.aktar-metin', el).textContent = metin;
}

async function dosyalariAktar(fs, yeniBelge = false) {
  let eklenen = 0, ilkHedef = null;
  for (const f of fs) {
    const ad = f.name.replace(/\.[^.]+$/, '');
    try {
      if (f.type.startsWith('image/')) {
        const sayfa = yeniSayfa('bos', ad); sayfa.nesneler.push({ id: uid(), tur: 'resim', x: .1, y: .04, g: .8, src: await kucult(await dosyaOku(f)) });
        ilkHedef = sayfalarEkle([sayfa], yeniBelge && ad) ?? ilkHedef; eklenen++;
      } else if (/\.json$/i.test(f.name)) {
        const b = JSON.parse(await f.text()); if (!b.sayfalar) throw new Error('DESTEK');
        b.id = uid(); depo.belgeler.push(b); kaydet(); bildir(`"${b.ad}" belgelere eklendi`);
      } else {
        ilerlemeGoster(`${f.name} açılıyor…`);
        const sonuc = await TipNotIceAktar.pdfeCevir(f, (i, n, m) => ilerlemeGoster(m ? `${f.name}: ${m}…` : `${f.name} PDF'e dönüştürülüyor: ${i} / ${n}`));
        ilerlemeGoster(`${f.name} hazırlanıyor…`);
        const doc = await TipNotIceAktar.pdfAc(sonuc.pdf);
        const oranlar = await TipNotIceAktar.pdfOranlar(doc);
        doc.kapat();
        if (!oranlar.length) throw new Error('BOS');
        const pid = uid();
        await gorselYaz('pdf:' + pid, sonuc.pdf);
        const sayfalar = oranlar.map((oran, k) => {
          const bas = sonuc.basliklar[k];
          return yeniSayfa('pdf', bas || `${ad} · ${k + 1}`, { kaynak: pid, sn: k + 1, oran, anahat: !!bas && !/^Slayt|^Sayfa/.test(bas) });
        });
        ilkHedef = sayfalarEkle(sayfalar, yeniBelge && ad) ?? ilkHedef; eklenen += sayfalar.length;
        if (sonuc.uyari) bildir(sonuc.uyari);
      }
    } catch (e) {
      ilerlemeGoster(null);
      const m = e?.message;
      if (m === 'ESKI') await diyalog({ baslik: 'Eski dosya biçimi', mesaj: `"${esc(f.name)}" eski biçimde (.ppt / .doc). Cihazda dönüştürülemiyor. Keynote, PowerPoint veya Word'de açıp <b>PDF</b> ya da <b>PPTX/DOCX</b> olarak kaydedin. Dönüştürme sağlayıcısı kurulduğunda (Aksesuarlar → Dönüştürücü ayarları) bu dosyalar da doğrudan açılır.` });
      else if (m === 'DESTEK') bildir('Desteklenmeyen dosya: ' + f.name);
      else if (m === 'BOS') bildir(`${f.name} içinde sayfa yok`);
      else { console.warn(e); bildir(`${f.name} açılamadı`); }
    }
  }
  ilerlemeGoster(null);
  if (eklenen) { hepsiniCiz(ilkHedef); bildir(`${eklenen} sayfa içe aktarıldı`); }
}

// Sayfaları etkin belgeye ekler (eklemeYeri'ne göre) ya da yeni belge açar; ilk yeni sayfanın numarasını döndürür.
function sayfalarEkle(sayfalar, yeniBelgeAdi) {
  if (yeniBelgeAdi) {
    const b = { id: uid(), ad: yeniBelgeAdi, ilkNo: 1, olusturma: Date.now(), degisme: Date.now(), sayfalar };
    depo.belgeler.push(b); belge = b; depo.aktif = b.id; geriY = []; ileriY = []; geriDurum();
    $('#belgeler')?.remove(); kaydet();
    return 1;
  }
  degisimOncesi();
  const i = aktifIdx();
  const yer = eklemeYeri === 'once' ? i : eklemeYeri === 'son' ? belge.sayfalar.length : i + 1;
  belge.sayfalar.splice(yer, 0, ...sayfalar);
  kaydet();
  return sayfaNo(yer);
}

// Sayfayı tuvale çizer. W: piksel genişlik, notlar: el yazısı ve nesneler dahil mi
async function sayfaTuval(i, { W = 2000, notlar = true } = {}) {
  const s = belge.sayfalar[i], sheet = $(`.sheet[data-id="${s.id}"]`);
  const inn = $('.sheet-in', sheet), Wd = inn.offsetWidth || 1, H = Math.round(W * oranOf(s)), o = W / Wd;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d'), stil = getComputedStyle(document.documentElement);
  ctx.fillStyle = stil.getPropertyValue('--paper'); ctx.fillRect(0, 0, W, H);
  const ir = inn.getBoundingClientRect();
  const kutu = el => { const r = el.getBoundingClientRect(); return [(r.left - ir.left) * o, (r.top - ir.top) * o, r.width * o, r.height * o]; };
  const slide = $('.slide', sheet), notes = $('.notes', sheet);
  if (s.tip === 'gorsel') { const url = await gorselAl(s.gorsel); if (url) await new Promise(coz => { const im = new Image(); im.onload = () => { ctx.drawImage(im, 0, 0, W, H); coz(); }; im.onerror = coz; im.src = url; }); }
  if (s.tip === 'pdf') { try { const pc = await TipNotIceAktar.pdfSayfaCiz(await pdfBelge(s.kaynak), s.sn, W); ctx.drawImage(pc, 0, 0, W, H); pc.width = pc.height = 0; } catch (e) { console.warn(e); } }
  if (!notlar) return c;
  if (slide && !s.rot) {
    const [x, y, w, h] = kutu(slide), g = ctx.createRadialGradient(x + w * .3, y + h * .5, 0, x + w * .3, y + h * .5, w * .6);
    g.addColorStop(0, '#555'); g.addColorStop(.35, '#222'); g.addColorStop(1, '#000');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#eee'; ctx.font = `${56 * o}px Georgia`; ctx.fillText('A', x + w * .03, y + h * .2); ctx.fillText('B', x + w * .38, y + h * .26);
    ctx.font = `${14 * o}px sans-serif`; ctx.textAlign = 'right'; ctx.fillText(s.baslik, x + w * .96, y + h * .1); ctx.textAlign = 'left';
  }
  const cizgili = notes ? kutu(notes) : s.tip === 'cizgili' ? [0, 0, W, H] : null;
  if (cizgili) { ctx.strokeStyle = 'rgba(0,0,0,.12)'; for (let y = cizgili[1] + 40 * o; y < cizgili[1] + cizgili[3]; y += 32 * o) { ctx.beginPath(); ctx.moveTo(cizgili[0], y); ctx.lineTo(cizgili[0] + cizgili[2], y); ctx.stroke(); } }
  if (s.tip === 'kareli' || s.tip === 'noktali') { ctx.strokeStyle = 'rgba(0,0,0,.1)'; ctx.fillStyle = 'rgba(0,0,0,.25)'; for (let x = 0; x < W; x += 24 * o) for (let y = 0; y < H; y += 24 * o) { if (s.tip === 'noktali') ctx.fillRect(x, y, 2 * o, 2 * o); } if (s.tip === 'kareli') { for (let x = 0; x < W; x += 24 * o) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); } for (let y = 0; y < H; y += 24 * o) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); } } }
  s.cizgiler.filter(z => z.tur === 'vurgu').forEach(z => cizgiCiz(ctx, z, W));
  s.cizgiler.filter(z => z.tur !== 'vurgu').forEach(z => cizgiCiz(ctx, z, W));
  for (const n of s.nesneler) {
    const el = $(`.obj[data-oid="${n.id}"]`, sheet); if (!el) continue;
    const [x, y, w, h] = kutu(el);
    if (n.tur === 'resim') { await new Promise(coz => { const im = new Image(); im.onload = () => { ctx.drawImage(im, x, y, w, w * im.height / im.width); coz(); }; im.onerror = coz; im.src = n.src; }); }
    else if (n.tur === 'oge') { await new Promise(coz => { const im = new Image(); im.onload = () => { ctx.drawImage(im, x, y, w, w); coz(); }; im.onerror = coz; im.src = 'data:image/svg+xml,' + encodeURIComponent(svg(n.ikon).replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" fill="none" stroke="${n.renk}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" `)); }); }
    else {
      if (n.tur === 'not') { ctx.fillStyle = '#ffe680'; ctx.fillRect(x, y, w, h); }
      const ic = $('[contenteditable]', el), st = getComputedStyle(ic);
      ctx.fillStyle = n.tur === 'not' ? '#333' : n.renk; ctx.font = `${st.fontWeight} ${parseFloat(st.fontSize) * o}px ${st.fontFamily}`; ctx.textBaseline = 'top';
      (n.metin || '').split('\n').forEach((satir, k) => ctx.fillText(satir, x + 8 * o, y + 6 * o + k * parseFloat(st.fontSize) * 1.3 * o, w - 12 * o));
    }
  }
  return c;
}
async function sayfaPng(i) { const c = await sayfaTuval(i); return new Promise(coz => c.toBlob(coz, 'image/png')); }

// ---------- Dışa aktarma: tek sayfa, seçili, aralık, tümü; PDF / PNG / JPEG; tek dosya ya da ZIP ----------
function araliktanSayfalar(metin) {
  const set = new Set();
  for (const p of String(metin).split(/[,;\s]+/).filter(Boolean)) {
    const m = p.match(/^(\d+)(?:[-–](\d+))?$/); if (!m) return null;
    let a = +m[1], b = m[2] ? +m[2] : a; if (a > b) [a, b] = [b, a];
    for (let n = a; n <= b; n++) { const i = n - belge.ilkNo; if (i >= 0 && i < belge.sayfalar.length) set.add(i); }
  }
  return [...set].sort((x, y) => x - y);
}
const dosyaAdi = t => t.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'TipNot';
async function teslimEt(ad, blob) {
  const f = new File([blob], ad, { type: blob.type });
  if (navigator.canShare?.({ files: [f] }) && /iPad|iPhone|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document) {
    try { await navigator.share({ files: [f], title: ad }); return true; } catch (e) { if (e?.name === 'AbortError') return false; }
  }
  indir(ad, blob); return true;
}
let sonAktarim = { bicim: 'pdf', notlar: true, ayri: false, kalite: 'std' };
async function disaAktarAc(kapsam = 'bu') {
  menuKapat();
  const ay = { ...sonAktarim, kapsam }, secili = new Set([aktifIdx()]);
  const seg = (ad, ops) => `<div class="seg dlg-seg" data-ayar="${ad}">${ops.map(([v, t]) => `<button type="button" data-v="${v}" class="${ay[ad] === v ? 'on' : ''}">${t}</button>`).join('')}</div>`;
  const icerik = `<div class="aktar-form">
    <div class="aktar-etiket">Sayfalar</div>
    ${seg('kapsam', [['bu', 'Bu sayfa'], ['secili', 'Seçili'], ['aralik', 'Aralık'], ['tumu', 'Tümü']])}
    <div class="aktar-secim" data-bolum="secili">
      <div class="aktar-secim-ust"><button type="button" data-sec="hepsi">Tümünü seç</button><button type="button" data-sec="yok">Temizle</button></div>
      <div class="aktar-kucuk">${belge.sayfalar.map((s, i) => `<button type="button" class="aktar-k" data-k="${i}"><span class="sb-card sb-${s.tip}" style="aspect-ratio:1 / ${oranOf(s)}">${sayfaResmi(s, 240)}</span><b>${sayfaNo(i)}</b></button>`).join('')}</div>
    </div>
    <div data-bolum="aralik"><input class="dlg-girdi aktar-aralik" placeholder="ör. ${belge.ilkNo}-${Math.min(belge.ilkNo + 2, sonNo())}, ${sonNo()}" inputmode="numeric"></div>
    <div class="aktar-etiket">Biçim</div>
    ${seg('bicim', [['pdf', 'PDF'], ['png', 'PNG'], ['jpg', 'JPEG']])}
    <div class="aktar-etiket">Kalite</div>
    ${seg('kalite', [['std', 'Standart'], ['yuksek', 'Yüksek']])}
    <label class="aktar-onay"><input type="checkbox" data-ayar-k="notlar" ${ay.notlar ? 'checked' : ''}> El yazısı ve notları dahil et</label>
    <label class="aktar-onay"><input type="checkbox" data-ayar-k="ayri" ${ay.ayri ? 'checked' : ''}> Her sayfa ayrı dosya (ZIP)</label>
    <div class="aktar-ozet"></div>
  </div>`;
  const soz = diyalog({ baslik: 'Dışa aktar', icerik, butonlar: [{ ad: 'Vazgeç', deger: false }, { ad: 'Dışa aktar', deger: true, ana: true }] });
  const d = diyalog.son; d.querySelector('.dlg').classList.add('dlg-genis');
  const hedef = () => ay.kapsam === 'bu' ? [aktifIdx()] : ay.kapsam === 'tumu' ? belge.sayfalar.map((_, i) => i) : ay.kapsam === 'secili' ? [...secili].sort((a, b) => a - b) : (araliktanSayfalar($('.aktar-aralik', d).value) || []);
  const guncelle = () => {
    $$('[data-ayar]', d).forEach(g => $$('button', g).forEach(b => b.classList.toggle('on', b.dataset.v === ay[g.dataset.ayar])));
    $$('[data-bolum]', d).forEach(b => b.hidden = b.dataset.bolum !== ay.kapsam);
    $$('.aktar-k', d).forEach(b => b.classList.toggle('on', secili.has(+b.dataset.k)));
    const n = hedef().length;
    const ayriEl = $('[data-ayar-k="ayri"]', d); ayriEl.closest('label').classList.toggle('pasif', !(n > 1)); ayriEl.disabled = !(n > 1);
    const zip = n > 1 && (ay.ayri || ay.bicim !== 'pdf');
    const tur = ay.bicim === 'pdf' ? (zip ? `${n} ayrı PDF (ZIP)` : 'tek PDF') : n > 1 ? `${n} ${ay.bicim.toUpperCase()} (ZIP)` : `1 ${ay.bicim.toUpperCase()}`;
    $('.aktar-ozet', d).textContent = n ? `${n} sayfa → ${tur}` : 'Sayfa seçilmedi';
    $('[data-dlg="1"]', d).disabled = !n;
  };
  d.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.dataset.dlg) return;
    const g = b.closest('[data-ayar]');
    if (g) { ay[g.dataset.ayar] = b.dataset.v; if (g.dataset.ayar === 'kapsam' && ay.kapsam === 'aralik') setTimeout(() => $('.aktar-aralik', d).focus(), 0); }
    else if (b.dataset.k) { const k = +b.dataset.k; secili.has(k) ? secili.delete(k) : secili.add(k); }
    else if (b.dataset.sec) { secili.clear(); if (b.dataset.sec === 'hepsi') belge.sayfalar.forEach((_, i) => secili.add(i)); }
    guncelle();
  });
  d.addEventListener('input', () => { $$('[data-ayar-k]', d).forEach(c => ay[c.dataset.ayarK] = c.checked); guncelle(); });
  d.addEventListener('change', () => { $$('[data-ayar-k]', d).forEach(c => ay[c.dataset.ayarK] = c.checked); guncelle(); });
  gorselleriYukle(d); guncelle();
  const r = await soz;
  if (!r.deger) return;
  const sayfalar = hedef();
  if (!sayfalar.length) return bildir('Dışa aktarılacak sayfa yok');
  sonAktarim = { bicim: ay.bicim, notlar: ay.notlar, ayri: ay.ayri, kalite: ay.kalite };
  return disaAktar(sayfalar, ay);
}
async function disaAktar(sayfalar, { bicim = 'pdf', notlar = true, ayri = false, kalite = 'std' } = {}) {
  const W = kalite === 'yuksek' ? 2400 : 1400, kok = dosyaAdi(belge.ad);
  const adi = i => `${kok} - sayfa ${sayfaNo(i)}`;
  try {
    const parcalar = [];
    for (let k = 0; k < sayfalar.length; k++) {
      ilerlemeGoster(`Dışa aktarılıyor: ${k + 1} / ${sayfalar.length}`);
      const i = sayfalar[k], c = await sayfaTuval(i, { W, notlar });
      if (bicim === 'pdf') parcalar.push({ i, sayfa: await TipNotIceAktar.tuvaldenSayfa(c, kalite === 'yuksek' ? .92 : .85) });
      else parcalar.push({ i, blob: await new Promise(r => c.toBlob(r, bicim === 'png' ? 'image/png' : 'image/jpeg', .92)) });
      c.width = c.height = 0;
    }
    let ad, cikti;
    if (bicim === 'pdf' && !(ayri && sayfalar.length > 1)) {
      cikti = await TipNotIceAktar.pdfYaz(parcalar.map(p => p.sayfa), belge.ad);
      ad = sayfalar.length === 1 ? `${adi(sayfalar[0])}.pdf` : `${kok}.pdf`;
    } else if (sayfalar.length === 1) {
      cikti = parcalar[0].blob || await TipNotIceAktar.pdfYaz([parcalar[0].sayfa], belge.ad);
      ad = `${adi(sayfalar[0])}.${bicim}`;
    } else {
      const dosyalar = [];
      for (const p of parcalar) dosyalar.push({ ad: `${adi(p.i)}.${bicim}`, blob: p.blob || await TipNotIceAktar.pdfYaz([p.sayfa], `${belge.ad} ${sayfaNo(p.i)}`) });
      cikti = await TipNotIceAktar.zipYaz(dosyalar); ad = `${kok} (${sayfalar.length} sayfa).zip`;
    }
    ilerlemeGoster(null);
    disaAktar.son = { ad, boyut: cikti.size, tur: cikti.type };
    if (await teslimEt(ad, cikti)) bildir(`${ad} hazır`);
  } catch (e) { ilerlemeGoster(null); console.warn(e); bildir('Dışa aktarılamadı'); }
}

// ---------- Dönüştürücü (sağlayıcı) ayarları ----------
async function donusturucuAyar() {
  menuKapat();
  const a = { tur: 'yerel', anahtar: '', adres: '', ...TipNotIceAktar.saglayici() };
  const icerik = `<div class="aktar-form">
    <div class="seg dlg-seg" data-ayar="tur">${[['yerel', 'Cihazda'], ['convertapi', 'ConvertAPI'], ['sunucu', 'Kendi sunucum']].map(([v, t]) => `<button type="button" data-v="${v}" class="${a.tur === v ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="aktar-not" data-tur="yerel">PPTX ve DOCX bu cihazda PDF'e çevrilir. İnternet gerekmez. Eski .ppt/.doc açılmaz.</div>
    <div data-tur="convertapi"><input class="dlg-girdi" data-alan="anahtar" placeholder="API anahtarı (secret)" value="${esc(a.tur === 'convertapi' ? a.anahtar : '')}" autocomplete="off">
      <div class="aktar-not">Dosya ConvertAPI'ye gönderilir, PDF olarak döner. Eski .ppt/.doc da açılır. Anahtar yalnız bu cihazda saklanır; herkese açık bir uygulamada anahtarı kendi sunucunuzda tutun.</div></div>
    <div data-tur="sunucu"><input class="dlg-girdi" data-alan="adres" placeholder="https://… (dosyayı 'file' alanıyla alır, PDF döndürür)" value="${esc(a.adres || '')}">
      <input class="dlg-girdi" data-alan="anahtar2" placeholder="Erişim anahtarı (isteğe bağlı)" value="${esc(a.tur === 'sunucu' ? a.anahtar : '')}" autocomplete="off">
      <div class="aktar-not">Geliştirici lisansı alınca önerilen yol: anahtar sunucuda kalır, uygulama yalnız adresi bilir.</div></div>
  </div>`;
  const soz = diyalog({ baslik: 'Dönüştürücü ayarları', icerik, butonlar: [{ ad: 'Vazgeç', deger: false }, { ad: 'Kaydet', deger: true, ana: true }] });
  const d = diyalog.son; d.querySelector('.dlg').classList.add('dlg-orta');
  const goster = () => { $$('[data-ayar="tur"] button', d).forEach(b => b.classList.toggle('on', b.dataset.v === a.tur)); $$('[data-tur]', d).forEach(x => x.hidden = x.dataset.tur !== a.tur); };
  d.addEventListener('click', e => { const b = e.target.closest('[data-ayar="tur"] button'); if (b) { a.tur = b.dataset.v; goster(); } });
  goster();
  const r = await soz;
  if (!r.deger) return;
  const deger = k => $(`[data-alan="${k}"]`, r.kutu)?.value.trim() || '';
  const yeni = a.tur === 'convertapi' ? { tur: 'convertapi', anahtar: deger('anahtar') } : a.tur === 'sunucu' ? { tur: 'sunucu', adres: deger('adres'), anahtar: deger('anahtar2') } : { tur: 'yerel' };
  if (yeni.tur === 'convertapi' && !yeni.anahtar) return bildir('API anahtarı gerekli');
  if (yeni.tur === 'sunucu' && !/^https:\/\//.test(yeni.adres)) return bildir('Sunucu adresi https:// ile başlamalı');
  TipNotIceAktar.saglayiciKaydet(yeni);
  bildir(yeni.tur === 'yerel' ? 'Dönüştürme cihazda yapılacak' : 'Dönüştürücü kaydedildi');
}

function sunum(mod) {
  document.body.classList.remove('sunum', 'sunum-tam');
  belge.sunumMod = mod;
  if (mod === 'sunucu' || mod === 'tam') {
    menuKapat();
    document.body.classList.add('sunum'); if (mod === 'tam') document.body.classList.add('sunum-tam');
    if (!$('#sunumCik')) { const b = document.createElement('button'); b.id = 'sunumCik'; b.className = 'sunum-cik'; b.textContent = 'Sunumdan çık'; b.dataset.sunumCik = '1'; document.body.appendChild(b); }
    setTimeout(() => { tuvalleriYenile(); sayfayaGit(aktifSayfa, false); }, 50);
    bildir('Sunum modu: çıkmak için Esc');
  } else { $('#sunumCik')?.remove(); setTimeout(() => { tuvalleriYenile(); sayfayaGit(aktifSayfa, false); }, 50); }
}

async function sayfayaGitSor() {
  menuKapat();
  const r = await diyalog({ baslik: 'Sayfaya git', mesaj: `${belge.ilkNo}–${sonNo()} arası bir sayı girin.`, girdi: String(aktifSayfa), butonlar: [{ ad: 'Vazgeç', deger: false }, { ad: 'Git', deger: true, ana: true }] });
  if (!r.deger) return;
  const no = parseInt(r.metin, 10);
  if (!sayfayaGit(no)) bildir('Bu numarada sayfa yok');
}

function araclariOzellestir() {
  const adlar = $$('.tb-center [data-tool], [data-i="mic"], [data-i="timer"]').map(b => [b.dataset.tool || b.dataset.i, b.getAttribute('aria-label')]);
  diyalog({
    baslik: 'Araç çubuğunu özelleştir', mesaj: 'Görünmesini istediğiniz araçları seçin.',
    icerik: `<div class="ozel-liste">${adlar.map(([k, ad]) => `<label><input type="checkbox" data-ozel="${k}" ${depo.gizliAraclar.includes(k) ? '' : 'checked'}> ${esc(ad)}</label>`).join('')}</div>`,
    butonlar: [{ ad: 'Vazgeç', deger: false }, { ad: 'Kaydet', deger: true, ana: true }],
  }).then(r => {
    if (!r.deger) return;
    depo.gizliAraclar = $$('[data-ozel]', r.kutu).filter(c => !c.checked).map(c => c.dataset.ozel);
    if (depo.gizliAraclar.includes(arac)) aracSec($('[data-tool="pen"]'));
    araclariUygula(); kaydet();
  });
}
function araclariUygula() {
  $$('.tb-center [data-tool], [data-i="mic"], [data-i="timer"]').forEach(b => { b.hidden = depo.gizliAraclar.includes(b.dataset.tool || b.dataset.i); });
}

// ---------- Menüler (gerçek eylemlerle) ----------
const A = ad => `data-a="${ad}"`;
MENU.sayfaEkle = () => `
  <div class="pop-title">Sayfa Ekle</div>
  <div class="seg"><button data-yer="once" class="${eklemeYeri === 'once' ? 'on' : ''}">Önce</button><button data-yer="sonra" class="${eklemeYeri === 'sonra' ? 'on' : ''}">Sonra</button><button data-yer="son" class="${eklemeYeri === 'son' ? 'on' : ''}">Son Sayfa</button></div>
  <div class="pop-head">Son şablonlar</div>
  <div class="pop-note">Burada gösterilen şablonlar, mümkün olduğunda mevcut sayfa özelliklerini devralır.</div>
  <div class="tpl-row">
    <button class="tpl" ${A('tpl-mevcut')}><i class="cur"></i>Mevcut Şablon</button>
    <button class="tpl" ${A('tpl-bos')}><i></i>Boş</button>
    <button class="tpl" ${A('tpl-kareli')}><i class="grid"></i>Kareli kağıt</button>
  </div>
  ${grup(item('file', 'Daha Fazla Şablon…', { attr: A('sablonlar') }), item('image', 'Resim', { attr: A('resim-ekle') }), item('scan', 'Belgeleri Tara', { attr: A('tara') }), item('camera', 'Fotoğraf Çek', { attr: A('foto') }), item('download', 'İçe Aktar', { attr: A('ice-aktar'), sub: 'PDF, PowerPoint (.pptx), Word (.docx), resim' }))}`;

MENU.paylas = () => {
  const m = belge.sunumMod || 'ekran';
  return `
  <div class="pop-title">Paylaş ve Dışa Aktar</div>
  ${grup(item('people', 'Paylaş…', { sub: 'Paylaşım menüsünü açar veya bağlantıyı kopyalar', attr: A('paylas') }))}
  <div class="pop-sec">Dışa Aktar</div>
  ${grup(item('export', 'Dışa Aktar…', { sub: 'Bu sayfa, seçili sayfalar ya da aralık · PDF, PNG, JPEG', attr: A('disa') }), item('export', 'Tümünü Dışa Aktar…', { sub: 'Tek PDF ya da her sayfa ayrı (ZIP)', attr: A('disa-tumu') }), item('print', 'Yazdır', { attr: A('yazdir') }))}
  <div class="pop-sec">Sunum Modu</div>
  ${grup(
    item('screen', 'Tüm Ekranı Yansıt', { sub: 'Araç çubukları dahil ekranınızı olduğu gibi gösterir', chk: m === 'ekran', attr: A('sunum-ekran') }),
    item('eye', 'Sunucu Sayfasını Yansıt', { sub: 'Araç çubukları olmadan yalnızca sayfayı gösterir', chk: m === 'sunucu', attr: A('sunum-sunucu') }),
    item('file', 'Tüm Sayfayı Yansıt', { sub: 'Yakınlaştırmadan bağımsız olarak sayfanın tamamını gösterir', chk: m === 'tam', attr: A('sunum-tam') }))}`;
};

const eskiAksesuar = MENU.aksesuar;
MENU.aksesuar = () => eskiAksesuar()
  .replace(item('mic', 'Kayıtları göster'), item('mic', 'Kayıtları göster', { attr: A('kayitlar') }))
  .replace(item('zoom', 'Zoom Penceresi'), item('zoom', 'Zoom Penceresi', { attr: A('zoom'), chk: zoom.acik }))
  .replace(item('ruler', 'Cetvel'), item('ruler', 'Cetvel', { attr: A('cetvel'), sub: 'Kalem ve vurgulayıcıda düz çizgi', chk: PALET.pen.cetvel }))
  .replace(item('customize', 'Araç Çubuğunu Özelleştir'), item('customize', 'Araç Çubuğunu Özelleştir', { attr: A('ozellestir') })
    + item('customize', 'Dönüştürücü ayarları', { sub: 'PPTX/DOCX → PDF: cihazda ya da sağlayıcıda', attr: A('donusturucu') }));

MENU.dahaFazla = () => {
  const s = aktifSayfaV();
  return `
  <div class="pop-head"><span class="pop-thumb"></span>Sayfa ${aktifSayfa}</div>
  ${grup(
    item('star', s.fav ? 'Sık kullanılanlardan çıkar' : 'Sık kullanılanlara ekle', { attr: A('fav') }),
    item('copy', 'Sayfayı Kopyala', { attr: A('kopyala') }),
    item('rotate', 'Sayfayı döndür', { end: R, attr: A('dondur') }),
    item('outline', s.anahat ? 'Sayfayı anahattan çıkar' : 'Sayfayı anahata ekle', { attr: A('anahat') }),
    item('template', 'Şablonu Değiştir', { end: R, attr: A('sablon') }),
    item('goto', 'Sayfaya git', { end: `${belge.ilkNo}–${sonNo()}`, attr: A('git') }))}
  <div class="pop-sec">Sayfayı Temizle veya Sil</div>
  ${grup(
    item('clear', 'Belirli ögeleri sil', { end: R, attr: A('belirli') }),
    item('clear', 'Sayfayı Temizle', { danger: true, attr: A('temizle') }),
    item('trash', 'Sayfayı Çöpe Taşı', { danger: true, attr: A('cop') }))}`;
};
MENU.dondur = () => `<div class="pop-title">Sayfayı döndür</div>${grup(item('rotate', 'Sağa 90°', { attr: A('rot-90') }), item('rotate', 'Sola 90°', { attr: A('rot--90') }), item('rotate', '180°', { attr: A('rot-180') }), item('rotate', 'Sıfırla', { attr: A('rot-0') }))}`;
const SABLONLAR = [['slayt', 'Slayt + çizgili'], ['bos', 'Boş'], ['cizgili', 'Çizgili'], ['kareli', 'Kareli'], ['noktali', 'Noktalı']];
MENU.sablon = () => `<div class="pop-title">Şablonu Değiştir</div>${grup(...SABLONLAR.map(([t, ad]) => item('template', ad, { attr: A('sab-' + t), chk: aktifSayfaV().tip === t })))}`;
MENU.sablonEkle = () => `<div class="pop-title">Şablon seç</div>${grup(...SABLONLAR.map(([t, ad]) => item('template', ad, { attr: A('ekle-' + t) })))}`;
MENU.belirli = () => `<div class="pop-title">Belirli ögeleri sil</div>${grup(
  item('pen', 'Kalem çizgileri', { attr: A('sil-kalem') }), item('highlighter', 'Vurgulayıcı', { attr: A('sil-vurgu') }),
  item('text', 'Metin kutuları', { attr: A('sil-metin') }), item('note', 'Yapışkan notlar', { attr: A('sil-not') }),
  item('image', 'Resimler', { attr: A('sil-resim') }), item('elements', 'Öğeler', { attr: A('sil-oge') }))}`;
MENU.sekme = () => `
  ${grup(item('pen', 'Yeniden adlandır', { attr: A('adlandir') }), item('info', 'Belge bilgisi', { attr: A('bilgi') }), item('export', 'Dışa aktar…', { sub: 'PDF, PNG, JPEG', attr: A('disa-tumu') }), item('export', 'TipNot yedeği', { sub: 'Düzenlenebilir belge (.json)', attr: A('json') }), item('copy', 'Belgeyi çoğalt', { attr: A('cogalt') }))}
  ${grup(item('trash', 'Çöpe taşı', { danger: true, attr: A('belge-cop') }))}`;

function altMenu(ad) { const b = acik; menuKapat(); if (b) menuAc(b, ad); }

async function eylem(a, btn) {
  const s = aktifSayfaV(), i = aktifIdx();
  const sheetEl = () => $(`.sheet[data-id="${s.id}"]`);
  switch (a) {
    // Sayfa ekle
    case 'tpl-mevcut': return sayfaEkleTip(s.tip);
    case 'tpl-bos': return sayfaEkleTip('bos');
    case 'tpl-kareli': return sayfaEkleTip('kareli');
    case 'sablonlar': return altMenu('sablonEkle');
    case 'resim-ekle': { menuKapat(); const fs = await dosyaSec('image/*'); if (fs[0]) nesneEkle(s, { tur: 'resim', x: .3, y: .1, g: .4, src: await kucult(await dosyaOku(fs[0])) }); return; }
    case 'tara': case 'foto': { menuKapat(); const fs = await dosyaSec('image/*', true); return dosyalariAktar(fs); }
    case 'ice-aktar': { menuKapat(); const fs = await dosyaSec('image/*,.json,application/json,.pdf,application/pdf,.pptx,.docx,.ppt,.doc'); return dosyalariAktar(fs); }
    // Paylaş
    case 'paylas': {
      menuKapat();
      const veri = { title: belge.ad, text: `TipNot · ${belge.ad}`, url: location.href };
      if (navigator.share) { try { await navigator.share(veri); } catch {} return; }
      try { await navigator.clipboard.writeText(location.href); bildir('Bağlantı kopyalandı'); } catch { bildir('Paylaşım bu tarayıcıda yok'); }
      return;
    }
    case 'disa': return disaAktarAc('bu');
    case 'disa-tumu': return disaAktarAc('tumu');
    case 'yazdir': menuKapat(); bildir('Yazdırılıyor'); setTimeout(() => window.print(), 300); return;
    case 'sunum-ekran': return sunum('ekran');
    case 'sunum-sunucu': return sunum('sunucu');
    case 'sunum-tam': return sunum('tam');
    // Aksesuarlar
    case 'kayitlar': menuKapat(); return kayitlariGoster();
    case 'zoom': menuKapat(); return zoomAc();
    case 'cetvel': { const v = !PALET.pen.cetvel; PALET.pen.cetvel = PALET.highlighter.cetvel = v; paletCiz(false); menuKapat(); return bildir(v ? 'Cetvel açık: düz çizgi çizilir' : 'Cetvel kapalı'); }
    case 'ozellestir': menuKapat(); return araclariOzellestir();
    case 'donusturucu': return donusturucuAyar();
    // Daha fazlası
    case 'fav': degisimOncesi(); s.fav = !s.fav; kaydet(); menuKapat(); hepsiniCiz(); return bildir(s.fav ? 'Sık kullanılanlara eklendi' : 'Sık kullanılanlardan çıkarıldı');
    case 'kopyala': { degisimOncesi(); const k = { ...kopya(s), id: uid() }; k.nesneler.forEach(o => o.id = uid()); belge.sayfalar.splice(i + 1, 0, k); kaydet(); menuKapat(); hepsiniCiz(sayfaNo(i + 1)); return bildir(`Sayfa kopyalandı (${sayfaNo(i + 1)})`); }
    case 'dondur': return altMenu('dondur');
    case 'anahat': degisimOncesi(); s.anahat = !s.anahat; kaydet(); menuKapat(); hepsiniCiz(); kenarAyarla(true); kenarSekme('outline'); return;
    case 'sablon': return altMenu('sablon');
    case 'git': return sayfayaGitSor();
    case 'belirli': return altMenu('belirli');
    case 'temizle': menuKapat(); if (await onayla('Sayfayı temizle', `Sayfa ${aktifSayfa} üzerindeki tüm çizgi ve nesneler silinecek. Geri al ile geri getirebilirsiniz.`, 'Temizle')) { degisimOncesi(); s.cizgiler = []; s.nesneler = []; kaydet(); hepsiniCiz(); } return;
    case 'cop': menuKapat();
      if (belge.sayfalar.length < 2) return bildir('Belgedeki son sayfa silinemez');
      if (await onayla('Sayfayı çöpe taşı', `Sayfa ${aktifSayfa} silinecek. Geri al ile geri getirebilirsiniz.`)) { degisimOncesi(); belge.sayfalar.splice(i, 1); kaydet(); hepsiniCiz(Math.min(aktifSayfa, sonNo())); bildir('Sayfa silindi · Geri al ile geri getirin'); }
      return;
    // Sekme
    case 'adlandir': { menuKapat(); const r = await diyalog({ baslik: 'Yeniden adlandır', girdi: belge.ad, butonlar: [{ ad: 'Vazgeç', deger: false }, { ad: 'Kaydet', deger: true, ana: true }] }); if (r.deger && r.metin.trim()) { belge.ad = r.metin.trim(); kaydet(); hepsiniCiz(); } return; }
    case 'bilgi': { menuKapat(); const cz = belge.sayfalar.reduce((t, x) => t + x.cizgiler.length, 0), ns = belge.sayfalar.reduce((t, x) => t + x.nesneler.length, 0);
      return diyalog({ baslik: 'Belge bilgisi', mesaj: `<b>${esc(belge.ad)}</b><br>${belge.sayfalar.length} sayfa (${belge.ilkNo}–${sonNo()})<br>${cz} çizgi, ${ns} nesne<br>Oluşturma: ${new Date(belge.olusturma).toLocaleString('tr-TR')}<br>Son değişiklik: ${new Date(belge.degisme).toLocaleString('tr-TR')}<br>Saklama: bu cihazda (çevrimdışı)` }); }
    case 'json': menuKapat(); indir(`${belge.ad}.tipnot.json`, new Blob([JSON.stringify(belge)], { type: 'application/json' })); return bildir('Belge dışa aktarıldı');
    case 'cogalt': { menuKapat(); const k = { ...kopya(belge), id: uid(), ad: belge.ad + ' (kopya)', olusturma: Date.now() }; depo.belgeler.push(k); kaydet(); bildir('Belge çoğaltıldı'); return belgelerAc(); }
    case 'belge-cop': menuKapat();
      if (await onayla('Belgeyi çöpe taşı', `"${esc(belge.ad)}" ve tüm sayfaları silinecek.`)) {
        depo.belgeler = depo.belgeler.filter(b => b !== belge);
        if (!depo.belgeler.length) depo.belgeler.push(ornekBelge());
        belge = depo.belgeler[0]; depo.aktif = belge.id; geriY = []; ileriY = []; geriDurum(); kaydet(); hepsiniCiz(belge.ilkNo); belgelerAc();
      }
      return;
  }
  if (a.startsWith('rot-')) { degisimOncesi(); s.rot = a === 'rot-0' ? 0 : (s.rot + +a.slice(4) + 360) % 360; kaydet(); menuKapat(); return hepsiniCiz(aktifSayfa); }
  if (a.startsWith('sab-')) { degisimOncesi(); s.tip = a.slice(4); kaydet(); menuKapat(); return hepsiniCiz(); }
  if (a.startsWith('ekle-')) return sayfaEkleTip(a.slice(5));
  if (a.startsWith('sil-')) {
    const ne = a.slice(4); degisimOncesi();
    if (ne === 'kalem' || ne === 'vurgu') s.cizgiler = s.cizgiler.filter(z => z.tur !== ne);
    else s.nesneler = s.nesneler.filter(o => o.tur !== ne);
    kaydet(); menuKapat(); hepsiniCiz(); return bildir('Seçilen öğeler silindi');
  }
}

// ---------- Tıklama yöneticisi ----------
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (document.querySelector('.dlg-arka')) return;
    if (acik) menuKapat();
    else if (document.body.classList.contains('sunum')) sunum('ekran');
    else if ($('#belgeler')) $('#belgeler').remove();
    else if (kement.secili) secimTemizle();
    else if ($('.panel')) { $$('.panel').pop().remove(); butonDurum(); }
    else if (kenarAcik) kenarAyarla(false);
    return;
  }
  const yaziyor = e.target.closest?.('input, [contenteditable="true"]');
  if (yaziyor) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? yinele() : geriAl(); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && kement.secili) kementIslem('sil');
});

document.addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn) {
    if (!pop.contains(e.target)) menuKapat();
    if (!e.target.closest('.obj')) $$('.obj.sel').forEach(x => x.classList.remove('sel'));
    return;
  }
  if (btn.closest('.dlg-arka')) return;
  if (btn.dataset.menu) return menuAc(btn);
  if (btn.dataset.p === 'tip' && +btn.dataset.v === 0 && arac === 'pen' && PALET.pen.tip === 0) return menuAc(btn, 'kalemTip');
  if (btn.dataset.penTip !== undefined) {
    const tip = +btn.dataset.penTip;
    PALET.pen.tip = tip;
    paletCiz(false);
    acik = palet.querySelector('.pal-pen');
    acik?.classList.add('open');
    pop.querySelectorAll('[data-pen-tip]').forEach((b, i) => {
      const eski = b.querySelector('.chk');
      if (i === tip && !eski) b.insertAdjacentHTML('beforeend', `<span class="chk">${svg('check')}</span>`);
      else if (i !== tip && eski) eski.remove();
    });
    return;
  }
  if (btn.dataset.penOpt === 'basinc') {
    PALET.pen.basinc = !PALET.pen.basinc;
    btn.classList.toggle('on', PALET.pen.basinc);
    btn.setAttribute('aria-checked', String(PALET.pen.basinc));
    return;
  }
  if (btn.dataset.temaSec) {
    temaUygula(btn.dataset.temaSec);
    pop.querySelectorAll('[data-tema-sec]').forEach(b => {
      const secili = b.dataset.temaSec === aktifTema;
      b.classList.toggle('on', secili);
      b.setAttribute('aria-checked', String(secili));
      const dot = b.querySelector('.tema-dot');
      if (dot) dot.innerHTML = secili ? svg('check') : '';
    });
    setTimeout(tuvalleriYenile, 30);
    return;
  }
  if (btn.dataset.yer) { eklemeYeri = btn.dataset.yer; $$('[data-yer]', pop).forEach(b => b.classList.toggle('on', b === btn)); return; }
  if (btn.dataset.a) return eylem(btn.dataset.a, btn);
  if (btn.parentElement.classList.contains('seg') && !btn.dataset.sbTab && !btn.dataset.saatMod) {
    btn.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === btn));
    return;
  }
  if (!pop.contains(btn)) menuKapat();

  // Paneller ve diğer düğmeler
  if (btn.dataset.panelKapat) return panelKapat(btn.dataset.panelKapat);
  if (btn.dataset.yz) return yzYanit(btn.dataset.yz);
  if (btn.dataset.saat) return saatIslem(btn.dataset.saat);
  if (btn.dataset.saatMod) { saat.mod = btn.dataset.saatMod; saatIslem('sifir'); saat.hedef = 0; $$('[data-saat-mod]').forEach(b => b.classList.toggle('on', b === btn)); $('#pnlSaat .saat-hazir').hidden = saat.mod !== 'geri'; return; }
  if (btn.dataset.saatDk) { saat.hedef = +btn.dataset.saatDk * 60000; saatIslem('sifir'); return; }
  if (btn.dataset.sesDur !== undefined) return sesDegistir();
  if (btn.dataset.kayitSil) { onayla('Kaydı sil', 'Bu ses kaydı kalıcı olarak silinecek.').then(async ok => { if (ok) { await dbIs('readwrite', s => s.delete(btn.dataset.kayitSil)); panelKapat('pnlKayit'); kayitlariGoster(); } }); return; }
  if (btn.dataset.zoom) return zoomKaydir(btn.dataset.zoom);
  if (btn.dataset.kement) return kementIslem(btn.dataset.kement);
  if (btn.dataset.objSil !== undefined) {
    const el = btn.closest('.obj'), v = nesneBul(el.dataset.oid);
    if (v) { degisimOncesi(); v.s.nesneler = v.s.nesneler.filter(x => x !== v.o); kaydet(); el.remove(); }
    return;
  }
  if (btn.dataset.belgeAc) return belgeAc(btn.dataset.belgeAc);
  if (btn.dataset.belgeYeni !== undefined) return yeniBelge();
  if (btn.dataset.belgeAktar !== undefined) { dosyaSec('image/*,.json,application/json,.pdf,application/pdf,.pptx,.docx,.ppt,.doc').then(fs => dosyalariAktar(fs, true)); return; }
  if (btn.dataset.belgeKapat !== undefined) return $('#belgeler')?.remove();
  if (btn.dataset.sunumCik) return sunum('ekran');

  const i = btn.dataset.i;
  if (i === 'sidebar') return kenarAyarla(!kenarAcik);
  if (btn.dataset.sbTab) return kenarSekme(btn.dataset.sbTab);
  if (btn.dataset.jump) { const no = +btn.dataset.jump; sayfayaGit(no); return; }
  if (btn.dataset.tool) { secimTemizle(); return aracSec(btn); }
  if (btn.dataset.p) return paletTik(btn);
  if (btn === pagePill) return sayfayaGitSor();
  switch (i) {
    case 'home': case 'x': return belgelerAc();
    case 'search': return aramaAc();
    case 'ai': return yzAc();
    case 'readonly': {
      document.body.classList.toggle('salt-okunur');
      tuvalleriYenile(); butonDurum();
      return bildir(saltOkunur() ? 'Salt okunur: çizim ve düzenleme kapalı' : 'Düzenleme açık');
    }
    case 'mic': return sesDegistir();
    case 'timer': return saatAc();
    case 'undo': return geriAl();
    case 'redo': return yinele();
  }
  kapali();
});

pop.addEventListener('input', e => {
  if (e.target.dataset.penSlider !== 'duzeltme') return;
  PALET.pen.duzeltme = +e.target.value;
  e.target.style.setProperty('--v', `${PALET.pen.duzeltme}%`);
  const valEl = pop.querySelector('.pop-slider-val');
  if (valEl) valEl.textContent = `%${PALET.pen.duzeltme}`;
});

// Dosyayı pencereye sürükleyip bırakınca içe aktar
addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', e => { if (!e.dataTransfer?.files.length) return; e.preventDefault(); dosyalariAktar([...e.dataTransfer.files], !!$('#belgeler')); });

// ---------- Başlangıç ----------
araclariUygula();
hepsiniCiz(aktifSayfa);
geriDurum();
if (belge.sunumMod && belge.sunumMod !== 'ekran') belge.sunumMod = 'ekran';
