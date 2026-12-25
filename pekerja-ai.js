/* Amajing Pembersih Suara — pekerja AI. Satu pekerja = satu sesi onnxruntime-web (1 thread).
 * Dibuat saat proses dimulai dan dimatikan sesudahnya, supaya memorinya kembali. */
'use strict';
importScripts('mesin-ai.js');
var ort_, sesi, titipan = {}; // titipan: berkas AI dari halaman kalau penyimpanan perangkat penuh

function ambil(nama) {
  if (titipan[nama]) return titipan[nama].arrayBuffer();
  var url = new URL(AI.FOLDER + nama, self.location.href).href;
  var c = self.caches ? caches.open(AI.CACHE_AI).then(function (k) { return k.match(url); }).catch(function () { return null; }) : Promise.resolve(null);
  return c.then(function (r) { return r || fetch(url); }).then(function (r) { if (!r.ok) throw new Error('Berkas AI ' + nama + ' tidak bisa dibuka'); return r.arrayBuffer(); });
}
async function siapkan() {
  importScripts(AI.FOLDER + 'ort.wasm.min.js');
  ort_ = self.ort;
  ort_.env.wasm.numThreads = 1; ort_.env.wasm.proxy = false; ort_.env.logLevel = 'error';
  ort_.env.wasm.wasmPaths = { mjs: new URL(AI.FOLDER + 'ort-wasm-simd-threaded.mjs', self.location.href).href };
  ort_.env.wasm.wasmBinary = await ambil('ort-wasm-simd-threaded.wasm');
  sesi = {};
  var d = [['enc', 'enc.onnx'], ['erb', 'erb_dec.onnx'], ['df', 'df_dec.onnx']];
  for (var i = 0; i < d.length; i++) sesi[d[i][0]] = await ort_.InferenceSession.create(new Uint8Array(await ambil(d[i][1])), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
}
// baca satu channel (atau rata-rata semua channel) dari WAV 16-bit; nol di luar file
function pembaca(t) {
  return async function (p, m) {
    var y = new Float32Array(m), a = Math.max(0, p), b = Math.min(t.total, p + m); if (b <= a) return y;
    var d = new Int16Array(await t.blob.slice(44 + a * t.nch * 2, 44 + b * t.nch * 2).arrayBuffer()), n = b - a, o = a - p, i, c;
    if (t.ch >= 0) for (i = 0; i < n; i++) y[o + i] = d[i * t.nch + t.ch] / 32768;
    else for (i = 0; i < n; i++) { var s = 0; for (c = 0; c < t.nch; c++) s += d[i * t.nch + c]; y[o + i] = s / t.nch / 32768; }
    return y;
  };
}
/* sumber untuk model: dengung dikurangi dulu (kalau terdeteksi), lalu dinaikkan dengan satu gain yang sama
 * untuk seluruh file. Model menghapus ucapan yang levelnya terlalu rendah; gain dikembalikan sesudahnya. */
function pembacaModel(t) {
  var asal = pembaca(t), g = t.gain || 1, f0 = t.dengung;
  if (g === 1 && !f0) return asal;
  return async function (p, m) {
    var y, i;
    if (f0) {
      var B = t.sr / 10, a = Math.max(0, Math.floor(p / B) * B - 20 * B), b = Math.min(t.total, p + m + 20 * B); y = new Float32Array(m);
      if (b > a) { var x = AI.kurangiDengung(await asal(a, b - a), t.sr, f0), u = Math.max(p, a), v = Math.min(b, p + m); if (v > u) y.set(x.subarray(u - a, v - a), u - p); }
    } else y = await asal(p, m);
    if (g !== 1) for (i = 0; i < m; i++) y[i] *= g;
    return y;
  };
}
async function segmen(t) { // t: {blob, sr, nch, total, ch, s0, n, gain, dengung}
  var baca = pembacaModel(t), y, i;
  if (t.sr === AI.SR) y = await AI.segmen(ort_, sesi, baca, t.s0, t.n);
  else { // 24 kHz: naikkan ke 48 kHz, bersihkan, turunkan lagi (fase linear, tanpa pergeseran)
    var naik = async function (p, m) { var q = Math.ceil(m / 2); return AI.naik2(await baca(p / 2 - AI.TEPI / 2, q + AI.TEPI)).subarray(0, m).slice(); };
    var z = await AI.segmen(ort_, sesi, naik, 2 * t.s0 - AI.HOP, 2 * t.n + 2 * AI.HOP);
    y = AI.turun2(z.subarray(AI.HOP - AI.TEPI, AI.HOP + 2 * t.n + AI.TEPI));
  }
  if (t.gain !== 1) { // rekaman pelan disimpan sebagai float supaya tidak kehilangan resolusi
    var f = new Float32Array(t.n); for (i = 0; i < t.n; i++) f[i] = y[i] / t.gain; return f;
  }
  var o = new Int16Array(t.n);
  for (i = 0; i < t.n; i++) { var v = Math.round(y[i] * 32768); o[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v; }
  return o;
}
self.onmessage = async function (ev) {
  var m = ev.data;
  try {
    if (m.t === 'mulai') { titipan = m.berkas || {}; await siapkan(); titipan = {}; self.postMessage({ t: 'siap' }); }
    else if (m.t === 'segmen') { var o = await segmen(m.tugas); self.postMessage({ t: 'segmen', id: m.id, data: o }, [o.buffer]); }
  } catch (e) { self.postMessage({ t: 'galat', pesan: String(e && e.message || e) }); }
};
