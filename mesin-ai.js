/* Amajing Pembersih Suara — mesin AI.
 * Pra/pasca-proses untuk model DeepFilterNet3 (Hendrik Schröter, MIT/Apache-2.0), ditulis ulang di JavaScript
 * mengikuti implementasi rujukan resmi (libDF lib.rs + tract.rs). Inferensi memakai onnxruntime-web.
 * Dipakai pekerja-ai.js dan bisa dimuat di Node untuk pengujian.
 */
(function (root) {
  'use strict';
  var SR = 48000, N = 960, HOP = 480, F = 481, NB_ERB = 32, NB_DF = 96, ORDE = 5, LOOK = 2;
  var ALPHA = 0.99; // calc_norm_alpha: exp(-hop/sr/tau) dibulatkan 3 desimal, tau = 1 detik

  // ------------------------------------------------------------ FFT kompleks radix campuran (Stockham), n = 2^a 3^b 5^c
  function FFTC(n) {
    var r = [], m = n, i;
    [4, 2, 3, 5].forEach(function (p) { while (m % p === 0) { r.push(p); m /= p; } });
    if (m !== 1) throw new Error('ukuran FFT tidak didukung');
    this.n = n; this.radix = r;
    this.c = new Float64Array(n); this.s = new Float64Array(n);
    for (i = 0; i < n; i++) { this.c[i] = Math.cos(2 * Math.PI * i / n); this.s[i] = -Math.sin(2 * Math.PI * i / n); }
    this.br = new Float64Array(n); this.bi = new Float64Array(n);
    this.tr = new Float64Array(5); this.ti = new Float64Array(5);
  }
  // maju, hasil ditulis kembali ke re/im
  FFTC.prototype.run = function (re, im) {
    var n = this.n, xr = re, xi = im, yr = this.br, yi = this.bi, C = this.c, S = this.s, tr = this.tr, ti = this.ti;
    var l = 1, q, j, k, a, b, t;
    for (q = 0; q < this.radix.length; q++) {
      var p = this.radix[q], m = n / (l * p), sp = n / p;
      for (j = 0; j < l; j++) {
        for (k = 0; k < m; k++) {
          var src = j * m * p + k;
          for (a = 0; a < p; a++) {
            var ix = src + a * m, w = a * j * m, ur = xr[ix], ui = xi[ix];
            tr[a] = ur * C[w] - ui * S[w]; ti[a] = ur * S[w] + ui * C[w];
          }
          for (b = 0; b < p; b++) {
            var sr = 0, si = 0;
            if (p === 2) { sr = b ? tr[0] - tr[1] : tr[0] + tr[1]; si = b ? ti[0] - ti[1] : ti[0] + ti[1]; }
            else for (a = 0; a < p; a++) { t = (a * b % p) * sp; sr += tr[a] * C[t] - ti[a] * S[t]; si += tr[a] * S[t] + ti[a] * C[t]; }
            var o = (j + b * l) * m + k;
            yr[o] = sr; yi[o] = si;
          }
        }
      }
      l *= p; t = xr; xr = yr; yr = t; t = xi; xi = yi; yi = t;
    }
    if (xr !== re) { re.set(xr); im.set(xi); }
  };
  // FFT real n genap lewat FFT kompleks n/2
  function RFFTX(n) {
    var m = n >> 1, i;
    this.n = n; this.m = m; this.f = new FFTC(m);
    this.zr = new Float64Array(m); this.zi = new Float64Array(m);
    this.c = new Float64Array(m + 1); this.s = new Float64Array(m + 1);
    for (i = 0; i <= m; i++) { this.c[i] = Math.cos(2 * Math.PI * i / n); this.s[i] = Math.sin(2 * Math.PI * i / n); }
  }
  RFFTX.prototype.maju = function (x, re, im) {
    var m = this.m, zr = this.zr, zi = this.zi, i, k;
    for (i = 0; i < m; i++) { zr[i] = x[2 * i]; zi[i] = x[2 * i + 1]; }
    this.f.run(zr, zi);
    for (k = 0; k <= m; k++) {
      var a = k === m ? 0 : k, b = k === 0 ? 0 : m - k;
      var er = (zr[a] + zr[b]) * 0.5, ei = (zi[a] - zi[b]) * 0.5, or = (zi[a] + zi[b]) * 0.5, oi = (zr[b] - zr[a]) * 0.5;
      var c = this.c[k], s = this.s[k];
      re[k] = er + c * or + s * oi; im[k] = ei + c * oi - s * or;
    }
  };
  RFFTX.prototype.balik = function (re, im, out) { // sudah dinormalkan 1/n
    var m = this.m, zr = this.zr, zi = this.zi, k, i;
    for (k = 0; k < m; k++) {
      var j = m - k, er = (re[k] + re[j]) * 0.5, ei = (im[k] - im[j]) * 0.5, dr = (re[k] - re[j]) * 0.5, di = (im[k] + im[j]) * 0.5;
      var c = this.c[k], s = this.s[k], or = dr * c - di * s, oi = dr * s + di * c;
      zr[k] = er - oi; zi[k] = -(ei + or); // konjugat: FFT balik lewat FFT maju
    }
    this.f.run(zr, zi);
    for (i = 0; i < m; i++) { out[2 * i] = zr[i] / m; out[2 * i + 1] = -zi[i] / m; }
  };

  // ------------------------------------------------------------ pita ERB
  function pitaErb() {
    function f2e(f) { return 9.265 * Math.log1p(f / (24.7 * 9.265)); }
    function e2f(e) { return 24.7 * 9.265 * (Math.exp(e / 9.265) - 1); }
    var lebar = SR / N, step = f2e(SR / 2) / NB_ERB, erb = [], prev = 0, over = 0, i, tot = 0;
    for (i = 1; i <= NB_ERB; i++) {
      var fb = Math.round(e2f(i * step) / lebar), nf = fb - prev - over;
      if (nf < 2) { over = 2 - nf; nf = 2; } else over = 0;
      erb.push(nf); prev = fb;
    }
    erb[NB_ERB - 1] += 1;
    for (i = 0; i < NB_ERB; i++) tot += erb[i];
    if (tot > F) erb[NB_ERB - 1] -= tot - F;
    return erb;
  }
  var ERB = pitaErb();
  var JENDELA = new Float64Array(N);
  for (var w0 = 0; w0 < N; w0++) { var sn = Math.sin(0.5 * Math.PI * (w0 + 0.5) / HOP); JENDELA[w0] = Math.sin(0.5 * Math.PI * sn * sn); }

  /* Bersihkan satu potongan 48 kHz mono.
   * x        : Float32Array; frame i mencakup x[(i-1)*480 .. (i+1)*480)
   * featAwal : jumlah frame awal yang hanya dipakai menstabilkan normalisasi fitur (tidak masuk model)
   * dari, sampai : rentang sampel x yang diambil sebagai hasil (kelipatan 480)
   * Hasil sejajar waktu dengan x (delay 0).
   */
  function bersihkan(ort, sesi, x, featAwal, dari, sampai) {
    var nh = Math.ceil(sampai / HOP), T = nh + 1 + LOOK, L = x.length;
    var fft = new RFFTX(N), fr = new Float64Array(N), re = new Float64Array(F), im = new Float64Array(F);
    var XR = new Float32Array(T * F), XI = new Float32Array(T * F);
    var Tm = T - featAwal, fe = new Float32Array(Tm * NB_ERB), fs = new Float32Array(2 * Tm * NB_DF);
    var mean = new Float64Array(NB_ERB), unit = new Float64Array(NB_DF), i, k, t, b, j;
    for (i = 0; i < NB_ERB; i++) mean[i] = -60 - 30 * i / (NB_ERB - 1);
    for (i = 0; i < NB_DF; i++) unit[i] = 0.001 - 0.0009 * i / (NB_DF - 1);
    for (t = 0; t < T; t++) {
      var p = (t - 1) * HOP;
      for (i = 0; i < N; i++) { k = p + i; fr[i] = k >= 0 && k < L ? x[k] * JENDELA[i] : 0; }
      fft.maju(fr, re, im);
      var o = t * F, tm = t - featAwal;
      for (k = 0; k < F; k++) { XR[o + k] = re[k] / N; XI[o + k] = im[k] / N; } // wnorm = 1/960
      for (b = 0, k = 0; b < NB_ERB; b++) {
        var e = 0, nb = ERB[b];
        for (j = 0; j < nb; j++, k++) e += XR[o + k] * XR[o + k] + XI[o + k] * XI[o + k];
        var d = 10 * Math.log10(e / nb + 1e-10);
        mean[b] = d * (1 - ALPHA) + mean[b] * ALPHA;
        if (tm >= 0) fe[tm * NB_ERB + b] = (d - mean[b]) / 40;
      }
      for (k = 0; k < NB_DF; k++) {
        var ar = XR[o + k], ai = XI[o + k];
        unit[k] = Math.sqrt(ar * ar + ai * ai) * (1 - ALPHA) + unit[k] * ALPHA;
        if (tm >= 0) { var q = Math.sqrt(unit[k]); fs[tm * NB_DF + k] = ar / q; fs[(Tm + tm) * NB_DF + k] = ai / q; }
      }
    }
    function tn(d, s) { return new ort.Tensor('float32', d, s); }
    var enc, M, K, lsnr, buang = [];
    return sesi.enc.run({ feat_erb: tn(fe, [1, 1, Tm, NB_ERB]), feat_spec: tn(fs, [1, 2, Tm, NB_DF]) }).then(function (r) {
      enc = r; lsnr = r.lsnr.data; fe = fs = null;
      return sesi.erb.run({ emb: r.emb, e3: r.e3, e2: r.e2, e1: r.e1, e0: r.e0 });
    }).then(function (r) {
      M = r.m.data; buang.push(r.m);
      return sesi.df.run({ emb: enc.emb, c0: enc.c0 }, ['coefs']);
    }).then(function (r) {
      K = r.coefs.data; buang.push(r.coefs);
      var out = new Float32Array(sampai - dari), y = new Float64Array(N);
      // frame t memakai keluaran model pada fitur frame t+2
      for (t = Math.max(0, dari / HOP); t <= nh; t++) {
        var jm = t + LOOK - featAwal, o = t * F, ls = lsnr[jm];
        /* Ambang lsnr: versi streaming resmi melewati tahap DF saat lsnr > 20 dB dan menolkan frame saat lsnr < -10 dB
         * demi menghemat CPU. Uji kami (uji/v2/ablasi.cjs) menunjukkan itu menurunkan SI-SDR sampai belasan dB, jadi DF
         * selalu dijalankan (sama dengan jalur offline resmi). Hanya ambang > 30 dB (sudah bersih) yang dipakai. */
        for (k = 0; k < F; k++) { re[k] = XR[o + k]; im[k] = XI[o + k]; }
        if (ls <= 30) {
          for (b = 0, k = 0; b < NB_ERB; b++) { var g = M[jm * NB_ERB + b]; for (j = 0; j < ERB[b]; j++, k++) { re[k] *= g; im[k] *= g; } }
          for (k = 0; k < NB_DF; k++) {
            var sr = 0, si = 0, ck = (jm * NB_DF + k) * 2 * ORDE;
            for (j = 0; j < ORDE; j++) {
              var tt = t - 2 + j; if (tt < 0 || tt >= T) continue;
              var a = XR[tt * F + k], c = XI[tt * F + k], cr = K[ck + 2 * j], ci = K[ck + 2 * j + 1];
              sr += a * cr - c * ci; si += a * ci + c * cr;
            }
            re[k] = sr; im[k] = si;
          }
        }
        im[0] = 0; im[F - 1] = 0;
        fft.balik(re, im, y);
        var p = (t - 1) * HOP - dari;
        for (i = 0; i < N; i++) { k = p + i; if (k >= 0 && k < out.length) out[k] += y[i] * JENDELA[i] * N; }
      }
      buang.forEach(function (v) { v.dispose && v.dispose(); });
      Object.keys(enc).forEach(function (n) { enc[n].dispose && enc[n].dispose(); });
      return out;
    });
  }

  /* Bersihkan rentang [s0, s0+n) dari sebuah sumber 48 kHz.
   * baca(p, m) -> Float32Array m sampel (nol di luar file). baca boleh mengembalikan Promise. s0 kelipatan 480.
   * Pemanasan: 3 dtk masuk model + 3 dtk hanya fitur. Di awal file dipakai cerminan audio.
   */
  var PANAS = 3 * SR;
  function segmen(ort, sesi, baca, s0, n) {
    var nn = Math.ceil(n / HOP) * HOP, pre = 2 * PANAS;
    return Promise.resolve(baca(s0 - pre, pre + nn + 4 * HOP)).then(function (x) {
      var z = Math.max(0, pre - s0); // cermin di sekitar sampel 0
      for (var i = 0; i < z; i++) { var m = 2 * z - i; if (m < x.length) x[i] = x[m]; }
      return bersihkan(ort, sesi, x, PANAS / HOP, pre, pre + nn);
    }).then(function (y) { return y.subarray(0, n); });
  }

  // ------------------------------------------------------------ 24 kHz <-> 48 kHz, FIR fase linear, tanpa pergeseran waktu
  var HB = 32, hb = new Float64Array(2 * HB + 1); // setengah-pita
  (function () {
    var s = 0, i;
    for (i = -HB; i <= HB; i++) {
      var v = i === 0 ? 0.48 : Math.sin(Math.PI * 0.48 * i) / (Math.PI * i);
      hb[i + HB] = v * (0.42 + 0.5 * Math.cos(Math.PI * i / (HB + 1)) + 0.08 * Math.cos(2 * Math.PI * i / (HB + 1))); s += hb[i + HB];
    }
    for (i = 0; i <= 2 * HB; i++) hb[i] /= s;
  })();
  function naik2(x) { // x memuat tepi HB/2 sampel di kiri & kanan; hasil 2*(x.length-HB)
    var n = x.length - HB, y = new Float32Array(2 * n), e = HB / 2;
    for (var i = 0; i < 2 * n; i++) {
      var s = 0, a = (i & 1) ? -HB + 1 : -HB;
      for (var j = a; j <= HB; j += 2) s += hb[j + HB] * x[e + ((i - j) >> 1)] || 0;
      y[i] = 2 * s;
    }
    return y;
  }
  function turun2(x) { // tepi HB sampel di kiri & kanan; hasil (x.length-2*HB)/2
    var n = (x.length - 2 * HB) >> 1, y = new Float32Array(n);
    for (var i = 0; i < n; i++) { var s = 0, c = HB + 2 * i; for (var j = -HB; j <= HB; j++) s += hb[j + HB] * x[c + j]; y[i] = s; }
    return y;
  }

  /* Kurangi dengung listrik sebelum masuk model: tiap harmonik (sampai 1 kHz) ditaksir sebagai sinus yang berubah
   * pelan (jendela +-2 detik) lalu dikurangkan, jadi ucapan di frekuensi yang sama nyaris tidak tersentuh.
   * x = potongan yang dimulai di sampel p0 (kelipatan sr/10); f0 = 50 atau 60. x diubah di tempat. */
  function kurangiDengung(x, sr, f0) {
    var B = sr / 10, n = x.length, K = Math.floor(n / B), H = Math.floor(1000 / f0), W = 20, re = [], im = [], TAU = 2 * Math.PI, h, i, j, k;
    if (K < 10) return x;
    for (h = 1; h <= H; h++) {
      var r = new Float64Array(K), q = new Float64Array(K), dw = TAU * f0 * h / sr, cd = Math.cos(dw), sd = Math.sin(dw);
      for (k = 0; k < K; k++) {
        var c = Math.cos(dw * k * B), s = Math.sin(dw * k * B), a = 0, b = 0, t;
        for (i = k * B, j = i + B; i < j; i++) { a += x[i] * c; b -= x[i] * s; t = c * cd - s * sd; s = s * cd + c * sd; c = t; }
        r[k] = a * 2 / B; q[k] = b * 2 / B;
      }
      re.push(r); im.push(q);
    }
    function putar(h, d) {
      var r = new Float64Array(K), q = new Float64Array(K);
      for (var k = 0; k < K; k++) { var p = -TAU * d * h * (k + 0.5) / 10, c = Math.cos(p), s = Math.sin(p); r[k] = re[h - 1][k] * c - im[h - 1][k] * s; q[k] = re[h - 1][k] * s + im[h - 1][k] * c; }
      return [r, q];
    }
    // frekuensi listrik sebenarnya (+-0,6 Hz)
    var terbaik = -1, df = 0, J = Math.min(40, K), wj = [], u;
    for (j = 0; j < J; j++) wj.push(1 - Math.cos(TAU * (j + 0.5) / J));
    for (var d = -30; d <= 30; d++) {
      var skor = 0;
      for (h = 1; h <= 8; h++) { u = putar(h, d / 50); for (k = 0; k + J <= K; k += 20) { a = b = 0; for (j = 0; j < J; j++) { a += u[0][k + j] * wj[j]; b += u[1][k + j] * wj[j]; } skor += Math.sqrt(a * a + b * b); } }
      if (skor > terbaik) { terbaik = skor; df = d / 50; }
    }
    function halus(v) {
      return v.map(function (_, k) { var s = 0, z = 0; for (var j = Math.max(-W, -k); j <= W && k + j < K; j++) { var w = 1 + Math.cos(Math.PI * j / (W + 1)); s += w * v[k + j]; z += w; } return s / z; });
    }
    function korelasi(r, q, L) { // c[k+L] * konjugat(c[k]) dan pembandingnya
      var a = 0, b = 0, z = 0; for (var k = 0; k + L < K; k++) { a += r[k + L] * r[k] + q[k + L] * q[k]; b += q[k + L] * r[k] - r[k + L] * q[k]; z += Math.sqrt((r[k] * r[k] + q[k] * q[k]) * (r[k + L] * r[k + L] + q[k + L] * q[k + L])); }
      return [a, b, z + 1e-20];
    }
    for (h = 1; h <= H; h++) {
      u = putar(h, df); r = halus(u[0]); q = halus(u[1]);
      // sisa geseran frekuensi harmonik ini, dari putaran fase antar detik
      var v = korelasi(r, q, Math.min(10, K >> 1)), sisa = Math.atan2(v[1], v[0]) / TAU * 10 / Math.min(10, K >> 1);
      u = putar(h, df + sisa / h); r = halus(u[0]); q = halus(u[1]);
      v = korelasi(r, q, Math.min(20, K >> 1)); if (Math.sqrt(v[0] * v[0] + v[1] * v[1]) < 0.7 * v[2]) continue; // tidak tetap: bukan dengung
      dw = TAU * ((f0 + df) * h + sisa) / sr; cd = Math.cos(dw); sd = Math.sin(dw);
      for (i = 0; i < n; i++) {
        if (i % 4800 === 0) { c = Math.cos(dw * i); s = Math.sin(dw * i); }
        var e = i / B - 0.5; k = e < 0 ? 0 : Math.min(K - 2, e | 0); var f = e - k; if (f < 0) f = 0; else if (f > 1) f = 1;
        x[i] -= (r[k] + (r[k + 1] - r[k]) * f) * c - (q[k] + (q[k + 1] - q[k]) * f) * s;
        t = c * cd - s * sd; s = s * cd + c * sd; c = t;
      }
    }
    return x;
  }

  // berkas mesin AI (ukuran asli dalam byte: untuk progres & cek keutuhan). Ganti nama cache kalau isinya berubah.
  var CACHE_AI = 'amajing-ai-dfn3-v1', FOLDER = 'ai/';
  var BERKAS = [['ort.wasm.min.js', 53796], ['ort-wasm-simd-threaded.mjs', 24738], ['ort-wasm-simd-threaded.wasm', 14848852],
    ['enc.onnx', 1954042], ['erb_dec.onnx', 3292397], ['df_dec.onnx', 3340803]];
  var api = { SR: SR, HOP: HOP, RFFTX: RFFTX, ERB: ERB, bersihkan: bersihkan, segmen: segmen, kurangiDengung: kurangiDengung, naik2: naik2, turun2: turun2, TEPI: HB, CACHE_AI: CACHE_AI, FOLDER: FOLDER, BERKAS: BERKAS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AI = api;
})(typeof self !== 'undefined' ? self : this);
