// TipNot kalem motoru: saf hesap + canvas çizimi, bağımlılık yok.
'use strict';

const PI = Math.PI;
const sonlu = (v) => typeof v === 'number' && isFinite(v);
const sinirla = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------- 1. One Euro filtresi ----------
function yeniTekFiltre(minKesim, beta, dKesim) {
  let var_ = false, xo = 0, dxo = 0, to = 0;
  const alfa = (kesim, dt) => { const tau = 1 / (2 * PI * kesim); return 1 / (1 + tau / dt); };
  return {
    f(x, t) {
      if (!var_) { var_ = true; xo = x; dxo = 0; to = t; return x; }
      const dt = Math.max(1, t - to) / 1000; // en az 1 ms
      const dx = (x - xo) / dt;
      dxo += alfa(dKesim, dt) * (dx - dxo);
      const kesim = minKesim + beta * Math.abs(dxo);
      xo += alfa(kesim, dt) * (x - xo);
      if (t > to) to = t; else to += 1;
      return xo;
    },
    sifirla() { var_ = false; },
  };
}

function yeniFiltre({ minKesim = 1.0, beta = 0.02, dKesim = 1.0 } = {}) {
  let fx = yeniTekFiltre(minKesim, beta, dKesim);
  let fy = yeniTekFiltre(minKesim, beta, dKesim);
  return {
    filtrele(x, y, tMs) {
      if (!sonlu(tMs)) tMs = 0;
      return [fx.f(x, tMs), fy.f(y, tMs)];
    },
    sifirla() { fx.sifirla(); fy.sifirla(); },
  };
}

// ---------- 2. Hız -> basınç (fare/parmak) ----------
function hizBasinci(oncekiBasinc, mesafePx, dtMs) {
  const dt = Math.max(1, sonlu(dtMs) ? dtMs : 1);
  const v = Math.max(0, sonlu(mesafePx) ? mesafePx : 0) / dt; // px/ms
  const hedef = 0.25 + 0.35 * Math.exp(-v / 1.2); // durgun 0.6, çok hızlı 0.25
  if (!sonlu(oncekiBasinc)) return sinirla(hedef, 0, 1);
  const k = 1 - Math.exp(-dt / 70); // zıplamayı yumuşat
  return sinirla(oncekiBasinc + (hedef - oncekiBasinc) * k, 0, 1);
}

// ---------- 3. Anahat ----------
// Yay noktalarını diziye ekler (merkez cx,cy; yarıçap r; başlangıç açısı a0; süpürme d).
function yayEkle(o, cx, cy, r, a0, d, adim) {
  for (let k = 0; k <= adim; k++) {
    const a = a0 + (d * k) / adim;
    o.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
}

function daire(cx, cy, r) {
  const o = [];
  const n = sinirla(Math.ceil(r * 2) + 8, 12, 32);
  for (let k = 0; k < n; k++) {
    const a = (2 * PI * k) / n;
    o.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return o;
}

function anahat(noktalar, ayar) {
  ayar = ayar || {};
  const boyut = sonlu(ayar.boyut) && ayar.boyut > 0 ? ayar.boyut : 4;
  const incelme = sinirla(sonlu(ayar.incelme) ? ayar.incelme : 0, 0, 1);
  const carpan = sonlu(ayar.carpan) && ayar.carpan > 0 ? ayar.carpan : 1; // basınç 1'deki genişlik katı
  const bas = Math.max(0, ayar.basTaper || 0);
  const son = ayar.bitti === false ? 0 : Math.max(0, ayar.sonTaper || 0);
  const yuvarlak = ayar.uc !== 'duz';
  const ucAci = sonlu(ayar.uc_aci) ? ayar.uc_aci : null;
  const yar = boyut / 2;
  const minMes = boyut * 0.1;

  // Yakın noktaları ele, geçersizleri at
  const X = [], Y = [], P = [];
  for (let i = 0; i < (noktalar ? noktalar.length : 0); i++) {
    const q = noktalar[i];
    if (!q || !sonlu(q[0]) || !sonlu(q[1])) continue;
    const p = sonlu(q[2]) ? sinirla(q[2], 0, 1) : 0.5;
    const m = X.length;
    if (m > 0 && Math.hypot(q[0] - X[m - 1], q[1] - Y[m - 1]) < minMes) {
      // son nokta çok yakınsa sonuncuyu ona taşı (çizim ucu kaybolmasın)
      if (i === noktalar.length - 1 && m > 1) { X[m - 1] = q[0]; Y[m - 1] = q[1]; P[m - 1] = p; }
      continue;
    }
    X.push(q[0]); Y.push(q[1]); P.push(p);
  }
  const n = X.length;
  if (n === 0) return [];
  const genislik = (p) => (1 - incelme + incelme * p) * carpan;
  if (n === 1) return daire(X[0], Y[0], Math.max(0.05, yar * genislik(P[0])));

  // Parça yönleri ve uzunlukları
  const dx = new Float64Array(n - 1), dy = new Float64Array(n - 1), L = new Float64Array(n - 1);
  const ks = new Float64Array(n); // birikimli uzaklık
  for (let i = 0; i < n - 1; i++) {
    const ux = X[i + 1] - X[i], uy = Y[i + 1] - Y[i];
    const l = Math.hypot(ux, uy) || 1e-9;
    dx[i] = ux / l; dy[i] = uy / l; L[i] = l;
    ks[i + 1] = ks[i] + l;
  }
  const toplam = ks[n - 1];

  // Basıncı çift yönlü yumuşat
  const ps = Float64Array.from(P);
  for (let i = 1; i < n; i++) ps[i] = ps[i - 1] + (ps[i] - ps[i - 1]) * 0.45;
  for (let i = n - 2; i >= 0; i--) ps[i] = ps[i + 1] + (ps[i] - ps[i + 1]) * 0.45;

  // Genişlik (yarıçap) dizisi
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let c = genislik(ps[i]);
    if (ucAci !== null) {
      const ax = (i > 0 ? dx[i - 1] : 0) + (i < n - 1 ? dx[i] : 0);
      const ay = (i > 0 ? dy[i - 1] : 0) + (i < n - 1 ? dy[i] : 0);
      const ang = Math.atan2(ay, ax);
      c *= 0.45 + 0.55 * Math.abs(Math.sin(ang - ucAci));
    }
    w[i] = c;
  }
  // Ani sıçramayı sınırla (parça uzunluğuna oranla), iki yönde
  const lim = 0.5 / 1; // genişlik katı değişimi / yarıçap başına parça
  for (let i = 1; i < n; i++) {
    const m = Math.max(0.15, (L[i - 1] / yar) * lim);
    w[i] = sinirla(w[i], w[i - 1] - m, w[i - 1] + m);
  }
  for (let i = n - 2; i >= 0; i--) {
    const m = Math.max(0.15, (L[i] / yar) * lim);
    w[i] = sinirla(w[i], w[i + 1] - m, w[i + 1] + m);
  }
  // Taper: kısa çizgide iki ucu orantılı küçült
  let bt = bas, st = son;
  if (bt + st > toplam && bt + st > 0) { const k = toplam / (bt + st); bt *= k; st *= k; }
  const r = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let f = 1;
    if (bt > 0 && ks[i] < bt) f = Math.min(f, Math.sin((ks[i] / bt) * PI / 2));
    const kalan = toplam - ks[i];
    if (st > 0 && kalan < st) f = Math.min(f, Math.sin((kalan / st) * PI / 2));
    // İnce kısımlar 0,3 px altına inip kesik görünmesin (uç incelmesi hariç)
    r[i] = Math.max(f < 1 ? 0.02 : Math.min(0.3, yar), yar * w[i] * f);
  }

  const sol = [], sag = [];
  const SIVRI = 0.5; // bu açıdan büyük dönüşte yuvarlak birleşim (rad)
  for (let i = 0; i < n; i++) {
    let d0x, d0y, d1x, d1y;
    if (i === 0) { d0x = d1x = dx[0]; d0y = d1y = dy[0]; }
    else if (i === n - 1) { d0x = d1x = dx[n - 2]; d0y = d1y = dy[n - 2]; }
    else { d0x = dx[i - 1]; d0y = dy[i - 1]; d1x = dx[i]; d1y = dy[i]; }
    const cross = d0x * d1y - d0y * d1x;
    const dot = d0x * d1x + d0y * d1y;
    const tur = Math.atan2(cross, dot); // işaretli dönüş açısı
    const ri = r[i], x = X[i], y = Y[i];
    const n0x = -d0y, n0y = d0x, n1x = -d1y, n1y = d1x;
    if (Math.abs(tur) < SIVRI) {
      // hafif dönüş: ortalama normal, kısa miter
      let mx = n0x + n1x, my = n0y + n1y;
      const ml = Math.hypot(mx, my) || 1;
      mx /= ml; my /= ml;
      const mit = 1 / Math.max(0.8, mx * n0x + my * n0y);
      sol.push([x + mx * ri * mit, y + my * ri * mit]);
      sag.push([x - mx * ri * mit, y - my * ri * mit]);
    } else {
      // keskin dönüş: dış tarafa yay, iç tarafa merkezden geçen üçlü
      const adim = Math.max(1, Math.ceil(Math.abs(tur) / 1.05));
      const a0 = Math.atan2(n0y, n0x);
      const yay = [];
      // iç taraf: parçalar yeterince uzunsa tek miter noktası, değilse merkezden geçen üçlü
      const yarim = Math.abs(tur) / 2;
      const kisa = Math.min(L[i - 1], L[i]);
      const tek = Math.abs(tur) < 2.8 && ri * Math.tan(yarim) <= 0.9 * kisa;
      let mx = n0x + n1x, my = n0y + n1y;
      const ml = Math.hypot(mx, my) || 1;
      mx /= ml; my /= ml;
      const mi = ri / Math.cos(yarim);
      const ic = tek ? [[x + mx * mi, y + my * mi]]
        : [[x + n0x * ri, y + n0y * ri], [x, y], [x + n1x * ri, y + n1y * ri]];
      if (cross > 0) {
        // sol iç, sağ dış (yay)
        for (const q of ic) sol.push(q);
        yayEkle(yay, x, y, ri, a0 + PI, tur, adim);
        for (const q of yay) sag.push(q);
      } else {
        // sağ iç, sol dış
        for (const q of ic) sag.push([2 * x - q[0], 2 * y - q[1]]);
        yayEkle(yay, x, y, ri, a0, tur, adim);
        for (const q of yay) sol.push(q);
      }
    }
  }

  const o = sol;
  // Bitiş ucu
  const ex = X[n - 1], ey = Y[n - 1], er = r[n - 1];
  const sdx = dx[n - 2], sdy = dy[n - 2];
  if (yuvarlak && er > 0.2) {
    const adim = sinirla(Math.ceil(er * 1.2) + 3, 4, 10);
    const s = [];
    yayEkle(s, ex, ey, er, Math.atan2(sdx, -sdy), -PI, adim);
    for (let k = 1; k < s.length - 1; k++) o.push(s[k]);
  }
  // sağ kenarı geri yönde ekle
  for (let i = sag.length - 1; i >= 0; i--) o.push(sag[i]);
  const bx = X[0], by = Y[0], br = r[0];
  if (yuvarlak && br > 0.2) {
    const adim = sinirla(Math.ceil(br * 1.2) + 3, 4, 10);
    const s = [];
    yayEkle(s, bx, by, br, Math.atan2(-dx[0], dy[0]), -PI, adim);
    for (let k = 1; k < s.length - 1; k++) o.push(s[k]);
  }
  return o;
}

// ---------- 4. Yol çizimi ----------
function yolCiz(ctx, cokgen) {
  const m = cokgen ? cokgen.length : 0;
  if (m < 3) return;
  ctx.beginPath();
  const orta = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const b0 = orta(cokgen[m - 1], cokgen[0]);
  ctx.moveTo(b0[0], b0[1]);
  for (let i = 0; i < m; i++) {
    const c = cokgen[i], o = orta(c, cokgen[(i + 1) % m]);
    ctx.quadraticCurveTo(c[0], c[1], o[0], o[1]);
  }
  ctx.closePath();
  ctx.fill();
}

// ---------- 5. Kayıt çizimi ----------
const TIPLER = {
  ballpoint: (b) => ({ boyut: b, incelme: 0.15, basTaper: b, sonTaper: b, uc: 'yuvarlak' }),
  fountain: (b) => ({ boyut: b, incelme: 0.6, basTaper: b * 2, sonTaper: b * 3, uc: 'yuvarlak', uc_aci: -PI / 4 }),
  brush: (b) => ({ boyut: b, incelme: 0.9, basTaper: b * 4, sonTaper: b * 6, uc: 'yuvarlak', carpan: 2.4 }),
  vurgu: (b) => ({ boyut: b, incelme: 0, basTaper: 0, sonTaper: 0, uc: 'duz' }),
};

// Uzun parçaları Hermite eğrisiyle sıklaştır (hızlı çizimde köşeleşmesin).
// Teğet, köşe keskinleştikçe sönümlenir; böylece dönüşlerde taşma olmaz.
function sikilastir(p, boyut) {
  if (p.length < 3) return p;
  const m = p.length;
  const tx = new Float64Array(m), ty = new Float64Array(m);
  for (let i = 1; i < m - 1; i++) {
    const ax = p[i][0] - p[i - 1][0], ay = p[i][1] - p[i - 1][1];
    const bx = p[i + 1][0] - p[i][0], by = p[i + 1][1] - p[i][1];
    const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
    const cs = Math.max(0, (ax * bx + ay * by) / (la * lb)); // 0 (keskin) .. 1 (düz)
    const k = cs * cs * 0.5;
    tx[i] = (p[i + 1][0] - p[i - 1][0]) * k;
    ty[i] = (p[i + 1][1] - p[i - 1][1]) * k;
  }
  const o = [p[0]];
  for (let i = 0; i < m - 1; i++) {
    const b = p[i], c = p[i + 1];
    const l = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const k = Math.min(8, Math.floor(l / (boyut * 1.5)));
    for (let j = 1; j <= k; j++) {
      const t = j / (k + 1), t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      o.push([
        h00 * b[0] + h10 * tx[i] + h01 * c[0] + h11 * tx[i + 1],
        h00 * b[1] + h10 * ty[i] + h01 * c[1] + h11 * ty[i + 1],
        b[2] + (c[2] - b[2]) * t]);
    }
    o.push(c);
  }
  return o;
}

function kayitCiz(ctx, cz, W, bitti, ek) {
  if (!cz || !cz.n) return;
  let dizi = cz.n;
  if (ek && ek.length) dizi = dizi.concat(ek);
  if (!dizi.length) return;
  const boyut = Math.max(0.1, (cz.k || 4) * W / 1000);
  const tip = TIPLER[cz.tip] ? cz.tip : (cz.tur === 'vurgu' ? 'vurgu' : 'ballpoint');
  const px = dizi.map((q) => [q[0] * W, q[1] * W, q.length > 2 ? q[2] : 0.5]);
  const ayar = TIPLER[tip](boyut);
  ayar.bitti = bitti;
  const cokgen = anahat(sikilastir(px, boyut), ayar);
  ctx.save();
  ctx.fillStyle = cz.renk || '#000000';
  if (tip === 'vurgu') {
    ctx.globalAlpha = 0.38;
    ctx.globalCompositeOperation = 'multiply';
  }
  yolCiz(ctx, cokgen);
  ctx.restore();
}

function ciz(ctx, cz, W) { kayitCiz(ctx, cz, W, true, null); }
function cizCanli(ctx, cz, W, tahmin) { kayitCiz(ctx, cz, W, false, tahmin); }

const API = { yeniFiltre, hizBasinci, anahat, yolCiz, ciz, cizCanli };
if (typeof window !== 'undefined') window.TipNotKalem = API;
if (typeof module !== 'undefined') module.exports = API;
