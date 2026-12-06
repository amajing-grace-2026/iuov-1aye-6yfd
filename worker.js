/* Amajing Pembersih Suara — Web Worker.
 * Menyimpan audio (Int16), menjalankan pembersihan, membuat WAV/MP3.
 * Tidak ada request jaringan selain memuat dsp.js dan lib/lame.min.js dari folder aplikasi sendiri.
 */
'use strict';
importScripts('dsp.js');

var S = { sr: 0, orig: null, res: null, ready: false, mp3: null };
var lastPost = 0;

function post(m, tr) { self.postMessage(m, tr || []); }
function progress(stage, f) {
  var now = Date.now();
  if (f < 1 && now - lastPost < 120) return;
  lastPost = now;
  post({ type: 'progress', stage: stage, value: f });
}
function loaded() {
  S.res = null; S.mp3 = null; S.ready = true;
  post({ type: 'loaded', sampleRate: S.sr, channels: S.orig.length, length: S.orig[0].length, peaks: DSP.peaks(S.orig, 2000) });
}

// ---------- Decode MP3 bertahap dengan WebCodecs (hemat memori untuk file panjang)
function decodeMp3(buf, targetRate, mono) {
  if (typeof AudioDecoder === 'undefined' || typeof EncodedAudioChunk === 'undefined') return Promise.reject(new Error('no-webcodecs'));
  var u8 = new Uint8Array(buf), info = DSP.parseMp3(u8);
  if (!info || info.count < 10) return Promise.reject(new Error('mp3-parse'));
  var cfg = { codec: 'mp3', sampleRate: info.sampleRate, numberOfChannels: info.channels };
  return AudioDecoder.isConfigSupported(cfg).then(function (sup) {
    if (!sup || !sup.supported) throw new Error('mp3-unsupported');
    var rate = Math.min(targetRate, info.sampleRate);
    var outCh = mono ? 1 : Math.min(2, info.channels);
    var expected = Math.floor(info.count * info.spf * rate / info.sampleRate);
    var cap = expected + 8192, out = [], rs = [], c;
    for (c = 0; c < outCh; c++) { out.push(new Int16Array(cap)); rs.push(rate < info.sampleRate ? new DSP.Resampler(info.sampleRate, rate) : null); }
    var w = 0, err = null;
    function write(c, f) { // f: Float32Array
      var o = out[c], base = w;
      for (var i = 0; i < f.length && base + i < cap; i++) o[base + i] = DSP.toI16(f[i] * 32768);
      return f.length;
    }
    var dec = new AudioDecoder({
      output: function (ad) {
        try {
          var n = ad.numberOfFrames, nch = ad.numberOfChannels, planes = [], k, i;
          for (k = 0; k < nch; k++) { var pl = new Float32Array(n); ad.copyTo(pl, { planeIndex: k, format: 'f32-planar' }); planes.push(pl); }
          var srcs = [];
          if (outCh === 1) {
            var mix = planes[0];
            if (nch > 1) { mix = new Float32Array(n); for (k = 0; k < nch; k++) for (i = 0; i < n; i++) mix[i] += planes[k][i] / nch; }
            srcs.push(mix);
          } else { srcs.push(planes[0]); srcs.push(planes[Math.min(1, nch - 1)]); }
          var adv = 0;
          for (k = 0; k < outCh; k++) adv = write(k, rs[k] ? rs[k].push(srcs[k]) : srcs[k]);
          w = Math.min(cap, w + adv);
        } catch (e) { err = e; } finally { ad.close(); }
      },
      error: function (e) { err = e; }
    });
    dec.configure(cfg);
    var i = 0, us = 1e6 * info.spf / info.sampleRate;
    return new Promise(function (resolve, reject) {
      function pump() {
        if (err) return reject(err);
        var stop = Math.min(info.count, i + 400);
        for (; i < stop; i++) {
          dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(i * us), duration: Math.round(us),
            data: u8.subarray(info.offsets[i], info.offsets[i] + info.lengths[i]) }));
        }
        progress('decode', i / info.count * 0.98);
        if (i < info.count) {
          (function wait() { if (err) return reject(err); if (dec.decodeQueueSize > 100) setTimeout(wait, 5); else setTimeout(pump, 0); })();
        } else {
          dec.flush().then(function () {
            try { dec.close(); } catch (e) {}
            if (err) return reject(err);
            if (w < expected * 0.9) return reject(new Error('mp3-short'));
            S.sr = rate; S.orig = out.map(function (a) { return a.subarray(0, w); });
            resolve();
          }, reject);
        }
      }
      pump();
    });
  });
}

function processAll(opts) {
  var nc = S.orig.length, L = S.orig[0].length, stats = [], c;
  if (!S.res) { S.res = []; for (c = 0; c < nc; c++) S.res.push(new Int16Array(L)); }
  S.mp3 = null;
  var prof = opts.profile;
  if (prof && prof.mode === 'manual') prof = { mode: 'manual', start: prof.startSec * S.sr, end: prof.endSec * S.sr };
  for (c = 0; c < nc; c++) {
    (function (c) {
      stats.push(DSP.processChannel(S.orig[c], S.res[c], S.sr,
        { strength: opts.strength, hum: opts.hum, snore: opts.snore, profile: prof },
        function (f) { progress('process', (c + f) / nc); }));
    })(c);
  }
  var peak = 0, quiet = 0, loud = 0, snore = 0;
  stats.forEach(function (s) { peak = Math.max(peak, s.peak); quiet += s.quietDb / nc; loud += s.loudDb / nc; snore = Math.max(snore, s.snoreSec); });
  // skala buffer 0,5 -> faktor 2; normalisasi: puncak ke -1 dBFS (0,891)
  var gain = 1;
  if (opts.normalize && peak > 1e-6) gain = 0.891 / peak;
  else if (peak > 1) gain = 1 / peak; // cegah clipping
  for (c = 0; c < nc; c++) DSP.applyGain(S.res[c], 2 * gain);
  var wav = new Blob(DSP.wavParts(S.res, S.sr), { type: 'audio/wav' });
  post({ type: 'done', wav: wav, stats: { quietDb: quiet, loudDb: loud, gainDb: 20 * Math.log10(gain), snoreSec: snore } });
}

self.onmessage = function (ev) {
  var m = ev.data;
  try {
    if (m.type === 'load') {
      S.sr = m.sampleRate; S.orig = m.channels; loaded();
    } else if (m.type === 'decodeMp3') {
      decodeMp3(m.buffer, m.targetRate, m.mono).then(loaded, function (e) {
        S.orig = null;
        post({ type: 'decodeFail', reason: String(e && e.message || e) });
      });
    } else if (m.type === 'process') {
      if (!S.ready) throw new Error('Audio belum siap.');
      processAll(m.opts);
    } else if (m.type === 'mp3') {
      if (!S.res) throw new Error('Belum ada hasil.');
      if (!S.mp3) {
        if (typeof lamejs === 'undefined') importScripts('lib/lame.min.js');
        var parts = DSP.encodeMp3(lamejs, S.res, S.sr, function (f) { progress('mp3', f); });
        S.mp3 = new Blob(parts, { type: 'audio/mpeg' });
      }
      post({ type: 'mp3done', blob: S.mp3 });
    }
  } catch (e) {
    var msg = String(e && e.message || e);
    post({ type: 'error', code: msg === 'RANGE_TOO_SHORT' ? 'range' : (/memory|alloc|Array buffer/i.test(msg) ? 'memory' : 'other'), message: msg });
  }
};
