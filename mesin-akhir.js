/* Amajing Pembersih Suara — tahap akhir (mastering ucapan).
 * campur asli+stem -> high-pass -> notch dengung -> de-esser -> EQ -> kompresor -> loudness BS.1770 -> limiter true peak.
 * Semua bertahap per blok, jadi file panjang tidak perlu dimuat utuh. Butuh dsp.js (FFT & biquad).
 */
(function (root) {
  'use strict';
  var DSP = typeof module !== 'undefined' && module.exports ? require('./dsp.js') : root.DSP;
  var Biquad = DSP.Biquad, TAU = Math.PI * 2, BLOK = 1 << 15;
  function dB(x) { return 10 * Math.log10(x + 1e-20); }
  var PLAFON = -1.35; // dBTP untuk WAV
  var PLAFON_MP3 = -2.75; // kompresi MP3 terukur menambah puncak sampai 1,3 dB (uji/v2/mp3.cjs)
  function lin(d) { return Math.pow(10, d / 20); }
  function tidur() { return new Promise(function (r) { setTimeout(r, 0); }); }

  // ------------------------------------------------------------ filter
  function eq(tipe, fs, f, Q, g) {
    var A = Math.pow(10, g / 40), w = TAU * f / fs, c = Math.cos(w), al = Math.sin(w) / (2 * Q), b0, b1, b2, a0, a1, a2, q = 2 * Math.sqrt(A) * al;
    if (tipe === 'peak') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = b1; a2 = 1 - al / A; }
    else if (tipe === 'ap') { b0 = a2 = 1 - al; b1 = a1 = -2 * c; b2 = a0 = 1 + al; }
    else if (tipe === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
    else {
      var t = tipe === 'low' ? 1 : -1;
      b0 = A * ((A + 1) - t * (A - 1) * c + q); b1 = t * 2 * A * ((A - 1) - t * (A + 1) * c); b2 = A * ((A + 1) - t * (A - 1) * c - q);
      a0 = (A + 1) + t * (A - 1) * c + q; a1 = -t * 2 * ((A - 1) + t * (A + 1) * c); a2 = (A + 1) + t * (A - 1) * c - q;
    }
    return new Biquad(b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0);
  }
  var EQ = {
    natural: [],
    hangat: [['low', 180, 0.7, 2.5], ['peak', 3200, 0.9, -1], ['high', 8000, 0.7, -2]],
    jernih: [['peak', 300, 1, -2.5], ['peak', 3500, 0.8, 2.5], ['high', 9000, 0.7, 2]]
  };

  // ------------------------------------------------------------ interpolasi 8x untuk true peak
  var TAP = 64, NF = 7, FASE = [1, 2, 3, 4, 5, 6, 7].map(function (f) {
    var h = new Float64Array(TAP), s = 0, i;
    for (i = 0; i < TAP; i++) {
      var x = i - (TAP / 2 - 1) - f / 8, w = 0.5 + 0.5 * Math.cos(Math.PI * x / (TAP / 2 + 0.25));
      h[i] = Math.sin(Math.PI * x) / (Math.PI * x) * w; s += h[i];
    }
    for (i = 0; i < TAP; i++) h[i] /= s;
    return h;
  });
  var BATAS = 0; FASE.forEach(function (h) { var s = 0; h.forEach(function (v) { s += Math.abs(v); }); BATAS = Math.max(BATAS, s); });
  // puncak |x| di antara sampel i dan i+1 (termasuk sampel i)
  function puncakAntar(x, i) {
    var m = Math.abs(x[i]), b = i - TAP / 2 + 1;
    for (var f = 0; f < NF; f++) {
      var h = FASE[f], s = 0;
      for (var j = 0; j < TAP; j++) s += h[j] * x[b + j];
      if (s < 0) s = -s; if (s > m) m = s;
    }
    return m;
  }

  // puncak antar-sampel mustahil jauh di atas tetangganya untuk sinyal nyata; 1,5x (3,5 dB) dipakai sebagai saringan cepat
  var DEKAT = 1.5;
  function puncakBlok(b, i, e, p) {
    for (var j = i; j < e; j++) {
      var u = b[j], v = b[j + 1]; if (u < 0) u = -u; if (v < 0) v = -v; if (v > u) u = v;
      if (u * DEKAT > p) { v = puncakAntar(b, j); if (v > p) p = v; }
    }
    return p;
  }
  function antarCepat(b, j, p) { // nilai pasti hanya bila mungkin melewati p
    var u = b[j], v = b[j + 1]; if (u < 0) u = -u; if (v < 0) v = -v; if (v > u) u = v;
    return u * DEKAT > p ? puncakAntar(b, j) : u;
  }
  function jumlahKuadrat(x, a, b) { var s = 0; for (var i = a; i < b; i++) s += x[i] * x[i]; return s; }
  function tanjakan(x, a, m, g0, g1) { var d = (g1 - g0) / m, g = g0; for (var i = a; i < a + m; i++) { g += d; x[i] *= g; } }
  function tambahPita(x, y, a, m, g0, g1) { var d = (g1 - g0) / m, g = g0 - 1; for (var i = a; i < a + m; i++) { g += d; x[i] += g * y[i]; } }

  // ------------------------------------------------------------ meter loudness ITU-R BS.1770-4 + true peak
  function filterK(sr) {
    var f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196, K = Math.tan(Math.PI * f0 / sr);
    var Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
    var a = new Biquad((Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0);
    f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan(Math.PI * f0 / sr); a0 = 1 + K / Q + K * K;
    return [a, new Biquad(1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0)];
  }
  // bobot = 2 kalau satu channel mewakili L dan R yang identik
  function Meter(sr, nch, bobot, tp, tanpaK) {
    this.tanpaK = !!tanpaK;
    this.nch = nch; this.bobot = bobot || 1; this.hop = Math.round(sr / 10);
    this.f = []; for (var c = 0; c < nch; c++) this.f.push(filterK(sr));
    this.e = []; this.r = []; this.ae = 0; this.ar = 0; this.k = 0; this.buf = new Float32Array(0);
    this.tp = tp !== false; this.puncak = 0; this.ekor = []; for (c = 0; c < nch; c++) this.ekor.push(new Float32Array(TAP));
  }
  Meter.prototype.push = function (ch, n) {
    var c, i, x;
    if (this.buf.length < n + TAP) this.buf = new Float32Array(n + TAP);
    if (this.tp) for (c = 0; c < this.nch; c++) {
      var b = this.buf; b.set(this.ekor[c]); b.set(ch[c].subarray(0, n), TAP);
      for (i = TAP / 2; i < n + TAP / 2; i += 32) {
        var e = Math.min(n + TAP / 2, i + 32), m = 0, j;
        for (j = i - TAP / 2; j < e + TAP / 2; j++) { x = b[j]; if (x < 0) x = -x; if (x > m) m = x; }
        if (m * BATAS > this.puncak) this.puncak = puncakBlok(b, i, e, this.puncak);
      }
      this.ekor[c].set(b.subarray(n, n + TAP));
    }
    var s = 0, k0 = this.k;
    while (s < n) {
      var m2 = Math.min(n - s, this.hop - this.k), ek = 0, er = 0;
      for (c = 0; c < this.nch; c++) {
        var q2 = jumlahKuadrat(ch[c], s, s + m2); er += q2;
        if (this.tanpaK) continue;
        var y = this.buf.subarray(0, m2); y.set(ch[c].subarray(s, s + m2));
        this.f[c][0].run(y, m2); this.f[c][1].run(y, m2);
        ek += jumlahKuadrat(y, 0, m2);
      }
      this.ae += ek; this.ar += er; this.k += m2; s += m2;
      if (this.k === this.hop) { this.e.push(this.ae * this.bobot / this.hop); this.r.push(this.ar / this.hop / this.nch); this.ae = this.ar = this.k = 0; }
    }
    return k0;
  };
  Meter.prototype.lufs = function () {
    var e = this.e, bl = [], i;
    if (e.length < 4) { // file sangat pendek: satu blok
      var t = this.ae * this.bobot, n = this.k; for (i = 0; i < e.length; i++) { t += e[i] * this.hop; n += this.hop; }
      return n ? L(t / n) : -Infinity;
    }
    for (i = 0; i + 4 <= e.length; i++) bl.push((e[i] + e[i + 1] + e[i + 2] + e[i + 3]) / 4);
    function L(v) { return -0.691 + 10 * Math.log10(v + 1e-20); }
    function rata(min) { var s = 0, n = 0; bl.forEach(function (v) { if (L(v) > min) { s += v; n++; } }); return n ? s / n : 0; }
    var a = rata(-70); if (!a) return -Infinity;
    return L(rata(Math.max(-70, L(a) - 10)));
  };
  Meter.prototype.dbtp = function () { return this.puncak > 0 ? 20 * Math.log10(this.puncak) : -Infinity; };

  // ------------------------------------------------------------ rantai nada (latensi 0)
  function Rantai(sr, nch, P, dengung, acuan) {
    var c, h;
    this.nch = nch; this.sr = sr; this.f1 = []; this.f2 = []; this.bp = []; this.tmp = [];
    for (c = 0; c < nch; c++) {
      var a = [], b = [];
      // pemutar fase: gelombang ucapan yang berat sebelah diratakan, puncaknya turun 1-2 dB tanpa mengubah warna suara, jadi limiter bekerja lebih ringan
      if (P.lufs != null) [120, 300, 800].forEach(function (f) { a.push(eq('ap', sr, f, 0.5)); });
      if (P.hp) { a.push(DSP.rbj('hp', sr, P.hp, 0.5412)); a.push(DSP.rbj('hp', sr, P.hp, 1.3066)); }
      if (dengung) for (h = 1; h <= 8; h++) a.push(DSP.rbj('notch', sr, dengung * h, Math.max(8, dengung * h / 4)));
      (EQ[P.eq] || []).forEach(function (q) { b.push(eq(q[0], sr, q[1], q[2], q[3])); });
      this.f1.push(a); this.f2.push(b); this.bp.push(eq('bp', sr, 6800, 0.8)); this.tmp.push(new Float32Array(BLOK));
    }
    // de-esser: redam pita ±4–10 kHz hanya saat pita itu mendominasi
    this.ds = P.deess ? { maks: P.deess === 2 ? 9 : 4.5, amb: P.deess === 2 ? -9 : -7, eb: 0, et: 0, g: 1 } : null;
    this.kDs = 1 - Math.exp(-16 / (0.004 * sr)); this.kDsR = 1 - Math.exp(-16 / (0.03 * sr));
    // kompresor lembut: ambang mengikuti loudness rekaman, lutut 10 dB
    var kj = (P.komp || 0) / 100;
    this.kp = kj > 0 && isFinite(acuan) ? { amb: acuan + 3 - 8 * kj, k: 1 - 1 / (1 + 2.5 * kj), e: 0, g: 0, l: 1 } : null;
    this.kE = 1 - Math.exp(-16 / (0.01 * sr)); this.kA = 1 - Math.exp(-16 / (0.006 * sr)); this.kR = 1 - Math.exp(-16 / (0.16 * sr));
  }
  Rantai.prototype.proses = function (ch, n) { // n kelipatan 16 kecuali blok terakhir
    var c, i, s, m, nch = this.nch;
    for (c = 0; c < nch; c++) for (i = 0; i < this.f1[c].length; i++) this.f1[c][i].run(ch[c], n);
    var d = this.ds;
    if (d) {
      for (c = 0; c < nch; c++) { var t = this.tmp[c].subarray(0, n); t.set(ch[c].subarray(0, n)); this.bp[c].run(t, n); }
      for (s = 0; s < n; s += 16) {
        m = Math.min(16, n - s); var eb = 0, et = 0;
        for (c = 0; c < nch; c++) { eb += jumlahKuadrat(this.tmp[c], s, s + m); et += jumlahKuadrat(ch[c], s, s + m); }
        d.eb += (eb / m - d.eb) * this.kDs; d.et += (et / m - d.et) * this.kDs;
        var over = d.eb > 1e-7 ? dB(d.eb / (d.et + 1e-20)) - d.amb : -1;
        var tuju = over > 0 ? lin(-Math.min(d.maks, over * 1.2)) : 1, g0 = d.g;
        d.g += (tuju - d.g) * (tuju < d.g ? 0.5 : this.kDsR);
        if (g0 < 0.9999 || d.g < 0.9999) for (c = 0; c < nch; c++) tambahPita(ch[c], this.tmp[c], s, m, g0, d.g);
      }
    }
    for (c = 0; c < nch; c++) for (i = 0; i < this.f2[c].length; i++) this.f2[c][i].run(ch[c], n);
    var k = this.kp;
    if (k) for (s = 0; s < n; s += 16) {
      m = Math.min(16, n - s); var e = 0;
      for (c = 0; c < nch; c++) { var q = jumlahKuadrat(ch[c], s, s + m); if (q > e) e = q; }
      k.e += (e / m - k.e) * this.kE;
      var o = dB(k.e) - k.amb, r = o <= -5 ? 0 : o >= 5 ? o * k.k : k.k * (o + 5) * (o + 5) / 20;
      k.g += (r - k.g) * (r > k.g ? this.kA : this.kR);
      var l0 = k.l; k.l = k.g > 0.001 ? lin(-k.g) : 1;
      if (l0 !== 1 || k.l !== 1) for (c = 0; c < nch; c++) tanjakan(ch[c], s, m, l0, k.l);
    }
  };

  // ------------------------------------------------------------ limiter true peak dengan look-ahead 5 ms, semua channel terhubung
  function Limiter(sr, nch, plafon) {
    this.nch = nch; this.p = plafon; this.la = Math.round(0.005 * sr); this.tunda = this.la + TAP / 2;
    this.buf = []; for (var c = 0; c < nch; c++) this.buf.push(new Float32Array(BLOK + this.tunda + TAP));
    // isi buf: [riwayat TAP/2][tunda][blok baru]; keluaran diambil mulai indeks TAP/2
    this.r = new Float64Array(BLOK + this.la).fill(1); this.gb = new Float64Array(this.la).fill(1); this.gi = 0; this.jml = this.la;
    this.g = 1; this.rel = 1 - Math.exp(-1 / (0.06 * sr)); this.min = 1; this.dq = new Int32Array(BLOK + 2 * this.la + 4);
  }
  // masuk n sampel, keluar n sampel yang tertunda sebanyak this.tunda
  Limiter.prototype.proses = function (ch, n) {
    var T = this.tunda, H = TAP / 2, la = this.la, c, i, j, x, r = this.r;
    for (c = 0; c < this.nch; c++) this.buf[c].set(ch[c].subarray(0, n), T + H);
    // r[i] = gain yang dibutuhkan keluaran ke-i; blok ini mengisi r[la .. la+n)
    var aktif = false;
    r.fill(1, la, la + n);
    var dasar = la + H;
    for (i = 0; i < n; i += 32) {
      var e = Math.min(n, i + 32);
      for (c = 0; c < this.nch; c++) {
        var b = this.buf[c], m = 0;
        for (j = dasar + i - H; j < dasar + e + H; j++) { x = b[j]; if (x < 0) x = -x; if (x > m) m = x; }
        if (m * BATAS <= this.p) continue;
        var sb = antarCepat(b, dasar + i - 1, this.p);
        for (j = i; j < e; j++) { var v = antarCepat(b, dasar + j, this.p), w = v > sb ? v : sb; sb = v; if (w > this.p) { v = this.p / w; if (v < r[la + j]) r[la + j] = v; aktif = true; } }
      }
    }
    if (!aktif) for (i = 0; i < la; i++) if (r[i] < 1) { aktif = true; break; }
    var tenang = !aktif && this.g > 0.99999 && this.jml > la - 1e-5;
    if (tenang) {
      this.g = 1; this.jml = la; this.gb.fill(1);
      for (c = 0; c < this.nch; c++) ch[c].set(this.buf[c].subarray(H, H + n));
    } else {
      var dq = this.dq, a = 0, z = 0, g = this.g, gb = this.gb, gi = this.gi, jml = this.jml, rel = this.rel;
      for (i = 0; i < la; i++) { while (z > a && r[dq[z - 1]] >= r[i]) z--; dq[z++] = i; }
      for (i = 0; i < n; i++) {
        var ix = la + i; while (z > a && r[dq[z - 1]] >= r[ix]) z--; dq[z++] = ix;
        while (dq[a] < i) a++;
        var mn = r[dq[a]]; // min r[i .. i+la]
        g = mn < g ? mn : g + (mn - g) * rel;
        jml += g - gb[gi]; gb[gi] = g; if (++gi === la) gi = 0;
        var k = jml / la; if (k < this.min) this.min = k;
        for (c = 0; c < this.nch; c++) ch[c][i] = this.buf[c][H + i] * k;
      }
      this.g = g; this.gi = gi; this.jml = jml;
    }
    r.copyWithin(0, n, n + la);
    for (c = 0; c < this.nch; c++) this.buf[c].copyWithin(0, n, n + T + H);
  };

  // ------------------------------------------------------------ sumber: campuran asli + stem, dengan potongan jeda
  // asli/stem: { n, nch, baca(p, m, keluar[]) }  (Float32). lim = porsi asli yang disisakan.
  function Sumber(asli, stem, kuat, simpan, mulai, sr) {
    this.a = asli; this.s = stem; this.lim = kuat >= 100 ? 0 : lin(-0.4 * kuat); this.sg = simpan; this.o = mulai || 0;
    this.n = simpan[simpan.length - 1].dst + simpan[simpan.length - 1].len; this.X = Math.round(0.012 * sr);
    this.nch = asli.nch; this.t = [new Float32Array(BLOK), new Float32Array(BLOK)]; this.u = [new Float32Array(BLOK), new Float32Array(BLOK)];
  }
  Sumber.prototype.mentah = function (p, n, out, asliOut) {
    var c, i, l = this.lim, m = 1 - l, a = this.t;
    this.s.baca(p, n, out);
    if (l > 0 || asliOut) this.a.baca(p + this.o, n, a);
    if (l > 0) for (c = 0; c < this.nch; c++) for (i = 0; i < n; i++) out[c][i] = out[c][i] * m + a[c][i] * l;
    if (asliOut) for (c = 0; c < this.nch; c++) asliOut[c].set(a[c].subarray(0, n));
  };
  Sumber.prototype.baca = function (p, n, out, asliOut) { // p dalam garis waktu hasil
    var sg = this.sg, i = 0, c, k, nc = this.nch;
    if (sg.length === 1) return this.mentah(p + sg[0].src, n, out, asliOut);
    while (i < sg.length - 1 && sg[i + 1].dst <= p) i++;
    var w = 0;
    while (w < n) {
      var g = sg[i], q = p + w - g.dst, m = Math.min(n - w, g.len - q), sub = out.map(function (o) { return o.subarray(w); });
      this.mentah(g.src + q, m, sub, asliOut && asliOut.map(function (o) { return o.subarray(w); }));
      if (i > 0 && q < this.X) { // sambungan: crossfade dengan kelanjutan potongan sebelumnya
        var x = Math.min(m, this.X - q), pr = sg[i - 1]; this.mentah(pr.src + pr.len + q, x, this.u);
        for (c = 0; c < nc; c++) for (k = 0; k < x; k++) { var f = (q + k + 0.5) / this.X; sub[c][k] = sub[c][k] * f + this.u[c][k] * (1 - f); }
      }
      w += m; i++;
    }
  };

  // jeda panjang -> daftar bagian yang disimpan. pw = daya stem per 10 ms
  function cariJeda(pw, sr, n, batas) {
    var utuh = [{ src: 0, dst: 0, len: n }], i;
    if (!batas || pw.length < 20) return utuh;
    var u = Float32Array.from(pw).sort(), p95 = dB(u[Math.floor(u.length * 0.95)]);
    if (p95 < -60) return utuh;
    var amb = Math.pow(10, Math.max(-65, p95 - 35) / 10), hop = Math.round(sr / 100), out = [], src = 0, a = -1, setengah = Math.round(batas * sr / 2);
    for (i = 0; i <= pw.length; i++) {
      var sepi = i < pw.length && pw[i] < amb;
      if (sepi) { if (a < 0) a = i; continue; }
      if (a >= 0) {
        var pa = a * hop + setengah, pb = Math.min(n, i * hop) - setengah;
        if (pb - pa > 0.1 * sr) { out.push({ src: src, len: pa - src }); src = pb; }
        a = -1;
      }
    }
    out.push({ src: src, len: n - src });
    var d = 0; out.forEach(function (o) { o.dst = d; d += o.len; });
    return out;
  }

  // potong awal/akhir: sisakan bagian daftar yang berada di [a, b)
  function potongDaftar(sg, a, b) {
    var out = [], d = 0;
    sg.forEach(function (s) { var x = Math.max(s.src, a), y = Math.min(s.src + s.len, b); if (y > x) { out.push({ src: x, dst: d, len: y - x }); d += y - x; } });
    return out.length ? out : [{ src: a, dst: 0, len: b - a }];
  }

  /* gain sebelum model, satu untuk seluruh file. e = daya berbobot K per 100 ms.
   * Memakai persentil, bukan puncak, jadi satu bunyi keras tidak membuat ucapan yang pelan tetap terlalu rendah. */
  function gainModel(e) {
    var v = Array.prototype.filter.call(e, function (x) { return x > 1e-10; }); if (!v.length) return 1;
    var g = -20 - Math.max(dB(persen(v, 0.5)), dB(persen(v, 0.8)) - 12, dB(persen(v, 0.95)) - 30);
    return g < 3 ? 1 : lin(Math.min(60, g));
  }

  function persen(arr, p) { var u = Float64Array.from(arr).sort(); return u.length ? u[Math.min(u.length - 1, Math.floor(u.length * p))] : 0; }

  /* Jalankan tahap akhir.
   * o: { sr, sumber, P, dengung, acuan (LUFS stem), lufsAsli, bobot, cek(), maju(f), tulis(ch, n, pos), jendela:{a,b}, gain, ukur, pudar:{awal, akhir} }
   * ukur = hasil pengukuran sebelumnya dengan nada yang sama (lewati pass 1).
   */
  async function render(o) {
    var S = o.sumber, sr = o.sr, nch = S.nch, bl = [], as = [], c, p, n, t0 = Date.now();
    for (c = 0; c < nch; c++) { bl.push(new Float32Array(BLOK)); as.push(new Float32Array(BLOK)); }
    async function napas(f) { if (Date.now() - t0 > 60) { o.maju && o.maju(f); await tidur(); t0 = Date.now(); if (o.cek && o.cek()) throw new Error('BATAL'); } }
    var gain = o.gain, ukur = o.ukur;
    if (gain == null) {
      if (ukur == null) {
        var r1 = new Rantai(sr, nch, o.P, o.dengung, o.acuan), m1 = new Meter(sr, nch, o.bobot, false);
        for (p = 0; p < S.n; p += n) { n = Math.min(BLOK, S.n - p); S.baca(p, n, bl); r1.proses(bl, n); m1.push(bl, n); await napas(0.45 * p / S.n); }
        ukur = m1.lufs();
      }
      gain = hitungGain(o.P.lufs, ukur, o.acuan, o.lufsAsli, o.ai);
    }
    var a = 0, b = S.n; if (o.jendela) { a = Math.max(0, o.jendela.a - Math.round(sr / 2)); b = Math.min(S.n, o.jendela.b); }
    var tulisDari = o.jendela ? Math.max(0, o.jendela.a) : 0;
    // ujung yang dipotong dipudarkan 10 ms supaya tidak berbunyi "klik"
    var F = Math.min(Math.round(0.01 * sr), S.n >> 1);
    function pudarkan(k, m, p0) {
      var x, i, c;
      if (o.pudar.awal && p0 < F) for (i = Math.max(0, -p0); i < m && p0 + i < F; i++) { x = (p0 + i) / F; for (c = 0; c < nch; c++) k[c][i] *= x; }
      if (o.pudar.akhir && p0 + m > S.n - F) for (i = Math.max(0, S.n - F - p0); i < m; i++) { x = Math.max(0, S.n - 1 - p0 - i) / F; for (c = 0; c < nch; c++) k[c][i] *= x; }
    }
    async function pass(gdb) {
      var r = new Rantai(sr, nch, o.P, o.dengung, o.acuan), li = new Limiter(sr, nch, lin(o.plafon == null ? PLAFON : o.plafon)), m2 = new Meter(sr, nch, o.bobot, true), mA = new Meter(sr, nch, o.bobot, false, true), mK = o.pudar && !o.jendela ? new Meter(sr, nch, o.bobot, false) : null;
      var g = lin(gdb), pos = a - li.tunda, akhir = b + li.tunda, mulai = ukur != null && o.gain == null && o.ukur == null ? 0.45 : 0, i;
      for (p = a; p < akhir; p += n) {
        n = Math.min(BLOK, akhir - p); var ada = Math.max(0, Math.min(n, b - p));
        if (ada) { S.baca(p, ada, bl, o.jendela ? null : as); if (!o.jendela) mA.push(as, ada); if (mK) mK.push(as, ada); r.proses(bl, ada); }
        for (c = 0; c < nch; c++) { var x = bl[c]; for (i = 0; i < ada; i++) x[i] *= g; if (ada < n) x.fill(0, ada, n); }
        li.proses(bl, n);
        var lewat = Math.max(0, tulisDari - pos), m = n - lewat; pos += n;
        if (m > 0) { var k = bl.map(function (y) { return y.subarray(lewat, n); }); if (o.pudar) pudarkan(k, m, pos - m); m2.push(k, m); o.tulis(k, m, pos - m - tulisDari); }
        await napas(mulai + (1 - mulai) * (p - a) / (akhir - a));
      }
      return { lufs: m2.lufs(), dbtp: m2.dbtp(), gain: gdb, ukur: ukur, redamMaks: -20 * Math.log10(li.min), lufsA: mK ? mK.lufs() : null, rA: mA.r, rH: m2.r };
    }
    var h = await pass(gain);
    // limiter yang bekerja keras menurunkan loudness: koreksi paling banyak 2x supaya target tercapai
    var boleh = o.ulang && o.gain == null && o.P.lufs != null && gain > 0 && gain >= o.P.lufs - ukur - 0.01;
    for (var kk = 0; boleh && kk < 2 && isFinite(h.lufs) && o.P.lufs - h.lufs > 0.4; kk++) {
      o.ulang(); h = await pass(Math.min(gain + 6, h.gain + (o.P.lufs - h.lufs) * 1.5));
    }
    // penurunan noise latar: perubahan jarak antara bagian keras (P95) dan paling senyap (P10), pada garis waktu yang sama
    if (!o.jendela) {
      var A = [], B = []; for (var i = 0; i < h.rA.length && i < h.rH.length; i++) if (h.rA[i] > 1e-10) { A.push(h.rA[i]); B.push(h.rH[i]); }
      if (A.length >= 10) {
        var f = function (z) { return dB(persen(z, 0.95) + 1e-10) - dB(persen(z, 0.1) + 1e-10); };
        h.latar = f(B) - f(A); h.jarak = f(h.rA); // jarak keras-senyap rekaman asli, termasuk bagian yang benar-benar nol; besar = memang sudah senyap
      }
      delete h.rA; delete h.rH;
    }
    return h;
  }
  function hitungGain(target, ukur, acuan, asli, ai) {
    if (target == null || !isFinite(ukur) || ukur < -70) return 0;
    if (isFinite(asli) && isFinite(acuan) && asli - acuan > 20) return Math.min(0, target - ukur); // hampir tidak ada ucapan: jangan angkat sisa noise
    // hampir seluruh energinya dipertahankan AI = memang ucapan yang direkam pelan: boleh dinaikkan jauh
    if (ai && asli - acuan < 6) return Math.min(45, target - ukur);
    // makin pelan rekamannya makin kecil kenaikan yang diizinkan, supaya rekaman hening tidak jadi desis keras
    return Math.min(Math.max(0, Math.min(30, (ukur + 60) * 2)), target - ukur);
  }

  // ------------------------------------------------------------ deteksi dengung 50/60 Hz
  function cariDengung(asli, sr) {
    var N = sr > 30000 ? 32768 : 16384, fft = new DSP.RFFT(N), K = N / 2 + 1, bin = sr / N, maks = Math.ceil(520 / bin);
    var M = Math.min(40, Math.floor(asli.n / N)), w = new Float64Array(N), re = new Float64Array(K), im = new Float64Array(K), P = [], i, k, m;
    if (M < 3) return 0;
    var bl = [new Float32Array(N), new Float32Array(N)];
    for (m = 0; m < M; m++) {
      asli.baca(Math.floor(m * (asli.n - N) / (M - 1)), N, bl);
      for (i = 0; i < N; i++) w[i] = bl[0][i] * (0.42 - 0.5 * Math.cos(TAU * i / N) + 0.08 * Math.cos(2 * TAU * i / N));
      fft.forward(w, re, im); var r = new Float32Array(maks); for (k = 0; k < maks; k++) r[k] = re[k] * re[k] + im[k] * im[k]; P.push(r);
    }
    var q = new Float64Array(maks);
    for (k = 0; k < maks; k++) q[k] = persen(P.map(function (r) { return r[k]; }), 0.25);
    var hasil = 0, skorM = 0, lantai = Math.pow(N * 0.42 * 0.5, 2) * 1e-9; // -90 dBFS
    [50, 60].forEach(function (f0) {
      var ada = 0, skor = 0, awal = false;
      for (var h = 1; h <= 6; h++) {
        var f = f0 * h, pk = 0, lat = [];
        for (k = Math.floor((f - 25) / bin); k <= (f + 25) / bin; k++) { if (k < 1 || k >= maks) continue; var d = Math.abs(k * bin - f); if (d <= 1.6) pk = Math.max(pk, q[k]); else if (d > 6) lat.push(q[k]); }
        var tonjol = dB(pk / (persen(lat, 0.5) + 1e-20));
        if (pk > lantai && tonjol > 12) { ada++; skor += tonjol; if (h <= 2) awal = true; }
      }
      if (ada >= 2 && awal && skor > skorM) { skorM = skor; hasil = f0; }
    });
    return hasil;
  }

  // ------------------------------------------------------------ spektrogram: kolom x baris (skala log frekuensi), 0..255
  async function spektro(baca, n, nch, sr, kolom, baris, cek) {
    var N = sr > 30000 ? 2048 : 1024, fft = new DSP.RFFT(N), K = N / 2 + 1, re = new Float64Array(K), im = new Float64Array(K), w = new Float64Array(N), out = new Uint8Array(kolom * baris);
    var bl = [new Float32Array(N), new Float32Array(N)], jen = new Float64Array(N), i, j, k, c, t0 = Date.now(), tepi = [], fmin = 60, fmaks = Math.min(16000, sr / 2);
    for (i = 0; i < N; i++) jen[i] = 0.5 - 0.5 * Math.cos(TAU * i / N);
    for (j = 0; j <= baris; j++) tepi.push(fmin * Math.pow(fmaks / fmin, j / baris) * N / sr);
    var skala = 10 * Math.log10(N * N / 16);
    for (c = 0; c < kolom; c++) {
      var a = c * n / kolom, b = (c + 1) * n / kolom, F = Math.max(1, Math.min(4, Math.round((b - a) / N))), acc = new Float64Array(K);
      for (i = 0; i < F; i++) {
        baca(Math.round(a + (i + 0.5) * (b - a) / F - N / 2), N, bl);
        for (k = 0; k < N; k++) w[k] = (nch > 1 ? (bl[0][k] + bl[1][k]) * 0.5 : bl[0][k]) * jen[k];
        fft.forward(w, re, im); for (k = 0; k < K; k++) acc[k] += (re[k] * re[k] + im[k] * im[k]) / F;
      }
      for (j = 0; j < baris; j++) {
        var k0 = tepi[j], k1 = tepi[j + 1], m = 0;
        for (k = Math.floor(k0); k <= Math.max(Math.floor(k0), Math.ceil(k1) - 1) && k < K; k++) if (acc[k] > m) m = acc[k];
        var v = (dB(m) - skala + 100) / 85; out[c * baris + j] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
      }
      if (Date.now() - t0 > 60) { await tidur(); t0 = Date.now(); if (cek && cek()) throw new Error('BATAL'); }
    }
    return out;
  }

  // ------------------------------------------------------------ resampler sinc berjendela, bertahap, tanpa pergeseran waktu
  function Resampler(dari, ke) {
    this.r = dari / ke; this.sama = dari === ke; var fc = Math.min(1, ke / dari) * 0.94, Z = 24;
    this.h = Math.ceil(Z / fc); this.F = 256; this.tab = new Float32Array((2 * this.h) * (this.F + 1));
    for (var f = 0; f <= this.F; f++) {
      var s = 0, o = f * 2 * this.h, i, x, v;
      for (i = 0; i < 2 * this.h; i++) {
        x = i - this.h + 1 - f / this.F; var u = x / this.h;
        v = Math.abs(u) >= 1 ? 0 : (x === 0 ? fc : Math.sin(Math.PI * fc * x) / (Math.PI * x)) * (0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u));
        this.tab[o + i] = v; s += v;
      }
      for (i = 0; i < 2 * this.h; i++) this.tab[o + i] /= s;
    }
    var gc = function (a, b) { return b ? gc(b, a % b) : a; }, g = gc(dari, ke), L = 2 * this.h; this.num = dari / g; this.den = ke / g; this.fas = null;
    if (g === Math.floor(g) && this.den <= 320) {
      this.fas = new Float32Array(this.den * L);
      for (f = 0; f < this.den; f++) { x = f / this.den * this.F; o = Math.floor(x); u = x - o; for (i = 0; i < L; i++) this.fas[f * L + i] = this.tab[o * L + i] * (1 - u) + this.tab[(o + 1) * L + i] * u; }
    }
    this.sisa = new Float32Array(this.h - 1); this.basis = -(this.h - 1); this.k = 0; // indeks keluaran berikutnya
  }
  Resampler.prototype.push = function (x, akhir) {
    if (this.sama) return x.slice();
    var h = this.h, tb = akhir ? h + 1 : 0, b = new Float32Array(this.sisa.length + x.length + tb); b.set(this.sisa); b.set(x, this.sisa.length);
    var out = new Float32Array(Math.ceil((x.length + tb) / this.r) + 4), w = 0, tab = this.tab, fas = this.fas, L = 2 * h, ujung = this.basis + b.length;
    for (;;) {
      var t = this.k * this.r, i0 = Math.floor(t), fr = (t - i0) * this.F, f = Math.floor(fr), q = fr - f, a = i0 - h + 1 - this.basis;
      if (i0 + h >= ujung || (akhir && t > ujung - tb - 1 + 1e-9)) break;
      var o = f * L, s0 = 0, s1 = 0, i;
      if (this.den === 1) { // 48 -> 24 kHz: satu fase yang simetris, setengah perkalian lagi
        var m = a + h - 1; s0 = b[m] * tab[h - 1];
        for (i = 1; i + 3 < h; i += 4) s0 += (b[m - i] + b[m + i]) * tab[h - 1 + i] + (b[m - i - 1] + b[m + i + 1]) * tab[h + i] + (b[m - i - 2] + b[m + i + 2]) * tab[h + 1 + i] + (b[m - i - 3] + b[m + i + 3]) * tab[h + 2 + i];
        for (; i < h; i++) s0 += (b[m - i] + b[m + i]) * tab[h - 1 + i];
        out[w++] = s0; this.k++; continue;
      }
      if (fas) { // rasio bulat (mis. 44,1 -> 24 atau 48 kHz): koefisien tiap fase sudah jadi, satu tabel saja per sampel
        for (o = this.k * this.num % this.den * L, i = 0; i + 3 < L; i += 4) s0 += b[a + i] * fas[o + i] + b[a + i + 1] * fas[o + i + 1] + b[a + i + 2] * fas[o + i + 2] + b[a + i + 3] * fas[o + i + 3];
        for (; i < L; i++) s0 += b[a + i] * fas[o + i];
        out[w++] = s0; this.k++; continue;
      }
      for (i = 0; i < L; i++) { var v = b[a + i]; s0 += v * tab[o + i]; s1 += v * tab[o + L + i]; }
      out[w++] = s0 + (s1 - s0) * q; this.k++;
    }
    var buang = Math.max(0, Math.min(b.length, Math.floor(this.k * this.r) - h + 1 - this.basis));
    this.sisa = b.slice(buang); this.basis += buang;
    return out.subarray(0, w);
  };

  // ------------------------------------------------------------ header WAV
  function kepalaWav(sr, nch, bit, n) {
    var h = new DataView(new ArrayBuffer(44)), byt = n * nch * bit / 8, s = function (o, t) { for (var i = 0; i < 4; i++) h.setUint8(o + i, t.charCodeAt(i)); };
    s(0, 'RIFF'); h.setUint32(4, 36 + byt, true); s(8, 'WAVE'); s(12, 'fmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, nch, true);
    h.setUint32(24, sr, true); h.setUint32(28, sr * nch * bit / 8, true); h.setUint16(32, nch * bit / 8, true); h.setUint16(34, bit, true); s(36, 'data'); h.setUint32(40, byt, true);
    return h.buffer;
  }
  // baca header WAV PCM/float dari potongan awal file; null kalau bukan WAV yang didukung
  function bacaKepalaWav(buf, ukuran) {
    var d = new DataView(buf), L = d.byteLength, id = function (o) { return String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3)); };
    if (L < 44 || id(0) !== 'RIFF' || id(8) !== 'WAVE') return null;
    var p = 12, f = null;
    while (p + 8 <= L) {
      var t = id(p), n = d.getUint32(p + 4, true);
      if (t === 'fmt ' && p + 24 <= L) { f = { fmt: d.getUint16(p + 8, true), nch: d.getUint16(p + 10, true), sr: d.getUint32(p + 12, true), bit: d.getUint16(p + 22, true) }; if (f.fmt === 0xFFFE && n >= 40 && p + 34 <= L) f.fmt = d.getUint16(p + 32, true); }
      else if (t === 'data') {
        if (!f) return null; f.awal = p + 8; var bf = f.nch * f.bit / 8;
        f.n = Math.floor(Math.min(n === 0 || n === 0xFFFFFFFF ? Infinity : n, ukuran - f.awal) / bf); f.bf = bf;
        var ok = (f.fmt === 1 && [8, 16, 24, 32].indexOf(f.bit) >= 0) || (f.fmt === 3 && (f.bit === 32 || f.bit === 64));
        return ok && f.nch >= 1 && f.nch <= 32 && f.sr >= 4000 && f.sr <= 400000 && f.n > 0 ? f : null;
      }
      p += 8 + n + (n & 1);
    }
    return null;
  }
  function uraiWav(buf, f) { // -> [Float32Array per channel]
    var d = new DataView(buf), n = Math.floor(buf.byteLength / f.bf), out = [], b = f.bit / 8;
    for (var c = 0; c < f.nch; c++) {
      var x = new Float32Array(n), o = c * b;
      for (var i = 0; i < n; i++, o += f.bf) x[i] = f.fmt === 3 ? (b === 4 ? d.getFloat32(o, true) : d.getFloat64(o, true))
        : b === 2 ? d.getInt16(o, true) / 32768 : b === 1 ? (d.getUint8(o) - 128) / 128
          : b === 3 ? (d.getUint16(o, true) + d.getInt8(o + 2) * 65536) / 8388608 : d.getInt32(o, true) / 2147483648;
      out.push(x);
    }
    return out;
  }

  var api = { BLOK: BLOK, Meter: Meter, Rantai: Rantai, Limiter: Limiter, Sumber: Sumber, cariJeda: cariJeda, potongDaftar: potongDaftar, render: render, hitungGain: hitungGain, gainModel: gainModel, PLAFON_MP3: PLAFON_MP3,
    cariDengung: cariDengung, spektro: spektro, Resampler: Resampler, kepalaWav: kepalaWav, bacaKepalaWav: bacaKepalaWav, uraiWav: uraiWav, eq: eq, lin: lin, dB: dB };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AKHIR = api;
})(typeof self !== 'undefined' ? self : this);
