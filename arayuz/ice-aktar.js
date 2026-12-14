// TipNot içe aktarma: PDF (pdf.js), PPTX ve DOCX (bağımlılıksız) dosyalarını sayfa resimlerine çevirir.
// Sonuç: [{ blob, oran (yükseklik/genişlik), baslik }]. Eski .ppt/.doc desteklenmez.
(() => {
  // ---------- ZIP okuyucu (DecompressionStream ile) ----------
  async function zipAc(buf) {
    const dv = new DataView(buf), td = new TextDecoder();
    let e = buf.byteLength - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('ZIP değil');
    const n = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const dosyalar = new Map();
    for (let i = 0; i < n; i++) {
      const yontem = dv.getUint16(p + 10, true), boy = dv.getUint32(p + 20, true);
      const adU = dv.getUint16(p + 28, true), ekU = dv.getUint16(p + 30, true), yorumU = dv.getUint16(p + 32, true);
      const yerel = dv.getUint32(p + 42, true);
      const ad = td.decode(new Uint8Array(buf, p + 46, adU));
      dosyalar.set(ad, { yontem, boy, yerel });
      p += 46 + adU + ekU + yorumU;
    }
    const z = {
      var: ad => dosyalar.has(ad),
      async bayt(ad) {
        const f = dosyalar.get(ad);
        if (!f) return null;
        const o = f.yerel + 30 + dv.getUint16(f.yerel + 26, true) + dv.getUint16(f.yerel + 28, true);
        const veri = new Uint8Array(buf, o, f.boy);
        if (f.yontem === 0) return veri;
        const akis = new Blob([veri]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(akis).arrayBuffer());
      },
      async metin(ad) { const b = await z.bayt(ad); return b ? td.decode(b) : null; },
      async xml(ad) { const t = await z.metin(ad); return t ? new DOMParser().parseFromString(t, 'application/xml') : null; },
    };
    return z;
  }

  // ---------- XML yardımcıları ----------
  const cocuk = (el, ad) => el ? [...el.children].filter(c => c.localName === ad) : [];
  const ilk = (el, ad) => cocuk(el, ad)[0] || null;
  const yol = (el, ...adlar) => adlar.reduce((e, a) => ilk(e, a), el);
  const hepsi = (el, ad) => el ? [...el.getElementsByTagNameNS('*', ad)] : [];
  const bul = (el, ad) => hepsi(el, ad)[0] || null;
  const sayi = (el, at, v = 0) => { const x = el?.getAttribute(at); return x == null ? v : +x; };
  const rid = el => el?.getAttribute('r:id') || el?.getAttribute('r:embed') || el?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || el?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');

  function coz(taban, hedef) {
    if (hedef.startsWith('/')) return hedef.slice(1);
    const p = taban.split('/'); p.pop();
    hedef.split('/').forEach(s => { if (s === '..') p.pop(); else if (s !== '.') p.push(s); });
    return p.join('/');
  }
  async function iliskiler(z, parca) {
    const i = parca.lastIndexOf('/');
    const rels = await z.xml(`${parca.slice(0, i)}/_rels/${parca.slice(i + 1)}.rels`);
    const m = new Map();
    hepsi(rels, 'Relationship').forEach(r => m.set(r.getAttribute('Id'), { hedef: r.getAttribute('TargetMode') === 'External' ? null : coz(parca, r.getAttribute('Target')), tur: r.getAttribute('Type') || '' }));
    return m;
  }

  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' };
  async function resimYukle(z, ad) {
    if (!ad) return null;
    const uz = ad.split('.').pop().toLowerCase();
    if (!MIME[uz]) return null; // emf/wmf/tiff çizilemez
    const b = await z.bayt(ad);
    if (!b) return null;
    const url = URL.createObjectURL(new Blob([b], { type: MIME[uz] }));
    return new Promise(c => { const im = new Image(); im.onload = () => c(im); im.onerror = () => c(null); im.src = url; });
  }

  // ---------- Renk ----------
  function hsl(h) {
    let r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let H = 0, S = 0; const L = (mx + mn) / 2;
    if (mx !== mn) { const d = mx - mn; S = L > .5 ? d / (2 - mx - mn) : d / (mx + mn); H = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; H /= 6; }
    return [H, S, L];
  }
  function hex([H, S, L]) {
    const f = (p, q, t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    if (!S) { const v = Math.round(L * 255); return [v, v, v]; }
    const q = L < .5 ? L * (1 + S) : L + S - L * S, p = 2 * L - q;
    return [f(p, q, H + 1 / 3), f(p, q, H), f(p, q, H - 1 / 3)].map(x => Math.round(x * 255));
  }
  function renkCoz(el, tema) {
    // el: solidFill gibi bir kap ya da doğrudan renk öğesi
    const r = el && (['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr'].includes(el.localName) ? el : [...el.children].find(c => /Clr$/.test(c.localName)));
    if (!r) return null;
    let h = '000000';
    if (r.localName === 'srgbClr') h = r.getAttribute('val');
    else if (r.localName === 'sysClr') h = r.getAttribute('lastClr') || '000000';
    else if (r.localName === 'prstClr') h = { white: 'FFFFFF', black: '000000', red: 'FF0000', blue: '0000FF', green: '008000', yellow: 'FFFF00' }[r.getAttribute('val')] || '000000';
    else if (r.localName === 'schemeClr') { const v = r.getAttribute('val'); h = tema[{ tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2', phClr: 'accent1' }[v] || v] || '000000'; }
    let [H, S, L] = hsl(h), a = 1;
    for (const m of r.children) {
      const v = sayi(m, 'val') / 100000;
      if (m.localName === 'lumMod') L *= v; else if (m.localName === 'lumOff') L += v;
      else if (m.localName === 'tint') L = L + (1 - L) * (1 - v); else if (m.localName === 'shade') L *= v;
      else if (m.localName === 'alpha') a = v;
    }
    const [R, G, B] = hex([H, S, Math.max(0, Math.min(1, L))]);
    return `rgba(${R},${G},${B},${a})`;
  }

  // ---------- Metin yerleşimi (PPTX ve DOCX ortak) ----------
  // parcalar: [{ m: metin, font, renk, alti }] ; dönüş: satırlar [{ parcalar:[{m,font,renk,alti,x,g}], g, yuk }]
  function satirla(ctx, parcalar, gen, yukler) {
    const satirlar = [];
    let s = { p: [], g: 0, yuk: 0 };
    const yeni = () => { satirlar.push(s); s = { p: [], g: 0, yuk: 0 }; };
    for (const pr of parcalar) {
      if (pr.m === '\n') { s.yuk = Math.max(s.yuk, yukler(pr)); yeni(); continue; }
      ctx.font = pr.font;
      const kelimeler = pr.m.split(/(\s+)/).filter(Boolean);
      for (let k of kelimeler) {
        let w = ctx.measureText(k).width;
        if (s.g + w > gen && s.p.length && !/^\s+$/.test(k)) yeni();
        if (/^\s+$/.test(k) && !s.p.length) continue;
        // Tek başına sığmayan uzun kelimeyi böl
        while (w > gen && k.length > 1) {
          let i = k.length; while (i > 1 && ctx.measureText(k.slice(0, i)).width > gen - s.g) i--;
          s.p.push({ ...pr, m: k.slice(0, i), x: s.g, g: ctx.measureText(k.slice(0, i)).width }); s.yuk = Math.max(s.yuk, yukler(pr));
          yeni(); k = k.slice(i); w = ctx.measureText(k).width;
        }
        s.p.push({ ...pr, m: k, x: s.g, g: w }); s.g += w; s.yuk = Math.max(s.yuk, yukler(pr));
      }
    }
    if (s.p.length || !satirlar.length) { if (!s.yuk) s.yuk = yukler(parcalar[0] || {}); satirlar.push(s); }
    return satirlar;
  }
  function satirCiz(ctx, satir, x, y, hiza, gen) {
    // sondaki boşlukları hizada sayma
    let g = satir.g; const son = satir.p[satir.p.length - 1]; if (son && /^\s+$/.test(son.m)) g -= son.g;
    const dx = hiza === 'ctr' || hiza === 'center' ? (gen - g) / 2 : hiza === 'r' || hiza === 'right' || hiza === 'end' ? gen - g : 0;
    ctx.textBaseline = 'alphabetic';
    for (const p of satir.p) {
      ctx.font = p.font; ctx.fillStyle = p.renk;
      ctx.fillText(p.m, x + dx + p.x, y);
      if (p.alti) { ctx.fillRect(x + dx + p.x, y + 2, p.g, Math.max(1, p.boy / 14)); }
    }
  }
  const aile = ad => {
    const a = (ad || '').replace(/^\+m[jn]-lt$/, '');
    return `${a ? `"${a}", ` : ''}Calibri, Carlito, Arial, "Helvetica Neue", sans-serif`;
  };
  const tuval = (W, H) => { const c = document.createElement('canvas'); c.width = Math.round(W); c.height = Math.round(H); return c; };
  const blobla = c => new Promise(r => c.toBlob(r, 'image/jpeg', .88));

  // ---------- PPTX ----------
  async function pptx(buf, ilerle) {
    const z = await zipAc(buf);
    const pres = await z.xml('ppt/presentation.xml');
    if (!pres) throw new Error('PPTX içinde sunum bulunamadı');
    const sz = bul(pres, 'sldSz'), CX = sayi(sz, 'cx', 12192000), CY = sayi(sz, 'cy', 6858000);
    const presRel = await iliskiler(z, 'ppt/presentation.xml');
    const slaytlar = hepsi(bul(pres, 'sldIdLst'), 'sldId').map(s => presRel.get(rid(s))?.hedef).filter(Boolean);

    // Tema renkleri ve yazı tipleri
    const temaYolu = [...presRel.values()].find(r => r.tur.endsWith('/theme'))?.hedef || 'ppt/theme/theme1.xml';
    const temaX = await z.xml(temaYolu);
    const tema = {};
    const sema = bul(temaX, 'clrScheme');
    if (sema) for (const c of sema.children) tema[c.localName] = (bul(c, 'srgbClr')?.getAttribute('val')) || (bul(c, 'sysClr')?.getAttribute('lastClr')) || '000000';
    const fontBas = bul(bul(temaX, 'majorFont'), 'latin')?.getAttribute('typeface') || 'Calibri Light';
    const fontGov = bul(bul(temaX, 'minorFont'), 'latin')?.getAttribute('typeface') || 'Calibri';

    const W = 1600, H = W * CY / CX, s = W / CX;
    const sonuc = [];
    const onbellek = new Map();
    async function parca(yolu) {
      if (!onbellek.has(yolu)) onbellek.set(yolu, (async () => ({ yol: yolu, x: await z.xml(yolu), rel: await iliskiler(z, yolu) }))());
      return onbellek.get(yolu);
    }

    for (let si = 0; si < slaytlar.length; si++) {
      ilerle?.(si + 1, slaytlar.length);
      const sl = await parca(slaytlar[si]);
      const lyY = [...sl.rel.values()].find(r => r.tur.endsWith('/slideLayout'))?.hedef;
      const ly = lyY ? await parca(lyY) : null;
      const msY = ly ? [...ly.rel.values()].find(r => r.tur.endsWith('/slideMaster'))?.hedef : null;
      const ms = msY ? await parca(msY) : null;
      const c = tuval(W, H), ctx = c.getContext('2d');

      // Arka plan: slayt → yerleşim → asıl
      ctx.fillStyle = `#${tema.lt1 || 'FFFFFF'}`; ctx.fillRect(0, 0, W, H);
      for (const p of [sl, ly, ms]) {
        const bg = p && yol(p.x.documentElement, 'cSld', 'bg');
        if (!bg) continue;
        const pr = ilk(bg, 'bgPr');
        if (pr) {
          const blip = bul(ilk(pr, 'blipFill'), 'blip');
          if (blip) { const im = await resimYukle(z, p.rel.get(rid(blip))?.hedef); if (im) ctx.drawImage(im, 0, 0, W, H); break; }
          const f = ilk(pr, 'solidFill') || bul(ilk(pr, 'gradFill'), 'gs');
          if (f) { ctx.fillStyle = renkCoz(f, tema); ctx.fillRect(0, 0, W, H); break; }
        }
        const ref = ilk(bg, 'bgRef');
        if (ref) { const rc = renkCoz(ref, tema); if (rc) { ctx.fillStyle = rc; ctx.fillRect(0, 0, W, H); } break; }
      }

      // Yer tutucu (placeholder) konumları ve metin biçemleri
      const phBul = (p, ph) => {
        if (!p) return null;
        const tur = ph.getAttribute('type') || 'body', idx = ph.getAttribute('idx');
        const sps = hepsi(yol(p.x.documentElement, 'cSld', 'spTree'), 'sp');
        return sps.find(sp => { const q = bul(sp, 'ph'); return q && idx != null && q.getAttribute('idx') === idx; })
          || sps.find(sp => { const q = bul(sp, 'ph'); return q && (q.getAttribute('type') || 'body') === tur; })
          || (tur === 'ctrTitle' && sps.find(sp => bul(sp, 'ph')?.getAttribute('type') === 'title'))
          || (tur === 'subTitle' && sps.find(sp => (bul(sp, 'ph')?.getAttribute('type') || 'body') === 'body'))
          || null;
      };
      const txStil = ms ? bul(ms.x, 'txStyles') : null;
      function varsayilanBoy(ph, lvl) {
        const tur = ph ? ph.getAttribute('type') || 'body' : null;
        const st = !ph ? ilk(txStil, 'otherStyle') : /title|ctrTitle/i.test(tur) ? ilk(txStil, 'titleStyle') : /body|subTitle|obj/.test(tur) || ph.getAttribute('idx') ? ilk(txStil, 'bodyStyle') : ilk(txStil, 'otherStyle');
        const lv = ilk(st, `lvl${lvl + 1}pPr`);
        const o = { sz: sayi(bul(lv, 'defRPr'), 'sz', ph && /title/i.test(tur) ? 4400 : 1800), renk: renkCoz(ilk(bul(lv, 'defRPr'), 'solidFill'), tema), bas: !!ph && /title/i.test(tur), algn: lv?.getAttribute('algn') };
        // Asıl → yerleşim yer tutucusunun lstStyle değerleri üstüne yazar
        if (ph) for (const p of [ms, ly]) {
          const k = phBul(p, ph), l = k && ilk(yol(k, 'txBody', 'lstStyle'), `lvl${lvl + 1}pPr`);
          if (!l) continue;
          if (l.getAttribute('algn')) o.algn = l.getAttribute('algn');
          const d = ilk(l, 'defRPr'); if (d?.getAttribute('sz')) o.sz = +d.getAttribute('sz');
          const r = renkCoz(ilk(d, 'solidFill'), tema); if (r) o.renk = r;
        }
        return o;
      }
      function konum(sp, ph) {
        let x = bul(ilk(sp, 'spPr') || ilk(sp, 'grpSpPr'), 'xfrm') || ilk(sp, 'xfrm');
        if (!x && ph) for (const p of [ly, ms]) { const k = phBul(p, ph); const kx = k && bul(ilk(k, 'spPr'), 'xfrm'); if (kx) { x = kx; break; } }
        if (!x) return null;
        const off = ilk(x, 'off'), ext = ilk(x, 'ext');
        return { x: sayi(off, 'x'), y: sayi(off, 'y'), cx: sayi(ext, 'cx'), cy: sayi(ext, 'cy'), rot: sayi(x, 'rot') / 60000, fh: x.getAttribute('flipH') === '1', fv: x.getAttribute('flipV') === '1', ch: ilk(x, 'chOff') ? { x: sayi(ilk(x, 'chOff'), 'x'), y: sayi(ilk(x, 'chOff'), 'y'), cx: sayi(ilk(x, 'chExt'), 'cx', 1), cy: sayi(ilk(x, 'chExt'), 'cy', 1) } : null };
      }

      async function metinCiz(txBody, k, ph, tx, cerceveRenk) {
        if (!txBody) return;
        let bp = ilk(txBody, 'bodyPr');
        // Boş bodyPr özelliklerini yer tutucudan devral (anchor, iç boşluklar)
        if (ph) for (const p of [ly, ms]) {
          const k = phBul(p, ph), kb = k && yol(k, 'txBody', 'bodyPr');
          if (!kb) continue;
          if (!bp) bp = kb;
          else for (const at of ['anchor', 'lIns', 'rIns', 'tIns', 'bIns']) if (!bp.hasAttribute(at) && kb.hasAttribute(at)) bp.setAttribute(at, kb.getAttribute(at));
        }
        const L = sayi(bp, 'lIns', 91440) * s, R = sayi(bp, 'rIns', 91440) * s, T = sayi(bp, 'tIns', 45720) * s, B = sayi(bp, 'bIns', 45720) * s;
        const olcek = sayi(bul(bp, 'normAutofit'), 'fontScale', 100000) / 100000;
        const gen = Math.max(10, k.cx * s - L - R);
        const bloklar = [];
        for (const p of cocuk(txBody, 'p')) {
          const pPr = ilk(p, 'pPr'), lvl = sayi(pPr, 'lvl', 0), vs = varsayilanBoy(ph, lvl);
          const parcalar = [];
          const bodyPh = ph && /body|obj|subTitle/.test(ph.getAttribute('type') || 'body') && !/title/i.test(ph.getAttribute('type') || '');
          let bu = pPr && (ilk(pPr, 'buChar')?.getAttribute('char') || (ilk(pPr, 'buAutoNum') ? '•' : null));
          // Wingdings/Symbol madde imleri normal yazı tipinde yanlış harf olarak görünür (ör. Ø yerine ➢)
          if (bu && /wingdings|symbol/i.test(ilk(pPr, 'buFont')?.getAttribute('typeface') || '')) bu = SEMBOL[bu] || '•';
          const madde = ilk(pPr, 'buNone') ? null : bu || (bodyPh && (ph.getAttribute('type') !== 'subTitle') ? '•' : null);
          const runs = [...p.children].filter(r => ['r', 'br', 'fld'].includes(r.localName));
          let ilkBoy = vs.sz;
          for (const r of runs) {
            if (r.localName === 'br') { parcalar.push({ m: '\n', boy: ilkBoy * olcek * 127 * s }); continue; }
            const rp = ilk(r, 'rPr');
            const boy = sayi(rp, 'sz', vs.sz) * olcek; ilkBoy = boy;
            const px = boy / 100 * 12700 * s;
            const b = rp?.getAttribute('b') === '1' || (vs.bas && rp?.getAttribute('b') !== '0' && false);
            const it = rp?.getAttribute('i') === '1';
            const tf = bul(rp, 'latin')?.getAttribute('typeface');
            const font = `${it ? 'italic ' : ''}${b ? '700 ' : ''}${px}px ${aile(tf === '+mj-lt' || (!tf && vs.bas) ? fontBas : tf === '+mn-lt' || !tf ? fontGov : tf)}`;
            const renk = renkCoz(ilk(rp, 'solidFill'), tema) || vs.renk || tx || `#${tema.dk1 || '000000'}`;
            parcalar.push({ m: ilk(r, 't')?.textContent || '', font, renk, alti: rp?.getAttribute('u') && rp.getAttribute('u') !== 'none', boy: px });
          }
          const sonBoy = sayi(ilk(p, 'endParaRPr'), 'sz', ilkBoy) * olcek / 100 * 12700 * s;
          const girinti = sayi(pPr, 'marL', madde ? 342900 * (lvl + 1) : 0) * s;
          const ic = gen - girinti;
          const sat = parcalar.length ? satirla(ctx, parcalar, ic, pr => (pr.boy || sonBoy) * 1.2) : [{ p: [], g: 0, yuk: sonBoy * 1.2 }];
          const lnSpc = sayi(bul(ilk(pPr, 'lnSpc'), 'spcPct'), 'val', 100000) / 100000;
          sat.forEach(x => x.yuk *= lnSpc);
          const once = sayi(bul(ilk(pPr, 'spcBef'), 'spcPts'), 'val', 0) / 100 * 12700 * s;
          bloklar.push({ sat, hiza: pPr?.getAttribute('algn') || vs.algn || 'l', girinti, madde: madde && parcalar.some(x => x.m.trim()) ? { m: madde, font: parcalar[0]?.font, renk: parcalar[0]?.renk } : null, once });
        }
        const toplam = bloklar.reduce((t, b) => t + b.once + b.sat.reduce((a, x) => a + x.yuk, 0), 0);
        const anc = bp?.getAttribute('anchor') || (ph && /title|ctrTitle/i.test(ph.getAttribute('type') || '') ? 'ctr' : 't');
        let y = k.y * s + T + (anc === 'ctr' ? (k.cy * s - T - B - toplam) / 2 : anc === 'b' ? k.cy * s - T - B - toplam : 0);
        ctx.save();
        for (const bl of bloklar) {
          y += bl.once;
          bl.sat.forEach((sa, i) => {
            const asc = sa.yuk / 1.2 * .82;
            if (i === 0 && bl.madde) { ctx.font = bl.madde.font; ctx.fillStyle = bl.madde.renk; ctx.fillText(bl.madde.m, k.x * s + L + bl.girinti - sa.yuk * .6, y + asc); }
            satirCiz(ctx, sa, k.x * s + L + bl.girinti, y + asc, bl.hiza, gen - bl.girinti);
            y += sa.yuk;
          });
        }
        ctx.restore();
      }

      async function sekilCiz(sp, p, donustur) {
        const nv = ilk(sp, 'nvSpPr') || ilk(sp, 'nvPicPr') || ilk(sp, 'nvGraphicFramePr') || ilk(sp, 'nvCxnSpPr') || ilk(sp, 'nvGrpSpPr');
        const ph = bul(nv, 'ph');
        if (ph && p !== sl) return; // yerleşim/asıl yer tutucuları çizilmez
        let k = konum(sp, ph);
        if (!k && sp.localName !== 'grpSp') return;
        if (k && donustur) k = donustur(k);
        if (sp.localName === 'grpSp') {
          const g = konum(sp, null); if (!g) return;
          const gd = donustur ? donustur(g) : g;
          const ch = g.ch || { x: g.x, y: g.y, cx: g.cx || 1, cy: g.cy || 1 };
          const t = q => ({ ...q, x: gd.x + (q.x - ch.x) * gd.cx / (ch.cx || 1), y: gd.y + (q.y - ch.y) * gd.cy / (ch.cy || 1), cx: q.cx * gd.cx / (ch.cx || 1), cy: q.cy * gd.cy / (ch.cy || 1) });
          for (const c of sp.children) if (['sp', 'pic', 'grpSp', 'graphicFrame', 'cxnSp'].includes(c.localName)) await sekilCiz(c, p, t);
          return;
        }
        ctx.save();
        if (k.rot) { const cx = (k.x + k.cx / 2) * s, cy = (k.y + k.cy / 2) * s; ctx.translate(cx, cy); ctx.rotate(k.rot * Math.PI / 180); ctx.translate(-cx, -cy); }
        const X = k.x * s, Y = k.y * s, Wd = k.cx * s, Hd = k.cy * s;
        if (sp.localName === 'pic') {
          const blip = bul(ilk(sp, 'blipFill'), 'blip');
          const im = await resimYukle(z, p.rel.get(rid(blip))?.hedef);
          if (im) {
            const sr = bul(ilk(sp, 'blipFill'), 'srcRect');
            const l = sayi(sr, 'l') / 1e5, t = sayi(sr, 't') / 1e5, r = sayi(sr, 'r') / 1e5, b = sayi(sr, 'b') / 1e5;
            ctx.drawImage(im, im.width * l, im.height * t, im.width * (1 - l - r), im.height * (1 - t - b), X, Y, Wd, Hd);
          }
        } else if (sp.localName === 'graphicFrame') {
          const tbl = bul(sp, 'tbl');
          if (tbl) {
            const sut = hepsi(ilk(tbl, 'tblGrid'), 'gridCol').map(g => sayi(g, 'w') * s);
            let y = Y; const hucreler = [];
            for (const tr of cocuk(tbl, 'tr')) {
              const h = sayi(tr, 'h') * s; let x = X;
              cocuk(tr, 'tc').forEach((tc, i) => {
                const w = sut[i] || 0;
                const dol = renkCoz(ilk(ilk(tc, 'tcPr'), 'solidFill'), tema);
                if (dol) { ctx.fillStyle = dol; ctx.fillRect(x, y, w, h); }
                ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h);
                hucreler.push([ilk(tc, 'txBody'), { x: x / s, y: y / s, cx: w / s, cy: h / s }]);
                x += w;
              });
              y += h;
            }
            for (const [tb, kk] of hucreler) await metinCiz(tb, kk, null, null);
          }
        } else {
          const spPr = ilk(sp, 'spPr');
          const geo = ilk(spPr, 'prstGeom')?.getAttribute('prst') || 'rect';
          const stil = ilk(sp, 'style');
          let dolgu = ilk(spPr, 'noFill') ? null : renkCoz(ilk(spPr, 'solidFill'), tema) || (ilk(spPr, 'gradFill') ? renkCoz(bul(ilk(spPr, 'gradFill'), 'gs'), tema) : null) || (!ph && stil && !ilk(spPr, 'noFill') && sp.localName !== 'cxnSp' ? renkCoz(ilk(stil, 'fillRef'), tema) : null);
          const ln = ilk(spPr, 'ln');
          let cizgi = ln && ilk(ln, 'noFill') ? null : renkCoz(ilk(ln, 'solidFill'), tema) || (!ph && stil ? renkCoz(ilk(stil, 'lnRef'), tema) : null);
          if (ph && !ilk(spPr, 'solidFill')) dolgu = null;
          const yolCiz = () => {
            ctx.beginPath();
            if (geo === 'ellipse') ctx.ellipse(X + Wd / 2, Y + Hd / 2, Math.abs(Wd / 2), Math.abs(Hd / 2), 0, 0, 7);
            else if (geo === 'roundRect') { const r = Math.min(Wd, Hd) * .16; ctx.roundRect ? ctx.roundRect(X, Y, Wd, Hd, r) : ctx.rect(X, Y, Wd, Hd); }
            else if (geo === 'triangle') { ctx.moveTo(X + Wd / 2, Y); ctx.lineTo(X + Wd, Y + Hd); ctx.lineTo(X, Y + Hd); ctx.closePath(); }
            else if (sp.localName === 'cxnSp' || geo === 'line' || geo.includes('Connector')) { ctx.moveTo(k.fh ? X + Wd : X, k.fv ? Y + Hd : Y); ctx.lineTo(k.fh ? X : X + Wd, k.fv ? Y : Y + Hd); }
            else ctx.rect(X, Y, Wd, Hd);
          };
          if (dolgu && sp.localName !== 'cxnSp') { yolCiz(); ctx.fillStyle = dolgu; ctx.fill(); }
          if (cizgi) { yolCiz(); ctx.strokeStyle = cizgi; ctx.lineWidth = Math.max(1, sayi(ln, 'w', 12700) * s); ctx.stroke(); }
          const tx = stil ? renkCoz(ilk(stil, 'fontRef'), tema) : null;
          await metinCiz(ilk(sp, 'txBody'), k, ph, tx);
        }
        ctx.restore();
      }

      for (const p of [ms, ly, sl]) {
        if (!p) continue;
        if (p !== sl && p.x.documentElement.getAttribute('showMasterSp') === '0') continue;
        const agac = yol(p.x.documentElement, 'cSld', 'spTree');
        for (const sp of agac ? [...agac.children] : []) if (['sp', 'pic', 'grpSp', 'graphicFrame', 'cxnSp'].includes(sp.localName)) await sekilCiz(sp, p);
      }
      if (sl.x.documentElement.getAttribute('showMasterSp') === '0') { /* yalnız slayt çizildi */ }
      const baslikSp = hepsi(yol(sl.x.documentElement, 'cSld', 'spTree'), 'sp').find(sp => /title/i.test(bul(sp, 'ph')?.getAttribute('type') || ''));
      const baslik = baslikSp ? hepsi(baslikSp, 't').map(t => t.textContent).join(' ').trim() : '';
      sonuc.push({ blob: await blobla(c), oran: H / W, baslik: baslik || `Slayt ${si + 1}` });
    }
    return sonuc;
  }

  // ---------- DOCX ----------
  async function docx(buf, ilerle) {
    const z = await zipAc(buf);
    const doc = await z.xml('word/document.xml');
    if (!doc) throw new Error('DOCX içinde belge bulunamadı');
    const rel = await iliskiler(z, 'word/document.xml');
    const stiller = await z.xml('word/styles.xml');
    const num = await z.xml('word/numbering.xml');
    const govde = bul(doc, 'body');
    const sect = ilk(govde, 'sectPr') || bul(govde, 'sectPr');
    const pgW = sayi(bul(sect, 'pgSz'), 'w:w', 11906), pgH = sayi(bul(sect, 'pgSz'), 'w:h', 16838);
    const mar = bul(sect, 'pgMar');
    const W = 1240, s = W / pgW, H = pgH * s;
    const M = { l: sayi(mar, 'w:left', 1440) * s, r: sayi(mar, 'w:right', 1440) * s, t: sayi(mar, 'w:top', 1440) * s, b: sayi(mar, 'w:bottom', 1440) * s };
    const icG = W - M.l - M.r;

    // Biçemler (basedOn zinciriyle)
    const stilMap = new Map();
    hepsi(stiller, 'style').forEach(st => stilMap.set(st.getAttribute('w:styleId'), st));
    const varsayilan = { sz: sayi(bul(bul(bul(stiller, 'docDefaults'), 'rPrDefault'), 'sz'), 'w:val', 22), after: sayi(bul(bul(bul(stiller, 'docDefaults'), 'pPrDefault'), 'spacing'), 'w:after', 160), line: sayi(bul(bul(bul(stiller, 'docDefaults'), 'pPrDefault'), 'spacing'), 'w:line', 259) };
    function stilCoz(id, ozellik = {}) {
      const zincir = []; let st = stilMap.get(id), g = 0;
      while (st && g++ < 10) { zincir.unshift(st); st = stilMap.get(ilk(st, 'basedOn')?.getAttribute('w:val')); }
      for (const st of zincir) rpOku(ilk(st, 'rPr'), ozellik), ppOku(ilk(st, 'pPr'), ozellik);
      return ozellik;
    }
    function rpOku(rp, o) {
      if (!rp) return o;
      const v = (ad, ozad) => { const e = ilk(rp, ad); if (e) o[ozad] = e.getAttribute('w:val') !== '0' && e.getAttribute('w:val') !== 'false'; };
      v('b', 'b'); v('i', 'i');
      const u = ilk(rp, 'u'); if (u) o.u = u.getAttribute('w:val') !== 'none';
      const sz = ilk(rp, 'sz'); if (sz) o.sz = +sz.getAttribute('w:val');
      const c = ilk(rp, 'color'); if (c && c.getAttribute('w:val') !== 'auto') o.renk = '#' + c.getAttribute('w:val');
      const f = ilk(rp, 'rFonts'); if (f) o.font = f.getAttribute('w:ascii') || f.getAttribute('w:hAnsi') || o.font;
      const h = ilk(rp, 'highlight'); if (h) o.vurgu = h.getAttribute('w:val');
      return o;
    }
    function ppOku(pp, o) {
      if (!pp) return o;
      const jc = ilk(pp, 'jc'); if (jc) o.jc = jc.getAttribute('w:val');
      const sp = ilk(pp, 'spacing'); if (sp) { if (sp.hasAttribute('w:before')) o.before = +sp.getAttribute('w:before'); if (sp.hasAttribute('w:after')) o.after = +sp.getAttribute('w:after'); if (sp.hasAttribute('w:line')) o.line = +sp.getAttribute('w:line'); }
      const ind = ilk(pp, 'ind'); if (ind) { o.ind = sayi(ind, 'w:left', sayi(ind, 'w:start', o.ind || 0)); o.ilk = sayi(ind, 'w:firstLine', 0) - sayi(ind, 'w:hanging', 0); }
      const np = ilk(pp, 'numPr'); if (np) o.numPr = { id: ilk(np, 'numId')?.getAttribute('w:val'), lvl: +(ilk(np, 'ilvl')?.getAttribute('w:val') || 0) };
      return o;
    }
    // Numaralandırma
    const soyut = new Map(), numSoyut = new Map(), sayac = new Map();
    hepsi(num, 'abstractNum').forEach(a => soyut.set(a.getAttribute('w:abstractNumId'), a));
    hepsi(num, 'num').forEach(n => numSoyut.set(n.getAttribute('w:numId'), ilk(n, 'abstractNumId')?.getAttribute('w:val')));
    function madde(np) {
      if (!np || np.id === '0') return null;
      const a = soyut.get(numSoyut.get(np.id));
      const lv = a && cocuk(a, 'lvl').find(l => l.getAttribute('w:ilvl') === String(np.lvl));
      const fmt = ilk(lv, 'numFmt')?.getAttribute('w:val') || 'bullet';
      if (fmt === 'bullet') return ['•', '◦', '▪'][np.lvl % 3];
      const k = `${np.id}:${np.lvl}`; const n = (sayac.get(k) || 0) + 1; sayac.set(k, n);
      for (const [kk] of sayac) if (kk.startsWith(np.id + ':') && +kk.split(':')[1] > np.lvl) sayac.delete(kk);
      const metin = ilk(lv, 'lvlText')?.getAttribute('w:val') || '%1.';
      const deger = fmt === 'lowerLetter' ? String.fromCharCode(96 + n) : fmt === 'upperLetter' ? String.fromCharCode(64 + n) : fmt === 'lowerRoman' ? ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'][n - 1] || n : n;
      return metin.replace(/%\d/, deger);
    }

    const sayfalar = [];
    let c, ctx, y;
    const yeniSayfa = async () => { if (c) sayfalar.push(c); c = tuval(W, H); ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); y = M.t; };
    await yeniSayfa();
    const yer = h => { if (y + h > H - M.b && y > M.t + 1) { sayfalar.push(c); c = tuval(W, H); ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); y = M.t; } };

    function paragrafParca(p, pst) {
      const parcalar = []; const resimler = []; let sayfaKir = false;
      const yuru = el => {
        for (const n of el.children) {
          if (n.localName === 'r') {
            const o = rpOku(ilk(n, 'rPr'), { ...pst, ...(ilk(ilk(n, 'rPr'), 'rStyle') ? stilCoz(ilk(ilk(n, 'rPr'), 'rStyle').getAttribute('w:val'), {}) : {}) });
            const boy = (o.sz || varsayilan.sz) * 10 * s; // 1 yarım punto = 10 twip
            const font = `${o.i ? 'italic ' : ''}${o.b ? '700 ' : ''}${boy}px ${aile(o.font)}`;
            for (const k of n.children) {
              if (k.localName === 't') parcalar.push({ m: k.textContent, font, renk: o.renk || '#111', alti: o.u, boy });
              else if (k.localName === 'tab') parcalar.push({ m: '    ', font, renk: '#111', boy });
              else if (k.localName === 'br') { if (k.getAttribute('w:type') === 'page') sayfaKir = true; else parcalar.push({ m: '\n', font, boy }); }
              else if (k.localName === 'drawing' || k.localName === 'pict') {
                const blip = bul(k, 'blip'); const ext = bul(k, 'extent');
                if (blip) resimler.push({ hedef: rel.get(rid(blip))?.hedef, cx: sayi(ext, 'cx', 0), cy: sayi(ext, 'cy', 0) });
              }
            }
          } else if (['hyperlink', 'ins', 'smartTag', 'sdt', 'sdtContent', 'fldSimple', 'customXml'].includes(n.localName)) yuru(n);
        }
      };
      yuru(p);
      return { parcalar, resimler, sayfaKir };
    }

    async function paragrafCiz(p, x0, gen, yalnizOlc) {
      const pp = ilk(p, 'pPr');
      const pst = stilCoz(ilk(pp, 'pStyle')?.getAttribute('w:val') || 'Normal', { after: varsayilan.after, line: varsayilan.line });
      ppOku(pp, pst); rpOku(ilk(pp, 'rPr'), {});
      const { parcalar, resimler, sayfaKir } = paragrafParca(p, pst);
      const mad = madde(pst.numPr);
      const ind = (pst.ind || (mad ? 720 * ((pst.numPr?.lvl || 0) + 1) : 0)) * s;
      const sat = satirla(ctx, parcalar.length ? parcalar : [{ m: '', font: `${varsayilan.sz * 10 * s}px sans-serif`, boy: varsayilan.sz * 10 * s }], gen - ind, pr => (pr.boy || varsayilan.sz * 10 * s) * 1.2 * (pst.line || 240) / 240);
      const once = (pst.before || 0) * s, sonra = (pst.after ?? varsayilan.after) * s;
      if (yalnizOlc) return once + sat.reduce((t, x) => t + x.yuk, 0) + sonra;
      if (sayfaKir) yer(1e9);
      y += once;
      sat.forEach((sa, i) => {
        yer(sa.yuk);
        const asc = sa.yuk * .78;
        if (i === 0 && mad && parcalar.length) { ctx.font = parcalar[0].font; ctx.fillStyle = '#111'; ctx.fillText(mad, x0 + ind - 300 * s - ctx.measureText(mad).width / 2, y + asc); }
        satirCiz(ctx, sa, x0 + ind, y + asc, pst.jc, gen - ind);
        y += sa.yuk;
      });
      for (const r of resimler) {
        const im = await resimYukle(z, r.hedef);
        if (!im) continue;
        let w = r.cx ? r.cx / 635 * s : im.width, h = r.cy ? r.cy / 635 * s : im.height;
        if (w > gen) { h *= gen / w; w = gen; }
        if (h > H - M.t - M.b) { w *= (H - M.t - M.b) / h; h = H - M.t - M.b; }
        yer(h);
        ctx.drawImage(im, pst.jc === 'center' ? x0 + (gen - w) / 2 : x0, y, w, h); y += h + 6;
      }
      y += sonra;
    }

    async function tabloCiz(tbl) {
      const sut = hepsi(ilk(tbl, 'tblGrid'), 'gridCol').map(g => sayi(g, 'w:w') * s);
      const top = sut.reduce((a, b) => a + b, 0) || icG;
      const olc = top > icG ? icG / top : 1;
      for (const tr of cocuk(tbl, 'tr')) {
        const hucre = cocuk(tr, 'tc');
        // Satır yüksekliğini ölç
        let h = 0, si = 0;
        const gen = hucre.map(tc => { const sp = sayi(bul(tc, 'gridSpan'), 'w:val', 1); let w = 0; for (let k = 0; k < sp; k++) w += (sut[si++] || 0) * olc; return w; });
        for (let i = 0; i < hucre.length; i++) {
          let hh = 0; for (const p of cocuk(hucre[i], 'p')) hh += await paragrafCiz(p, 0, gen[i] - 12, true);
          h = Math.max(h, hh + 8);
        }
        yer(h);
        let x = M.l;
        for (let i = 0; i < hucre.length; i++) {
          const dol = ilk(ilk(hucre[i], 'tcPr'), 'shd')?.getAttribute('w:fill');
          if (dol && dol !== 'auto') { ctx.fillStyle = '#' + dol; ctx.fillRect(x, y, gen[i], h); }
          ctx.strokeStyle = '#999'; ctx.lineWidth = 1; ctx.strokeRect(x, y, gen[i], h);
          const yy = y; y += 4;
          for (const p of cocuk(hucre[i], 'p')) await paragrafCiz(p, x + 6, gen[i] - 12);
          y = yy; x += gen[i];
        }
        y += h;
      }
      y += 200 * s;
    }

    const bloklar = [...govde.children];
    for (let i = 0; i < bloklar.length; i++) {
      const b = bloklar[i];
      ilerle?.(i + 1, bloklar.length);
      if (b.localName === 'p') await paragrafCiz(b, M.l, icG);
      else if (b.localName === 'tbl') await tabloCiz(b);
      else if (b.localName === 'sdt') for (const p of hepsi(b, 'p')) await paragrafCiz(p, M.l, icG);
    }
    sayfalar.push(c);
    const sonuc = [];
    for (let i = 0; i < sayfalar.length; i++) sonuc.push({ blob: await blobla(sayfalar[i]), oran: H / W, baslik: `Sayfa ${i + 1}` });
    return sonuc;
  }

  const SEMBOL = { 'Ø': '➢', '§': '▪', 'q': '❑', 'ü': '✓', 'n': '■', 'l': '●', 'v': '❖', 'Ü': '✔', 'ð': '➔', 'à': '→', 'ê': '➢', '': '•', '·': '•', 'o': '○', 'w': '◆', 'u': '◆' };
  // ---------- pdf.js (onaylı sürüm, deneme/ipad/vendor'dan) ----------
  let pdfjsSoz;
  function pdfjsYukle() {
    if (!pdfjsSoz) pdfjsSoz = import('./vendor/pdfjs/pdf.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.mjs', location.href).href; return m; });
    return pdfjsSoz;
  }
  async function pdfAc(veri) {
    const pdfjs = await pdfjsYukle();
    const taban = new URL('./vendor/pdfjs/', location.href).href;
    const buf = veri instanceof Blob ? await veri.arrayBuffer() : veri;
    const gorev = pdfjs.getDocument({ data: new Uint8Array(buf), cMapUrl: taban + 'cmaps/', cMapPacked: true, standardFontDataUrl: taban + 'standard_fonts/', wasmUrl: taban + 'wasm/', iccUrl: taban + 'iccs/', isEvalSupported: false });
    const doc = await gorev.promise;
    doc.kapat = () => gorev.destroy();
    return doc;
  }
  // Sayfayı verilen genişlikte tuvale çizer
  async function pdfSayfaCiz(doc, n, genislik) {
    const sf = await doc.getPage(n);
    const v0 = sf.getViewport({ scale: 1 });
    const v = sf.getViewport({ scale: genislik / v0.width });
    const c = tuval(v.width, v.height), ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await sf.render({ canvasContext: ctx, viewport: v }).promise;
    sf.cleanup();
    return c;
  }
  async function pdfOranlar(doc) {
    const o = [];
    for (let i = 1; i <= doc.numPages; i++) { const v = (await doc.getPage(i)).getViewport({ scale: 1 }); o.push(v.height / v.width); }
    return o;
  }

  // ---------- PDF yazıcı: JPEG sayfalardan PDF üretir (bağımlılıksız) ----------
  // sayfalar: [{ jpeg: Blob, w, h (piksel), oran }]
  async function pdfYaz(sayfalar, baslik = 'TipNot') {
    const te = new TextEncoder(), parcalar = [], ofs = [];
    let boy = 0;
    const yaz = x => { const u = typeof x === 'string' ? te.encode(x) : x; parcalar.push(u); boy += u.length; };
    const nesne = (no, govde) => { ofs[no] = boy; yaz(`${no} 0 obj\n`); govde(); yaz('\nendobj\n'); };
    yaz('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const n = sayfalar.length, kids = [];
    for (let i = 0; i < n; i++) kids.push(`${3 + i * 3} 0 R`);
    nesne(1, () => yaz('<< /Type /Catalog /Pages 2 0 R >>'));
    nesne(2, () => yaz(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${n} >>`));
    for (let i = 0; i < n; i++) {
      const sp = sayfalar[i], no = 3 + i * 3;
      const gPt = sp.oran > 1 ? 595.28 : 841.89, yPt = +(gPt * sp.oran).toFixed(2);
      const icerik = `q ${gPt} 0 0 ${yPt} 0 0 cm /Im0 Do Q`;
      const jpeg = new Uint8Array(await sp.jpeg.arrayBuffer());
      nesne(no, () => yaz(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${gPt} ${yPt}] /Resources << /XObject << /Im0 ${no + 1} 0 R >> >> /Contents ${no + 2} 0 R >>`));
      nesne(no + 1, () => { yaz(`<< /Type /XObject /Subtype /Image /Width ${sp.w} /Height ${sp.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`); yaz(jpeg); yaz('\nendstream'); });
      nesne(no + 2, () => yaz(`<< /Length ${icerik.length} >>\nstream\n${icerik}\nendstream`));
    }
    const bilgi = 3 + n * 3;
    const pdfMetin = t => '(' + t.replace(/[\\()]/g, '\\$&').replace(/[^\x20-\x7e]/g, c => ({ 'ç': 'c', 'Ç': 'C', 'ğ': 'g', 'Ğ': 'G', 'ı': 'i', 'İ': 'I', 'ö': 'o', 'Ö': 'O', 'ş': 's', 'Ş': 'S', 'ü': 'u', 'Ü': 'U' }[c] || '?')) + ')';
    nesne(bilgi, () => yaz(`<< /Producer (TipNot) /Title ${pdfMetin(baslik)} >>`));
    const xref = boy;
    let x = `xref\n0 ${bilgi + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= bilgi; i++) x += String(ofs[i]).padStart(10, '0') + ' 00000 n \n';
    yaz(x + `trailer\n<< /Size ${bilgi + 1} /Root 1 0 R /Info ${bilgi} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parcalar, { type: 'application/pdf' });
  }

  // Tuvali JPEG sayfa girdisine çevir
  async function tuvaldenSayfa(c, kalite = .9) {
    const jpeg = await new Promise(r => c.toBlob(r, 'image/jpeg', kalite));
    return { jpeg, w: c.width, h: c.height, oran: c.height / c.width };
  }

  // ---------- ZIP yazıcı (sıkıştırmasız, bağımlılıksız) ----------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  async function zipYaz(dosyalar) {
    const te = new TextEncoder(), parcalar = [], merkez = [];
    let ofs = 0;
    for (const d of dosyalar) {
      const veri = new Uint8Array(await d.blob.arrayBuffer()), ad = te.encode(d.ad), crc = crc32(veri);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, crc, true);
      h.setUint32(18, veri.length, true); h.setUint32(22, veri.length, true); h.setUint16(26, ad.length, true);
      const m = new DataView(new ArrayBuffer(46));
      m.setUint32(0, 0x02014b50, true); m.setUint16(4, 20, true); m.setUint16(6, 20, true); m.setUint16(8, 0x0800, true); m.setUint32(16, crc, true);
      m.setUint32(20, veri.length, true); m.setUint32(24, veri.length, true); m.setUint16(28, ad.length, true); m.setUint32(42, ofs, true);
      parcalar.push(h, ad, veri); merkez.push(m, ad);
      ofs += 30 + ad.length + veri.length;
    }
    const mBoy = merkez.reduce((t, x) => t + x.byteLength, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, dosyalar.length, true); e.setUint16(10, dosyalar.length, true); e.setUint32(12, mBoy, true); e.setUint32(16, ofs, true);
    return new Blob([...parcalar, ...merkez, e], { type: 'application/zip' });
  }

  // ---------- Dönüştürme sağlayıcısı ----------
  // Varsayılan: cihazda (yerel). Geliştirici lisansı/anahtar alınınca Aksesuarlar → Dönüştürücü ayarlarından
  // "ConvertAPI" ya da "Kendi sunucum" seçilir; dosya oraya gönderilir, dönen PDF kullanılır.
  const SAGLAYICI_ANAHTAR = 'tipnot.saglayici';
  function saglayici() { try { return JSON.parse(localStorage.getItem(SAGLAYICI_ANAHTAR)) || { tur: 'yerel' }; } catch { return { tur: 'yerel' }; } }
  function saglayiciKaydet(a) { localStorage.setItem(SAGLAYICI_ANAHTAR, JSON.stringify(a)); }
  const pdfMi = async b => { const u = new Uint8Array(await b.slice(0, 5).arrayBuffer()); return String.fromCharCode(...u) === '%PDF-'; };
  async function saglayiciCevir(dosya, a) {
    const uz = dosya.name.split('.').pop().toLowerCase();
    let pdfBlob;
    if (a.tur === 'convertapi') {
      // ConvertAPI REST: POST /convert/{biçim}/to/pdf, Bearer anahtar, yanıtta Files[0].FileData (base64)
      const fd = new FormData(); fd.append('File', dosya); fd.append('StoreFile', 'false');
      const r = await fetch(`https://v2.convertapi.com/convert/${uz}/to/pdf`, { method: 'POST', headers: { Authorization: `Bearer ${a.anahtar}` }, body: fd });
      if (!r.ok) throw new Error(`SAGLAYICI ${r.status}`);
      const j = await r.json(), b64 = j?.Files?.[0]?.FileData;
      if (!b64) throw new Error('SAGLAYICI yanıt');
      pdfBlob = new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: 'application/pdf' });
    } else if (a.tur === 'sunucu') {
      // Kendi sunucun: dosyayı "file" alanıyla alır, PDF döndürür (anahtar sunucuda saklanır)
      const fd = new FormData(); fd.append('file', dosya);
      const r = await fetch(a.adres, { method: 'POST', headers: a.anahtar ? { Authorization: `Bearer ${a.anahtar}` } : {}, body: fd });
      if (!r.ok) throw new Error(`SAGLAYICI ${r.status}`);
      pdfBlob = await r.blob();
    } else throw new Error('SAGLAYICI yok');
    if (!(await pdfMi(pdfBlob))) throw new Error('SAGLAYICI pdf değil');
    return pdfBlob;
  }

  // Her dosyayı tek biçime (PDF) çevirir. Dönüş: { pdf: Blob, basliklar: [], kaynak: 'pdf'|'yerel'|'saglayici', uyari }
  async function pdfeCevir(dosya, ilerle) {
    const ad = dosya.name.toLowerCase();
    const eski = /\.(ppt|doc|pps|pot|dot|xls|odp|odt|key|pages|rtf)$/.test(ad);
    const ofis = /\.(pptx|ppsx|potx|docx|dotx)$/.test(ad);
    if (ad.endsWith('.pdf') || dosya.type === 'application/pdf') return { pdf: dosya, basliklar: [], kaynak: 'pdf' };
    const a = saglayici();
    let uyari = '';
    if ((ofis || eski) && a.tur !== 'yerel') {
      try { ilerle?.(0, 0, 'Sağlayıcıda dönüştürülüyor'); return { pdf: await saglayiciCevir(dosya, a), basliklar: [], kaynak: 'saglayici' }; }
      catch (e) { console.warn(e); uyari = 'Sağlayıcıya ulaşılamadı, cihazda dönüştürüldü'; if (eski) throw new Error('ESKI'); }
    }
    if (eski) throw new Error('ESKI');
    if (!ofis) throw new Error('DESTEK');
    const buf = await dosya.arrayBuffer();
    const sayfalar = /\.(pptx|ppsx|potx)$/.test(ad) ? await pptx(buf, ilerle) : await docx(buf, ilerle);
    const girdiler = [];
    for (const s of sayfalar) {
      const im = await createImageBitmap(s.blob);
      girdiler.push({ jpeg: s.blob, w: im.width, h: im.height, oran: s.oran }); im.close?.();
    }
    return { pdf: await pdfYaz(girdiler, dosya.name.replace(/\.[^.]+$/, '')), basliklar: sayfalar.map(s => s.baslik), kaynak: 'yerel', uyari };
  }

  window.TipNotIceAktar = { pdfeCevir, pdfAc, pdfSayfaCiz, pdfOranlar, pdfYaz, tuvaldenSayfa, zipYaz, zipAc, saglayici, saglayiciKaydet };
})();
