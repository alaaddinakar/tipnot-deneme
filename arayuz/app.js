// TipNot arayüz taslağı: kabuk (simgeler, tema, menüler, palet). Gerçek işlevler islev.js içinde.

const I = {
  home: '<path d="M4 11l8-7 8 7v9h-5v-6h-6v6H4z"/>',
  chev: '<path d="M6 9l6 6 6-6"/>',
  chevR: '<path d="M9 6l6 6-6 6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 4v16M5.5 8h2M5.5 11h2M5.5 14h2"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  ai: '<path d="M4 15c3 4 8 4 10-1"/><path d="M11 15l3-1 1 3"/><path d="M18 3l.8 2.2L21 6l-2.2.8L18 9l-.8-2.2L15 6l2.2-.8z"/>',
  readonly: '<path d="M6 3h9l4 4v6"/><path d="M6 3v18h7"/><path d="M9 8h6M9 12h5"/><circle cx="18" cy="18" r="2.5"/><path d="M14 18c1-2 2.5-3 4-3s3 1 4 3"/>',
  lasso: '<path d="M7 4H5v2M11 4h2M17 4h2v2M19 10v2M5 10v2M5 16v2h2"/><path d="M11 11l8 4-3.5 1.2L14 20z"/>',
  pen: '<path d="M15 4l5 5L9 20H4v-5z"/><path d="M13 6l5 5"/><path d="M4 22h8"/>',
  eraser: '<path d="M15 3l6 6-10 10H5l-2-2z"/><path d="M9 9l6 6"/>',
  highlighter: '<path d="M14 4l6 6-8 8-6-6z"/><path d="M6 12l-3 6 3 3 6-3"/><path d="M18 2l.5 1.5M21 5l1.5-.5M20 2.5l1-1"/>',
  text: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M8 8h8M12 8v9M10 17h4"/>',
  sticker: '<path d="M20 12a8 8 0 1 1-8-8"/><path d="M20 12c-4 0-8-4-8-8"/><path d="M9 14c1 1.5 3 2 5 1"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M3 17l5-4 4 3 4-4 5 5"/>',
  note: '<path d="M4 4h16v10l-6 6H4z"/><path d="M14 20v-6h6M8 9h8M8 12h4"/>',
  elements: '<circle cx="7" cy="7" r="3"/><path d="M17 3l3.5 6h-7z"/><rect x="4" y="14" width="6" height="6" rx="1"/><circle cx="17" cy="17" r="3"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M10 2h4"/>',
  accessories: '<rect x="3" y="4" width="7" height="16" rx="1"/><path d="M3 8h3M3 12h3M3 16h3"/><circle cx="16.5" cy="8" r="3"/><rect x="13.5" y="14" width="6" height="6" rx="1"/>',
  addpage: '<path d="M6 3h9l4 4v14H6z"/><path d="M12 10v7M8.5 13.5h7"/>',
  share: '<path d="M12 15V3M8 7l4-4 4 4"/><path d="M5 11v9h14v-9"/>',
  more: '<circle cx="12" cy="12" r="9.5"/><circle cx="8" cy="12" r=".6" fill="currentColor"/><circle cx="12" cy="12" r=".6" fill="currentColor"/><circle cx="16" cy="12" r=".6" fill="currentColor"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  fountain: '<path d="M12 3l5 7-5 11-5-11z" stroke="#e5383b"/><path d="M12 10v5"/><path d="M3 21c3-1 5-1 8-3"/>',
  brush: '<path d="M18 3l3 3-9 9-3-3z"/><path d="M9 12c-3 0-4 2-4 4 0 1.5-1 3-2 4 4 0 8-1 8-5"/>',
  highlight2: '<path d="M10 3l7 7-5 5-7-7z"/><path d="M5 8l-2 9 2 2 9-2"/>',
  ruler: '<path d="M3 15L15 3l6 6L9 21z"/><path d="M7 11l2 2M10 8l2 2M13 5l2 2"/>',
  shape: '<circle cx="9" cy="9" r="6"/><rect x="11" y="11" width="10" height="10" rx="1"/>',
  file: '<path d="M6 3h9l4 4v14H6z"/>',
  scan: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="3.5"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V4h12"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-3-6.2"/><path d="M20 3v5h-5"/>',
  outline: '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r=".8" fill="currentColor"/><circle cx="4" cy="12" r=".8" fill="currentColor"/><circle cx="4" cy="18" r=".8" fill="currentColor"/>',
  template: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 8h16M9 8v13"/>',
  goto: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 14h7M13 11l3 3-3 3"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
  clear: '<path d="M6 3h9l4 4v14H6z"/><path d="M9.5 11.5l5 5M14.5 11.5l-5 5"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c1-4 4-6 7-6s6 2 7 6"/><path d="M16 5a3 3 0 0 1 0 6M18 14c2 1 3 3 4 6"/>',
  export: '<path d="M6 3h9l4 4v14H6z"/><path d="M12 9v8M9 14l3 3 3-3"/>',
  print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  zoom: '<rect x="3" y="12" width="18" height="9" rx="1"/><path d="M7 12V5h10v7"/>',
  ballpoint: '<path d="M16 3l5 5-11 11-5 1 1-5z"/><path d="M14 5l5 5"/>',
  font: '<path d="M4 20l6-16 6 16M6.5 14h7"/><path d="M17 20v-6.5a2.5 2.5 0 0 1 5 0V20M17 16.5h5"/>',
  bold: '<path d="M7 4h6a4 4 0 0 1 0 8H7zM7 12h7a4 4 0 0 1 0 8H7z"/>',
  alignL: '<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>',
  alignC: '<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>',
  alignR: '<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>',
  arrow: '<path d="M4 12h15M13 6l6 6-6 6"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14M12 17h.01"/>',
  checkC: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  customize: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
};
const svg = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k] || ''}</svg>`;

// data-i olan her öğeye simgesini koy
document.querySelectorAll('[data-i]').forEach(el => {
  el.innerHTML = el.dataset.i === 'accessories'
    ? `<span class="wide-in">${svg('accessories')}${svg('chev')}</span>`
    : svg(el.dataset.i);
});

// ---- Tema yönetimi (mavi, yeşil, pembe) ----
const TEMA_ANAHTAR = 'tipnot.tema';
const TEMALAR = [
  { id: 'mavi', ad: 'Mavi', renk: 'var(--tema-mavi)' },
  { id: 'yesil', ad: 'Yeşil', renk: 'var(--tema-yesil)' },
  { id: 'pembe', ad: 'Pembe', renk: 'var(--tema-pembe)' },
];
let aktifTema = 'mavi';

function temaUygula(id, kaydet = true) {
  if (!TEMALAR.some(t => t.id === id)) id = 'mavi';
  aktifTema = id;
  document.documentElement.dataset.tema = id;
  if (kaydet) {
    try { localStorage.setItem(TEMA_ANAHTAR, id); } catch {}
  }
}

try {
  const kayitliTema = localStorage.getItem(TEMA_ANAHTAR);
  temaUygula(kayitliTema || document.documentElement.dataset.tema || 'mavi', false);
} catch {
  temaUygula('mavi', false);
}

// Bildirim
const toast = document.getElementById('toast');
let toastT;
function kapali() {
  if (!toast.classList.contains('show')) toast.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => toast.classList.remove('show'), 1800);
}

// Menü içerikleri
const item = (ikon, lbl, o = {}) =>
  `<button class="pop-item${o.danger ? ' danger' : ''}"${o.attr ? ' ' + o.attr : ''}>${svg(ikon)}<span class="lbl">${lbl}${o.sub ? `<span class="sub">${o.sub}</span>` : ''}</span>${o.end ? `<span class="end">${o.end}</span>` : ''}${o.chk ? `<span class="chk">${svg('check')}</span>` : ''}</button>`;
const grup = (...xs) => `<div class="pop-group">${xs.join('')}</div>`;
const R = svg('chevR');

const MENU = {
  sayfaEkle: () => `
    <div class="pop-title">Sayfa Ekle</div>
    <div class="seg"><button>Önce</button><button class="on">Sonra</button><button>Son Sayfa</button></div>
    <div class="pop-head">Son şablonlar</div>
    <div class="pop-note">Burada gösterilen şablonlar, mümkün olduğunda mevcut sayfa özelliklerini devralır.</div>
    <div class="tpl-row">
      <button class="tpl"><i class="cur"></i>Mevcut Şablon</button>
      <button class="tpl"><i></i>Boş</button>
      <button class="tpl"><i class="grid"></i>Kareli kağıt</button>
    </div>
    ${grup(item('file', 'Daha Fazla Şablon…'), item('image', 'Resim'), item('scan', 'Belgeleri Tara'), item('camera', 'Fotoğraf Çek'), item('download', 'İçe Aktar'))}`,

  paylas: () => `
    <div class="pop-title">Paylaş ve Dışa Aktar</div>
    ${grup(item('people', 'Paylaş…', { sub: 'Birlikte çalışılacak kişileri davet et veya görüntüle' }))}
    <div class="pop-sec">Dışa Aktar</div>
    ${grup(item('export', 'Bu Sayfayı Dışa Aktar'), item('export', 'Tümünü Dışa Aktar'), item('print', 'Yazdır', { end: R }))}
    <div class="pop-sec">Sunum Modu</div>
    ${grup(
      item('screen', 'Tüm Ekranı Yansıt', { sub: 'Araç çubukları dahil ekranınızı olduğu gibi gösterir', chk: true }),
      item('eye', 'Sunucu Sayfasını Yansıt', { sub: 'Araç çubukları olmadan yalnızca sayfayı gösterir' }),
      item('file', 'Tüm Sayfayı Yansıt', { sub: 'Yakınlaştırmadan bağımsız olarak sayfanın tamamını gösterir' }))}`,

  aksesuar: () => `
    ${grup(item('mic', 'Kayıtları göster'), item('zoom', 'Zoom Penceresi'), item('ruler', 'Cetvel'))}
    ${grup(item('customize', 'Araç Çubuğunu Özelleştir'))}
    <div class="pop-sec">Tema</div>
    ${grup(`<div class="tema-row" role="radiogroup" aria-label="Tema seçimi">${TEMALAR.map(t => {
      const secili = t.id === aktifTema;
      return `<button type="button" class="tema-opt${secili ? ' on' : ''}" data-tema-sec="${t.id}" role="radio" aria-checked="${secili}" aria-label="${t.ad} tema"><span class="tema-dot" style="--tc:${t.renk}">${secili ? svg('check') : ''}</span><span>${t.ad}</span></button>`;
    }).join('')}</div>`)}`,

  dahaFazla: () => `
    <div class="pop-head"><span class="pop-thumb"></span>Sayfa ${aktifSayfa}</div>
    ${grup(
      item('star', 'Sık kullanılanlara ekle'),
      item('copy', 'Sayfayı Kopyala'),
      item('rotate', 'Sayfayı döndür', { end: R }),
      item('outline', 'Sayfayı anahata ekle'),
      item('template', 'Şablonu Değiştir'),
      item('goto', 'Sayfaya git', { end: '1–93' }))}
    <div class="pop-sec">Sayfayı Temizle veya Sil</div>
    ${grup(
      item('clear', 'Belirli ögeleri sil', { end: R }),
      item('clear', 'Sayfayı Temizle', { danger: true }),
      item('trash', 'Sayfayı Çöpe Taşı', { danger: true }))}`,

  sekme: () => `
    ${grup(
      item('pen', 'Yeniden adlandır'),
      item('info', 'Belge bilgisi'),
      item('export', 'Dışa aktar'),
      item('copy', 'Belgeyi çoğalt'),
    )}
    ${grup(item('trash', 'Çöpe taşı', { danger: true }))}`,

  kalemTip: () => {
    const p = PALET.pen;
    const adlar = ['Dolma kalem', 'Tükenmez', 'Fırça'];
    return `
      <div class="pop-title">Kalem</div>
      ${grup(...p.tipler.map((t, i) => item(t, adlar[i], { chk: p.tip === i, attr: `data-pen-tip="${i}"` })))}
      ${grup(
        `<div class="pop-ctrl"><span>Basınç hassasiyeti</span><button type="button" role="switch" aria-checked="${p.basinc}" class="ios-switch${on(p.basinc)}" data-pen-opt="basinc" aria-label="Basınç hassasiyeti"></button></div>`,
        `<div class="pop-ctrl"><div class="pop-slider-wrap"><div class="pop-slider-head"><span>Çizgi düzeltme</span><span class="pop-slider-val">%${p.duzeltme}</span></div><input type="range" class="ios-slider" min="0" max="100" value="${p.duzeltme}" style="--v:${p.duzeltme}%" data-pen-slider="duzeltme" aria-label="Çizgi düzeltme"></div></div>`,
      )}`;
  },
};

// Açılır menü yönetimi
const pop = document.getElementById('popover');
let acik = null;
function menuKapat() {
  pop.hidden = true;
  acik?.classList.remove('open');
  acik = null;
}
function menuAc(btn, ad = btn.dataset.menu) {
  if (acik === btn) return menuKapat();
  menuKapat();
  pop.innerHTML = `<div class="pop-inner">${MENU[ad]()}</div>`;
  pop.hidden = false;
  const r = btn.getBoundingClientRect();
  const left = Math.min(Math.max(8, r.left + r.width / 2 - pop.offsetWidth / 2), innerWidth - pop.offsetWidth - 12);
  const arrowX = Math.min(Math.max(24, r.left + r.width / 2 - left), pop.offsetWidth - 24);
  const top = r.bottom + 10;
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
  pop.style.setProperty('--pop-top', top + 'px');
  pop.style.setProperty('--arrow-x', arrowX + 'px');
  pop.classList.remove('pop-anim'); void pop.offsetWidth; pop.classList.add('pop-anim');
  btn.classList.add('open');
  acik = btn;
}

// ---- Araç ve palet durumu ----
const OGELER = [{ ad: 'Ok', ikon: 'arrow' }, { ad: 'Yıldız', ikon: 'star' }, { ad: 'Onay', ikon: 'checkC' }, { ad: 'Soru', ikon: 'question' }];
const RENK = ['#e53935', '#111', '#1e4fe0', '#2e9d48', '#5ab6f0', '#9a9a9a'];
const VURGU = ['#ffe14d', '#8de08a', '#ff9ccf', '#8fd0ff', '#ffb35c'];
const PALET = {
  pen: { tipler: ['fountain', 'ballpoint', 'brush'], tip: 0, cetvel: false, kalinlik: 1, renkler: RENK, renk: 0, basinc: true, duzeltme: 50, sekil: false },
  highlighter: { kalinlik: 1, renkler: VURGU, renk: 0, saydam: true, cetvel: false },
  eraser: { boyut: 1, secenek: [['Tüm çizgiyi sil', false], ['Yalnız vurgulayıcı', false]] },
  text: { yazi: 0, yazilar: ['Sistem', 'Serif', 'El yazısı'], renkler: RENK.slice(0, 4), renk: 1, kalin: false, hiza: 0 },
  lasso: { secenek: [['El yazısı', true], ['Resimler', true], ['Metin kutuları', true]] },
  sticker: { ipucu: 'Bir şekil çizin; düzgün daire, dikdörtgen veya çizgiye dönüşür' },
  image: { ipucu: 'Resim eklemek için sayfada bir yere dokunun' },
  note: { ipucu: 'Yapışkan not eklemek için sayfaya dokunun' },
  elements: { oge: 0 },
};
let arac = 'pen';
const palet = document.getElementById('palette');
const sep = '<span class="tb-sep"></span>';
const on = c => (c ? ' on' : '');

function kalinliklar(p) {
  return [1, 2, 3].map(n => `<button class="w w${n}${on(p.kalinlik === n - 1)}" data-p="kalinlik" data-v="${n - 1}" aria-label="${['İnce', 'Orta', 'Kalın'][n - 1]}"><i></i></button>`).join('');
}
function renkler(p) {
  return p.renkler.map((c, i) => `<button class="sw${on(p.renk === i)}${p.saydam ? ' soft' : ''}" style="--c:${c}" data-p="renk" data-v="${i}" aria-label="Renk ${i + 1}"><i></i></button>`).join('');
}
function secenekler(p) {
  return p.secenek.map(([ad, acik], i) => `<button class="opt${on(acik)}" data-p="secenek" data-v="${i}"><span class="tick">${svg('check')}</span>${ad}</button>`).join('');
}

function paletCiz(anim = true) {
  const p = PALET[arac];
  let h = '';
  if (arac === 'pen') {
    h = p.tipler.map((t, i) => i === 0
      ? `<button class="pal-pen${on(p.tip === 0)}" data-p="tip" data-v="0" aria-label="Dolma kalem"><span>${svg('fountain')}</span><span>${svg('chev')}</span></button>`
      : `<button class="${on(p.tip === i).trim()}" data-p="tip" data-v="${i}" aria-label="Kalem tipi">${svg(t)}</button>`).join('')
      + `<button class="tg${on(p.cetvel)}" data-p="cetvel" aria-label="Cetvel">${svg('ruler')}</button>`
      + `<button class="tg${on(p.sekil)}" data-p="sekil" aria-label="Şekil tanıma">${svg('shape')}</button>`
      + sep + kalinliklar(p) + renkler(p);
  } else if (arac === 'highlighter') {
    h = `<button class="tg${on(p.cetvel)}" data-p="cetvel" aria-label="Düz çizgi">${svg('ruler')}</button>` + sep + kalinliklar(p) + renkler(p);
  } else if (arac === 'eraser') {
    h = [0, 1, 2].map(n => `<button class="er${on(p.boyut === n)}" data-p="boyut" data-v="${n}" aria-label="Silgi boyutu ${n + 1}"><i style="--s:${8 + n * 6}px"></i></button>`).join('') + sep + secenekler(p);
  } else if (arac === 'text') {
    h = p.yazilar.map((y, i) => `<button class="opt${on(p.yazi === i)}" data-p="yazi" data-v="${i}">${y}</button>`).join('')
      + sep + `<button class="${on(p.kalin).trim()}" data-p="kalin" aria-label="Kalın">${svg('bold')}</button><button data-p="hiza" aria-label="Hizala: ${['sol', 'orta', 'sağ'][p.hiza]}">${svg(['alignL', 'alignC', 'alignR'][p.hiza])}</button>` + sep + renkler(p);
  } else if (arac === 'lasso') {
    h = '<span class="pal-lbl">Seç:</span>' + secenekler(p);
  } else if (arac === 'elements') {
    h = '<span class="pal-lbl">Öğe:</span>' + OGELER.map((o, i) => `<button class="${on(p.oge === i).trim()}" data-p="oge" data-v="${i}" aria-label="${o.ad}">${svg(o.ikon)}</button>`).join('') + '<span class="pal-hint">Yerleştirmek için sayfaya dokunun</span>';
  } else {
    h = `<span class="pal-hint">${svg(arac)}${p.ipucu}</span>`;
  }
  palet.innerHTML = h;
  if (anim) { palet.classList.remove('swap'); void palet.offsetWidth; palet.classList.add('swap'); }
}

function aracSec(btn) {
  arac = btn.dataset.tool;
  document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b === btn));
  paletCiz();
}

function paletTik(btn) {
  const p = PALET[arac], k = btn.dataset.p, v = +btn.dataset.v;
  if (k === 'cetvel') p.cetvel = !p.cetvel;
  else if (k === 'secenek') p.secenek[v][1] = !p.secenek[v][1];
  else if (k === 'sekil' || k === 'kalin') p[k] = !p[k];
  else if (k === 'hiza') p.hiza = (p.hiza + 1) % 3;
  else p[k] = v;
  paletCiz();
}
paletCiz();

