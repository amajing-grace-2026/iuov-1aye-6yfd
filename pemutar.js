/* Amajing Pembersih Suara — pemutar A/B.
 * Asli dan Hasil dijadwalkan bersamaan (Web Audio) lalu hanya volumenya yang ditukar, jadi pergantian tanpa jeda.
 * Audio dibaca sedikit demi sedikit dari Blob WAV 16-bit, sehingga file panjang tidak memenuhi memori.
 * Posisi selalu dalam sampel rekaman ASLI, juga saat jeda panjang dipotong.
 */
(function (root) {
  'use strict';
  var POTONG = 0.4, DEPAN = 1.6;
  function Pemutar(ubah) {
    this.ubah = ubah || function () {}; this.ctx = null; this.asli = null; this.hasil = null; this.mode = 'a'; this.main = false; this.p = 0;
    this.vol = { a: 1, b: 1 }; this.gen = null; this.batas = null; // {a, b}: potong awal/akhir
  }
  var X = Pemutar.prototype;
  // t: {blob, sr, nch, n}  h: {blob, nch, n, mulai, nStem, simpan, cepat:{blob,a,n}|null}
  X.pasangAsli = function (t) { this.jeda(); this.asli = t; this.hasil = null; this.batas = null; this.mode = 'a'; this.p = 0; this.vol = { a: 1, b: 1 }; if (this.ctx) { this.ctx.close().catch(function () {}); this.ctx = null; } this.ubah(); };
  X.pasangHasil = function (h) {
    this.hasil = h; if (!h) this.mode = 'a';
    this._jepit(); this.segar();
  };
  // rentang yang bisa diputar, dalam sampel rekaman asli
  X._rh = function () { var h = this.hasil, s = h.simpan, z = s[s.length - 1]; return { a: h.mulai + s[0].src, b: h.mulai + z.src + z.len }; };
  X._ra = function () { return this.batas || { a: 0, b: this.asli.n }; };
  X.rentang = function () { return this.mode === 'b' && this.hasil ? this._rh() : this._ra(); };
  X._jepit = function () { if (!this.asli || this.main) return; var r = this.rentang(); if (this.p < r.a || this.p > r.b) this.p = r.a; };
  X.pasangBatas = function (b) { this.batas = b; this._jepit(); if (this.main && this.mode === 'a') this._mulai(this.posisi(), 0.08); this.ubah(); };
  X.segar = function () { if (this.main) this._mulai(this.posisi(), 0.22); this.ubah(); };
  X.terpotong = function () { return !!this.hasil && this.hasil.simpan.length > 1; };
  X.volume = function (a, b) { this.vol = { a: a, b: b }; this._volume(0.03); };
  X._volume = function (d) {
    var g = this.gen; if (!g) return; var t = this.ctx.currentTime, m = this.mode, v = this.vol;
    [[g.ga, m === 'a' ? v.a : 0], [g.gb, m === 'b' ? v.b : 0]].forEach(function (q) { q[0].gain.cancelScheduledValues(t); q[0].gain.setTargetAtTime(q[1], t, d / 3); });
  };
  X.pilih = function (m) {
    if (m === this.mode || (m === 'b' && !this.hasil)) return;
    var p = this.posisi(), r, luar;
    this.mode = m; r = this.rentang(); luar = p < r.a || p >= r.b; if (luar) p = r.a;
    if (!this.main) this.p = p; else if (luar || this.terpotong()) this._mulai(p, 0.08); else this._volume(0.02);
    this.ubah();
  };
  // posisi asli <-> posisi hasil
  X._ke = function (p) { var h = this.hasil, s = h.simpan, q = p - h.mulai, i = 0; while (i < s.length - 1 && q >= s[i + 1].src) i++; return s[i].dst + Math.max(0, Math.min(q - s[i].src, s[i].len)); };
  X._dari = function (d) { var h = this.hasil, s = h.simpan, i = 0; while (i < s.length - 1 && d >= s[i + 1].dst) i++; return h.mulai + s[i].src + Math.min(d - s[i].dst, s[i].len); };
  X.posisi = function () {
    var g = this.gen; if (!this.main || !g) return this.p;
    var d = Math.max(0, this.ctx.currentTime - g.t0) * this.asli.sr, L = g.akhir - g.awal;
    var q = g.awal + (g.ulang ? (g.mulai - g.awal + d) % L : Math.min(g.mulai - g.awal + d, L));
    return g.hasilSaja ? this._dari(q) : q;
  };
  X.durasi = function () { return this.asli ? this.asli.n : 0; };
  X.loncat = function (p) {
    if (!this.asli) return; var r = this.rentang(); p = this.mode === 'b' && p >= r.b && this.hasil.coba ? r.a : Math.max(r.a, Math.min(r.b - 1, p));
    this.p = p; if (this.main) this._mulai(p, 0.05); this.ubah();
  };
  X.putar = function () {
    if (!this.asli || this.main) return;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {} // iPhone: tetap bersuara walau mode senyap
    if (!this.ctx) { var C = window.AudioContext || window.webkitAudioContext; try { this.ctx = new C({ sampleRate: this.asli.sr }); } catch (e) { this.ctx = new C(); } }
    if (this.ctx.state !== 'running') this.ctx.resume();
    var r = this.rentang(); if (this.p >= r.b - 0.05 * this.asli.sr || this.p < r.a) this.p = r.a;
    this.main = true; this._mulai(this.p, 0.08); this.ubah();
  };
  X.jeda = function () { if (!this.main) return; this.p = this.posisi(); this.main = false; this._matikan(this.gen, this.ctx.currentTime); this.gen = null; this.ubah(); };
  X._matikan = function (g, t) {
    if (!g) return; g.mati = true; clearTimeout(g.jam); g.g.gain.cancelScheduledValues(t); g.g.gain.setValueAtTime(1, t); g.g.gain.linearRampToValueAtTime(0, t + 0.012);
    var ms = Math.max(0, (t - this.ctx.currentTime) * 1000) + 60; setTimeout(function () { g.src.forEach(function (s) { try { s.stop(); } catch (e) {} s.disconnect(); }); g.g.disconnect(); }, ms);
  };
  // satu "generasi" jadwal: dari posisi p, mulai tunda detik lagi; generasi lama memudar tepat saat itu
  X._mulai = function (p, tunda) {
    var self = this, c = this.ctx, A = this.asli, h = this.hasil, sr = A.sr, hs = this.terpotong() && this.mode === 'b', lama = this.gen, g;
    var ra = this._ra(), rh = h && this._rh(), sekarang = c.currentTime, t0 = Math.ceil((sekarang + tunda) * sr) / sr;
    if (lama && tunda > 0.1) p += tunda * sr; // perubahan di tengah putar: sambung persis di posisi saat itu
    p = Math.round(p);
    g = this.gen = { src: [], t0: t0, hasilSaja: hs, mati: false, g: c.createGain(), ga: c.createGain(), gb: c.createGain() };
    if (hs) { g.awal = 0; g.akhir = h.n; g.mulai = Math.min(h.n - 1, Math.round(this._ke(p))); g.ulang = h.n < A.n && h.coba; }
    else if (this.mode === 'b') { g.awal = rh.a; g.akhir = rh.b; g.mulai = Math.max(g.awal, Math.min(p, g.akhir - 1)); g.ulang = !!h.coba; }
    else { g.awal = ra.a; g.akhir = ra.b; g.mulai = Math.max(g.awal, Math.min(p, g.akhir - 1)); g.ulang = false; }
    g.ga.connect(g.g); g.gb.connect(g.g); g.g.connect(c.destination);
    g.ga.gain.value = this.mode === 'a' ? this.vol.a : 0; g.gb.gain.value = this.mode === 'b' ? this.vol.b : 0;
    g.g.gain.setValueAtTime(0, sekarang); g.g.gain.setValueAtTime(0, t0); g.g.gain.linearRampToValueAtTime(1, t0 + 0.012);
    this._matikan(lama, t0);
    var pos = g.mulai, t = t0;
    async function blok() {
      if (g.mati) return;
      try {
        while (!g.mati && t < c.currentTime + DEPAN) {
          if (pos >= g.akhir) { if (g.ulang) pos = g.awal; else break; }
          var n = Math.min(Math.round(POTONG * sr), g.akhir - pos), tugas = [];
          if (hs) tugas.push(baca(h, pos, n), null);
          else { tugas.push(null, null); if (h && !self.terpotong() && pos < rh.b && pos + n > rh.a) tugas[0] = baca(h, pos - rh.a, n); tugas[1] = baca(A, pos, n); }
          var d = await Promise.all(tugas); if (g.mati) return;
          jadwal(d[0], g.gb, t); jadwal(d[1], g.ga, t); pos += n; t += n / sr;
        }
      } catch (e) { if (!g.mati) self.jeda(); return; }
      if (pos >= g.akhir && !g.ulang && c.currentTime >= t) { self.p = hs ? self._dari(g.akhir) : g.akhir; self.main = false; self.gen = null; g.mati = true; self.ubah(); return; }
      g.jam = setTimeout(blok, 60);
    }
    function jadwal(b, tuju, w) {
      if (!b) return; var s = c.createBufferSource(), geser = c.currentTime - w; s.buffer = b; s.connect(tuju);
      if (geser <= 0) s.start(w); else if (geser < b.duration) s.start(c.currentTime, geser); else return;
      g.src.push(s); s.onended = function () { s.disconnect(); var i = g.src.indexOf(s); if (i >= 0) g.src.splice(i, 1); };
    }
    async function baca(T, q, n) {
      var B = T.blob, o = q, k = T.cepat; if (k && q >= k.a && q + n <= k.a + k.n) { B = k.blob; o = q - k.a; }
      var a = Math.max(0, o), nch = T.nch, d = new Int16Array(await B.slice(44 + a * nch * 2, 44 + (o + n) * nch * 2).arrayBuffer()), m = d.length / nch, buf = c.createBuffer(nch, n, sr);
      for (var ch = 0; ch < nch; ch++) { var x = buf.getChannelData(ch), z = a - o; for (var i = 0; i < m && i + z < n; i++) x[i + z] = d[i * nch + ch] / 32768; }
      return buf;
    }
    blok();
  };
  root.Pemutar = Pemutar;
})(self);
