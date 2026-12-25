/* Amajing Pembersih Suara — pekerja utama: membuka file bertahap, menyusun stem, tahap akhir, ekspor.
 * Audio disimpan sebagai Blob WAV 16-bit (bukan array di memori JavaScript) dan dibaca per blok,
 * jadi rekaman panjang tetap ringan. Tidak ada request keluar. */
'use strict';
importScripts('dsp.js', 'mesin-akhir.js');

var S = null; // { blob, sr, nchFile, nch, dual, n, lufs, dbtp, dengung, stem, hasil, ukur }
var tugas = 0, KOLOM = 1600, bacaSinkron = new FileReaderSync();

function kirim(m, tr) { self.postMessage(m, tr || []); }
function maju(tahap, f) { kirim({ t: 'maju', tahap: tahap, f: f }); }
function tidur() { return new Promise(function (r) { setTimeout(r, 0); }); }
function i16(v) { v = Math.round(v * 32768); return v > 32767 ? 32767 : v < -32768 ? -32768 : v; }

// ------------------------------------------------------------ Blob WAV sebagai sumber & tujuan
function Pembaca(blob, nf, n, rata, float) { this.T = float ? Float32Array : Int16Array; this.byt = float ? 4 : 2; this.k = float ? 1 : 1 / 32768; this.blob = blob; this.nf = nf; this.n = n; this.rata = rata; this.nch = rata ? 1 : nf; this.a = 0; this.b = 0; this.d = null; }
Pembaca.prototype.baca = function (p, m, out) {
  var nf = this.nf, c, i, k = 0;
  while (k < m) {
    var q = p + k;
    if (q < 0 || q >= this.n) { var z = q < 0 ? Math.min(m - k, -q) : m - k; for (c = 0; c < this.nch; c++) out[c].fill(0, k, k + z); k += z; continue; }
    if (q < this.a || q >= this.b) {
      this.a = q; this.b = Math.min(this.n, q + 131072);
      this.d = new this.T(bacaSinkron.readAsArrayBuffer(this.blob.slice(44 + this.a * nf * this.byt, 44 + this.b * nf * this.byt)));
    }
    var u = Math.min(m - k, this.b - q), d = this.d, o = (q - this.a) * nf, sk = this.k;
    if (this.rata) { var x = out[0]; for (i = 0; i < u; i++) { var s = 0; for (c = 0; c < nf; c++) s += d[o + i * nf + c]; x[k + i] = s / nf * sk; } }
    else for (c = 0; c < nf; c++) { x = out[c]; for (i = 0; i < u; i++) x[k + i] = d[o + i * nf + c] * sk; }
    k += u;
  }
};
function Penulis(sr, nch, bit) { this.sr = sr; this.nch = nch; this.bit = bit || 16; this.p = []; this.kecil = []; this.byte = 0; this.n = 0; }
Penulis.prototype.tambah = function (buf, n) {
  this.kecil.push(buf); this.byte += buf.byteLength; this.n += n;
  if (this.byte > 6e6) { this.p.push(new Blob(this.kecil)); this.kecil = []; this.byte = 0; }
};
Penulis.prototype.tulis = function (ch, n) { // ch: 1..2 channel Float32; kalau 1 dan nch 2 -> digandakan
  var nc = this.nch, c, i, x;
  if (this.bit === 16) {
    var o = new Int16Array(n * nc);
    for (c = 0; c < nc; c++) { x = ch[Math.min(c, ch.length - 1)]; for (i = 0; i < n; i++) o[i * nc + c] = i16(x[i]); }
    this.tambah(o, n);
  } else {
    var u = new Uint8Array(n * nc * 3);
    for (c = 0; c < nc; c++) { x = ch[Math.min(c, ch.length - 1)]; for (i = 0; i < n; i++) { var v = Math.max(-8388608, Math.min(8388607, Math.round(x[i] * 8388608))), k = (i * nc + c) * 3; u[k] = v; u[k + 1] = v >> 8; u[k + 2] = v >> 16; } }
    this.tambah(u, n);
  }
};
Penulis.prototype.selesai = function () { return new Blob([AKHIR.kepalaWav(this.sr, this.nch, this.bit, this.n)].concat(this.p, this.kecil), { type: 'audio/wav' }); };

// ------------------------------------------------------------ membuka file bertahap -> WAV 16-bit
function Penampung(srIn, srOut, nchIn, mono) {
  this.nc = mono ? 1 : Math.min(2, nchIn); this.w = new Penulis(srOut, this.nc); this.rs = [];
  for (var c = 0; c < this.nc; c++) this.rs.push(srIn === srOut ? null : new AKHIR.Resampler(srIn, srOut));
}
Penampung.prototype.push = function (pl, akhir) {
  var n = pl[0].length, i, k, y = pl, r = this.rs;
  if (this.nc === 1 && pl.length > 1) { var m = new Float32Array(n); for (k = 0; k < pl.length; k++) for (i = 0; i < n; i++) m[i] += pl[k][i] / pl.length; y = [m]; }
  y = y.slice(0, this.nc).map(function (x, c) { return r[c] ? r[c].push(x, akhir) : x; });
  if (y[0].length) this.w.tulis(y, y[0].length);
};
async function bukaWav(file, f, plan, cek) {
  var p = new Penampung(f.sr, plan.sr, f.nch, plan.mono), langkah = Math.floor(3e6 / f.bf), i;
  for (i = 0; i < f.n; i += langkah) {
    var m = Math.min(langkah, f.n - i);
    p.push(AKHIR.uraiWav(await file.slice(f.awal + i * f.bf, f.awal + (i + m) * f.bf).arrayBuffer(), f), i + m >= f.n);
    maju('buka', (i + m) / f.n); if (cek()) throw new Error('BATAL');
  }
  return p.w;
}
// bingkai ADTS buatan VIDEO.ambilSuara -> bentuk yang sama dengan DSP.parseMp3
function uraiAdts(u) {
  var of = [], pj = [], p = 0, sr = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350][u[2] >> 2 & 15], ch = (u[2] & 1) << 2 | u[3] >> 6;
  while (p + 7 <= u.length) { var L = (u[p + 3] & 3) << 11 | u[p + 4] << 3 | u[p + 5] >> 5; if (u[p] !== 255 || L < 8 || p + L > u.length) return null; of.push(p); pj.push(L); p += L; }
  return sr && ch ? { sampleRate: sr, channels: ch === 7 ? 8 : ch, spf: 1024, count: of.length, offsets: of, lengths: pj } : null;
}
async function bukaPadat(file, adts, plan, cek) { // MP3, atau AAC dari video: didekode bertahap
  if (typeof AudioDecoder === 'undefined' || typeof EncodedAudioChunk === 'undefined') throw new Error('no-webcodecs');
  var u8 = new Uint8Array(await file.arrayBuffer()), info = adts ? uraiAdts(u8) : DSP.parseMp3(u8);
  if (!info || info.count < 10) throw new Error('mp3-parse');
  var cfg = { codec: adts ? 'mp4a.40.2' : 'mp3', sampleRate: info.sampleRate, numberOfChannels: info.channels }, sup = await AudioDecoder.isConfigSupported(cfg);
  if (!sup || !sup.supported) throw new Error('mp3-unsupported');
  var p = new Penampung(info.sampleRate, plan.sr, info.channels, plan.mono), err = null, tumpuk = [], tn = 0;
  function dorong(akhir) {
    if (!tn && !akhir) return; var nc = tumpuk.length ? tumpuk[0].length : 1, pl = [], c;
    for (c = 0; c < nc; c++) { var x = new Float32Array(tn), o = 0; tumpuk.forEach(function (b) { x.set(b[Math.min(c, b.length - 1)], o); o += b[0].length; }); pl.push(x); }
    tumpuk = []; tn = 0; if (nc < p.nc) pl.push(pl[0]); p.push(pl, akhir);
  }
  var dec = new AudioDecoder({
    output: function (ad) {
      try {
        if (ad.sampleRate !== info.sampleRate) throw new Error('mp3-rate');
        var pl = []; for (var k = 0; k < ad.numberOfChannels; k++) { var x = new Float32Array(ad.numberOfFrames); ad.copyTo(x, { planeIndex: k, format: 'f32-planar' }); pl.push(x); }
        tumpuk.push(pl); tn += ad.numberOfFrames; if (tn > 60000) dorong(false);
      } catch (e) { err = e; } finally { ad.close(); }
    }, error: function (e) { err = e; }
  });
  dec.configure(cfg);
  var us = 1e6 * info.spf / info.sampleRate, i = 0;
  while (i < info.count) {
    var stop = Math.min(info.count, i + 300);
    for (; i < stop; i++) dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(i * us), duration: Math.round(us), data: u8.subarray(info.offsets[i], info.offsets[i] + info.lengths[i]) }));
    maju('buka', i / info.count * 0.98);
    do { await new Promise(function (r) { setTimeout(r, dec.decodeQueueSize > 100 ? 4 : 0); }); if (cek()) { dec.close(); throw new Error('BATAL'); } } while (!err && dec.decodeQueueSize > 100);
    if (err) throw err;
  }
  await dec.flush(); if (err) throw err; dorong(true); try { dec.close(); } catch (e) {}
  if (p.w.n < info.count * info.spf * plan.sr / info.sampleRate * 0.9) throw new Error('mp3-short');
  return p.w;
}

// ------------------------------------------------------------ analisis rekaman asli
async function analisis(blob, sr, nf, n, cek) {
  var B = AKHIR.BLOK, bl = [new Float32Array(B), new Float32Array(B)], src = new Pembaca(blob, nf, n, false), mt = new AKHIR.Meter(sr, nf, 1, true), pk = new Float32Array(KOLOM), p, m, i, sel = 0, jum = 0;
  for (p = 0; p < n; p += m) {
    m = Math.min(B, n - p); src.baca(p, m, bl); mt.push(bl, m);
    for (var c = 0; c < nf; c++) puncakKe(pk, bl[c], m, p, 0, n);
    if (nf === 2) for (i = 0; i < m; i += 3) { var a = bl[0][i], b = bl[1][i]; sel += (a - b) * (a - b); jum += (a + b) * (a + b); }
    if ((p / B) % 8 === 0) { maju('analisis', p / n); await tidur(); if (cek()) throw new Error('BATAL'); }
  }
  var dual = nf === 2 && sel <= jum * 1e-5, o = { blob: blob, sr: sr, nchFile: nf, nch: dual ? 1 : nf, dual: dual, n: n, lufs: mt.lufs(), dbtp: mt.dbtp(), puncak: pk, gainAI: AKHIR.gainModel(mt.e) };
  o.asli = new Pembaca(blob, nf, n, dual);
  o.dengung = AKHIR.cariDengung(o.asli, sr);
  return o;
}
function puncakKe(pk, x, m, p, a, n) { // p: posisi sampel pertama; jendela tampilan [a, a+n)
  var K = pk.length, i = 0;
  while (i < m) {
    var k = Math.floor((p + i - a) * K / n), u = Math.min(m, Math.max(i + 1, Math.ceil((k + 1) * n / K) + a - p)), v = 0;
    for (; i < u; i++) { var y = x[i]; if (y < 0) y = -y; if (y > v) v = y; }
    if (k >= 0 && k < K && v > pk[k]) pk[k] = v;
  }
}
function siapkanS(o) {
  S = o;
  kirim({ t: 'siap', blob: o.blob, sr: o.sr, nch: o.nchFile, n: o.n, dual: o.dual, lufs: o.lufs, dbtp: o.dbtp, dengung: o.dengung, puncak: o.puncak, gainAI: o.gainAI });
}

// ------------------------------------------------------------ menyusun stem dari segmen (urutan datang bebas)
var susun = null;
function stemMulai(m) { susun = { mulai: m.mulai, n: m.n, X: m.X, seg: m.seg, nch: m.nch, no: m.no, float: m.float, ada: {}, k: 0, ekor: null, w: new Penulis(S.sr, m.nch, m.float ? 32 : 16) }; }
function stemBagian(m) {
  var s = susun; if (!s) return;
  (s.ada[m.k] = s.ada[m.k] || [])[m.ch] = m.data;
  for (;;) {
    var b = s.ada[s.k], c, i; if (!b) return; for (c = 0; c < s.nch; c++) if (!b[c]) return;
    var g = s.seg[s.k], akhir = s.k === s.seg.length - 1, n = g.n, X = s.X, o = new (s.float ? Float32Array : Int16Array)(n * s.nch), bulat = s.float ? function (v) { return v; } : Math.round;
    for (c = 0; c < s.nch; c++) {
      var d = b[c]; for (i = 0; i < n; i++) o[i * s.nch + c] = d[i];
      if (s.ekor) { var e = s.ekor[c], L = Math.min(X, n); for (i = 0; i < L; i++) { var f = (i + 0.5) / X; o[i * s.nch + c] = bulat(d[i] * f + e[i] * (1 - f)); } }
    }
    s.ekor = akhir ? null : b.map(function (d) { return d.slice(n, n + X); });
    s.w.tambah(o, n); delete s.ada[s.k]; s.k++;
    if (akhir) { susun = null; return stemJadi({ blob: s.w.selesai(), n: s.w.n, nch: s.nch, float: s.float, mulai: s.mulai, no: s.no, ai: true }); }
  }
}
// stem baru menunggu di S.baru; stem & hasil lama baru diganti setelah tahap akhirnya selesai (akhir)
async function stemJadi(w) {
  var no = ++tugas, r = new Pembaca(w.blob, w.nch, w.n, false, w.float), daya = w.float ? S.gainAI * S.gainAI : 1, B = Math.round(S.sr / 100) * 50, bl = [new Float32Array(B), new Float32Array(B)], hop = B / 50;
  var mt = new AKHIR.Meter(S.sr, w.nch, S.dual ? 2 : 1, false), pw = new Float32Array(Math.ceil(w.n / hop)), p, m, i, t0 = Date.now();
  for (p = 0; p < w.n; p += m) {
    m = Math.min(B, w.n - p); r.baca(p, m, bl); mt.push(bl, m);
    for (var c = 0; c < w.nch; c++) for (i = 0; i < m; i++) pw[((p + i) / hop) | 0] += bl[c][i] * bl[c][i] * daya / hop / w.nch;
    if (Date.now() - t0 > 80) { await tidur(); t0 = Date.now(); if (no !== tugas) return; }
  }
  S.baru = { r: r, n: w.n, mulai: w.mulai, lufs: mt.lufs(), pw: pw, ai: !!w.ai };
  kirim({ t: 'stemSiap', no: w.no });
}
// dijalankan di pekerja terpisah (perhitungannya sinkron), jadi Batal cukup mematikan pekerja itu.
// mesin klasik v1; filter 80 Hz/notch dikerjakan tahap akhir supaya campuran tidak bergeser fase
function klasik(m) {
  var nc = S.nch, n = m.n, o = [], h = [], c, p, B = AKHIR.BLOK, bl = [new Float32Array(B), new Float32Array(B)], i;
  for (c = 0; c < nc; c++) o.push(new Int16Array(n));
  for (p = 0; p < n; p += B) { var u = Math.min(B, n - p); S.asli.baca(m.mulai + p, u, bl); for (c = 0; c < nc; c++) for (i = 0; i < u; i++) o[c][p + i] = i16(bl[c][i]); }
  var prof = m.opsi.contoh ? { mode: 'manual', start: m.opsi.contoh.a * S.sr - m.mulai, end: m.opsi.contoh.b * S.sr - m.mulai } : { mode: 'auto' };
  if (m.opsi.contoh && (prof.start < 0 || prof.end > n)) { // contoh di luar potongan "Coba 15 detik": tempelkan contohnya di depan
    var ca = Math.floor(m.opsi.contoh.a * S.sr), cn = Math.min(10 * S.sr, Math.floor(m.opsi.contoh.b * S.sr) - ca), t = [new Float32Array(cn), new Float32Array(cn)]; S.asli.baca(ca, cn, t);
    o = o.map(function (x, k) { var y = new Int16Array(n + cn); for (i = 0; i < cn; i++) y[i] = i16(t[k][i]); y.set(x, cn); return y; });
    prof = { mode: 'manual', start: 0, end: cn }; var geser = cn;
  }
  var lt = 0;
  for (c = 0; c < nc; c++) {
    h.push(new Int16Array(o[c].length));
    DSP.processChannel(o[c], h[c], S.sr, { strength: m.opsi.tingkat, hum: false, snore: m.opsi.dengkur, tanpaFilter: true, profile: prof }, function (f) { var d = Date.now(); if (d - lt > 120) { lt = d; maju('proses', (c + f) / nc); } });
    DSP.applyGain(h[c], 2); o[c] = null; if (geser) h[c] = h[c].subarray(geser);
  }
  var w = new Penulis(S.sr, nc);
  for (p = 0; p < n; p += 1 << 17) { u = Math.min(1 << 17, n - p); var q = new Int16Array(u * nc); for (c = 0; c < nc; c++) for (i = 0; i < u; i++) q[i * nc + c] = h[c][p + i]; w.tambah(q, u); }
  kirim({ t: 'klasikJadi', stem: { blob: w.selesai(), n: w.n, nch: nc, mulai: m.mulai, no: m.no } });
}

// ------------------------------------------------------------ tahap akhir
function siapAkhir(P, cek, st) {
  var simpan = AKHIR.cariJeda(st.pw, S.sr, st.n, P.jeda), pt = P.potong, pudar = null; // potong: [a, b) dalam sampel rekaman asli
  if (pt) { var pa = Math.max(0, Math.min(st.n - 1, pt[0] - st.mulai)), pb = Math.max(pa + 1, Math.min(st.n, pt[1] - st.mulai)); simpan = AKHIR.potongDaftar(simpan, pa, pb); pudar = { awal: pa > 0, akhir: pb < st.n }; }
  var dg = P.dengung === 'auto' ? S.dengung : P.dengung === '50' ? 50 : P.dengung === '60' ? 60 : 0;
  return { sr: S.sr, sumber: new AKHIR.Sumber(S.asli, st.r, P.kuat, simpan, st.mulai, S.sr), P: P, dengung: dg, acuan: st.lufs, lufsAsli: S.lufs, ai: st.ai, bobot: S.dual ? 2 : 1, cek: cek, simpan: simpan, pudar: pudar };
}
async function akhir(m) {
  var no = ++tugas, cek = function () { return no !== tugas; }, P = m.P, baru = !!m.baru && !!S.baru, st = baru ? S.baru : S.stem, ukur = baru ? {} : S.ukur, o = siapAkhir(P, cek, st), n = o.sumber.n, nc = S.dual ? 2 : S.nch, w;
  // file panjang: potongan di sekitar posisi putar dikerjakan dulu supaya perubahan langsung terdengar
  if (!baru && S.hasil && n > 90 * S.sr && !P.jeda && o.simpan.length === 1 && S.hasil.simpan.length === 1 && S.hasil.n === n && S.hasil.simpan[0].src === o.simpan[0].src) {
    w = new Penulis(S.sr, nc); var a = Math.max(0, Math.min(n - S.sr, Math.round(m.pos) - o.simpan[0].src - S.sr)), b = Math.min(n, a + 25 * S.sr);
    var g = P.lufs == null ? 0 : S.hasil.P.lufs == null ? AKHIR.hitungGain(P.lufs, st.lufs, st.lufs, S.lufs, st.ai) : S.hasil.gain + P.lufs - S.hasil.P.lufs;
    await AKHIR.render(Object.assign({}, o, { jendela: { a: a, b: b }, gain: g, tulis: function (c, k) { w.tulis(c, k); } }));
    if (cek()) return; kirim({ t: 'cepat', a: a, n: w.n, blob: w.selesai() });
  }
  var pk = new Float32Array(KOLOM), sg = o.simpan, si;
  w = new Penulis(S.sr, nc); si = 0;
  var kunci = JSON.stringify([P.kuat, P.hp, o.dengung, P.eq, P.deess, P.komp, P.jeda, P.lufs == null, P.potong || 0]);
  var h = await AKHIR.render(Object.assign(o, {
    ukur: ukur[kunci], maju: function (f) { maju('akhir', f); },
    ulang: function () { w = new Penulis(S.sr, nc); pk.fill(0); si = 0; },
    tulis: function (c, k, pos) {
      w.tulis(c, k); var q = 0;
      while (q < k) { while (si < sg.length - 1 && pos + q >= sg[si + 1].dst) si++; var g2 = sg[si], u = Math.min(k - q, g2.dst + g2.len - pos - q); c.forEach(function (x) { puncakKe(pk, x.subarray(q, q + u), u, g2.src + pos + q - g2.dst, 0, st.n); }); q += u; }
    }
  }));
  if (cek()) return;
  // yang lama disimpan sampai halaman menerima hasil ini: Batal bisa datang tepat sesudah selesai
  S.lama = { id: m.id, stem: S.stem, ukur: S.ukur, hasil: S.hasil };
  S.stem = st; if (baru) S.baru = null; S.ukur = {}; S.ukur[kunci] = h.ukur;
  S.hasil = { blob: w.selesai(), n: w.n, nch: nc, P: P, gain: h.gain, ukur: h.ukur, simpan: sg, mulai: st.mulai };
  kirim({ t: 'hasil', id: m.id, acuan: st.lufs, blob: S.hasil.blob, sr: S.sr, nch: nc, n: w.n, mulai: st.mulai, nStem: st.n, simpan: sg, puncak: pk, lufs: h.lufs, lufsA: h.lufsA, dbtp: h.dbtp, gain: h.gain, latar: h.latar, jarak: h.jarak, sela: sela(st.pw), dengung: o.dengung });
}
// porsi waktu tanpa ucapan (stem 20 dB di bawah bagian kerasnya); tanpa sela, noise latar tidak bisa diukur
function sela(pw) {
  var u = Float32Array.from(pw).sort(), a = u[Math.floor(u.length * 0.95)] / 100, i = 0; while (i < u.length && u[i] < a) i++;
  return u.length ? i / u.length : 0;
}
// WAV 24-bit dan MP3 dihitung ulang dari float. MP3 memakai plafon lebih rendah karena kompresinya menambah puncak.
async function ekspor(m) {
  var no = ++tugas, cek = function () { return no !== tugas; }, H = S.hasil, o = siapAkhir(H.P, cek, S.stem), w, blob, opsi = { ukur: H.ukur, gain: H.gain, maju: function (f) { maju('ekspor', f); } };
  if (m.format === 'utuh') { // untuk video: seluruh durasi, tanpa potongan apa pun, plafon seperti MP3 karena masih akan dikompresi
    if (H.P.jeda || H.P.potong) { o = siapAkhir(Object.assign({}, H.P, { jeda: 0, potong: null }), cek, S.stem); opsi = { maju: opsi.maju, ulang: function () { w = new Penulis(S.sr, H.nch); } }; }
    w = new Penulis(S.sr, H.nch); opsi.plafon = AKHIR.PLAFON_MP3; opsi.tulis = function (c, k) { w.tulis(c, k); };
    await AKHIR.render(Object.assign(o, opsi)); blob = w.selesai();
  } else if (m.format === 'wav24') {
    w = new Penulis(S.sr, H.nch, 24); opsi.tulis = function (c, k) { w.tulis(c, k); };
    await AKHIR.render(Object.assign(o, opsi)); blob = w.selesai();
  } else {
    if (typeof lamejs === 'undefined') importScripts('lib/lame.min.js');
    var enc = new lamejs.Mp3Encoder(H.nch, S.sr, m.kbps), B = 1152 * 8, parts = [], isi = 0, L = new Int16Array(B), R = H.nch === 2 ? new Int16Array(B) : null;
    function sandi(n) { var a = L.subarray(0, n), out = R ? enc.encodeBuffer(a, R.subarray(0, n)) : enc.encodeBuffer(a); if (out.length) parts.push(new Uint8Array(out)); isi = 0; }
    opsi.plafon = AKHIR.PLAFON_MP3;
    opsi.tulis = function (c, k) { var x = c[0], y = c[c.length - 1]; for (var i = 0; i < k; i++) { L[isi] = i16(x[i]); if (R) R[isi] = i16(y[i]); if (++isi === B) sandi(B); } };
    await AKHIR.render(Object.assign(o, opsi)); if (isi) sandi(isi);
    var f = enc.flush(); if (f.length) parts.push(new Uint8Array(f));
    blob = new Blob(parts, { type: 'audio/mpeg' });
  }
  if (!cek()) kirim({ t: 'ekspor', id: m.id, blob: blob, format: m.format });
}

// keadaan lengkap satu rekaman (daftar file): bisa disimpan halaman tanpa menahan pekerja, lalu dipulihkan di pekerja baru
function keadaan() {
  var o = Object.assign({}, S), s = S.stem; delete o.asli; delete o.baru; delete o.lama; delete o.puncak;
  o.stem = { blob: s.r.blob, nf: s.r.nf, float: s.r.k === 1, n: s.n, mulai: s.mulai, lufs: s.lufs, pw: s.pw, ai: s.ai }; return o;
}
function pulihkan(o, puncak) {
  S = o; var s = o.stem; o.puncak = puncak; o.asli = new Pembaca(o.blob, o.nchFile, o.n, o.dual);
  o.stem = { r: new Pembaca(s.blob, s.nf, s.n, false, s.float), n: s.n, mulai: s.mulai, lufs: s.lufs, pw: s.pw, ai: s.ai };
}

// gambar: puncak asli pada rentang tertentu, dan spektrogram asli/hasil (dihitung hanya kalau diminta)
var noGambar = 0;
async function gambar(m) {
  var no = ++noGambar, s0 = S, cek = function () { return no !== noGambar || S !== s0; }, K = 480, R = 96, a = m.a, n = m.n, o = { t: 'gambar', a: a, n: n, versi: m.versi, kolom: K, baris: R };
  if (m.asli) {
    var pk = new Float32Array(KOLOM), B = AKHIR.BLOK, bl = [new Float32Array(B), new Float32Array(B)], p, u;
    if (a === 0 && n === S.n) pk = S.puncak; else for (p = 0; p < n; p += u) { u = Math.min(B, n - p); S.asli.baca(a + p, u, bl); for (var c = 0; c < S.nch; c++) puncakKe(pk, bl[c], u, p, 0, n); }
    o.puncak = pk;
  }
  if (m.spekAsli) o.spekAsli = await AKHIR.spektro(function (p, k, b) { r1.baca(a + p, k, b); }, n, S.nch, S.sr, K, R, cek);
  if (m.spekHasil && S.hasil) { var H = S.hasil, r2 = new Pembaca(H.blob, H.nch, H.n, false); o.spekHasil = await AKHIR.spektro(function (p, k, b) { r2.baca(p, k, b); }, H.n, H.nch, S.sr, K, R, cek); }
  if (!cek()) kirim(o);
}
var r1 = { baca: function (p, k, b) { S.asli.baca(p, k, b); } };

self.onmessage = async function (ev) {
  var m = ev.data;
  try {
    if (m.t === 'buka') {
      var no = ++tugas, cek = function () { return no !== tugas; };
      var w = m.wav ? await bukaWav(m.file, m.wav, m.plan, cek) : await bukaPadat(m.file, m.adts, m.plan, cek);
      if (cek()) return; siapkanS(await analisis(w.selesai(), w.sr, w.nch, w.n, cek));
    } else if (m.t === 'muat') { no = ++tugas; siapkanS(await analisis(m.blob, m.sr, m.nch, m.n, function () { return no !== tugas; })); }
    else if (m.t === 'stemMulai') stemMulai(m);
    else if (m.t === 'stemBagian') await stemBagian(m);
    else if (m.t === 'stemPakai') await stemJadi(m.stem);
    else if (m.t === 'klasik') { S = { sr: m.sr, nch: m.dual ? 1 : m.nch, asli: new Pembaca(m.blob, m.nch, m.total, m.dual) }; klasik(m); }
    else if (m.t === 'akhir') await akhir(m);
    else if (m.t === 'ekspor') await ekspor(m);
    else if (m.t === 'gambar') await gambar(m);
    else if (m.t === 'keadaan') kirim({ t: 'keadaan', S: keadaan() });
    else if (m.t === 'pulihkan') pulihkan(m.S, m.puncak);
    else if (m.t === 'batal') {
      tugas++; susun = null; if (!S) return; S.baru = null;
      if (S.lama && S.lama.id === m.id) { S.stem = S.lama.stem; S.ukur = S.lama.ukur; S.hasil = S.lama.hasil; } S.lama = null;
    } else if (m.t === 'terima') { if (S.lama && S.lama.id === m.id) S.lama = null; }
  } catch (e) {
    var s = String(e && e.message || e); if (s === 'BATAL') return;
    kirim({ t: 'galat', saat: m.t, kode: s === 'RANGE_TOO_SHORT' ? 'contoh' : /memory|alloc|Array buffer|could not be read/i.test(s) ? 'memori' : 'lain', pesan: s });
  }
};
