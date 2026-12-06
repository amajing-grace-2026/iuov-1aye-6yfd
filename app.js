/* Amajing Pembersih Suara — antarmuka. Tidak ada request jaringan, tidak ada analytics. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  var BATAS_PENUH = 12 * 60, BATAS_SEDANG = 30 * 60; // detik
  var KET_KEKUATAN = [
    'Ringan: noise dikurangi maksimal ±10 dB. Paling aman untuk suara.',
    'Sedang: noise dikurangi maksimal ±16 dB. Cocok untuk kebanyakan rekaman.',
    'Kuat: noise dikurangi maksimal ±24 dB. Bisa membuat suara terdengar sedikit "berkumur".'
  ];

  var st = {
    file: null, worker: null, sr: 0, ch: 0, len: 0, dur: 0, peaks: null,
    sel: null, // {a, b} detik
    wavBlob: null, wavUrl: null, origUrl: null, mp3Blob: null,
    busy: false, aktif: 'hasil', settingsKey: '', resultKey: ''
  };
  var audA = $('audio-asli'), audB = $('audio-hasil');

  // ------------------------------------------------------------ util
  function fmtWaktu(s) {
    if (!isFinite(s) || s < 0) s = 0;
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), d = Math.floor(s % 60);
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (d < 10 ? '0' : '') + d;
  }
  function fmtPresisi(s) { var m = Math.floor(s / 60), d = s - m * 60; return m + ':' + (d < 10 ? '0' : '') + d.toFixed(1).replace('.', ','); }
  function fmtDetik(s) { return s.toFixed(1).replace('.', ','); }
  function fmtDb(x) { return (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(1).replace('.', ',') + ' dB'; }
  function tunggu() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function progres(id, f, teks) {
    var el = $(id); el.hidden = f === null;
    if (f === null) return;
    el.querySelector('i').style.width = Math.round(Math.max(0, Math.min(1, f)) * 100) + '%';
    el.querySelector('.ptext').textContent = teks || '';
  }
  function pesan(id, teks, info) {
    var el = $(id); el.hidden = !teks; el.textContent = teks || ''; el.classList.toggle('info', !!info);
  }
  function namaDasar(n) { return (n || 'audio').replace(/\.[^.]+$/, '') || 'audio'; }
  function unduhBlob(blob, nama) {
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = nama; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }
  var PESAN_MEMORI = 'Memori perangkat tidak cukup untuk file sepanjang ini. Coba potong rekaman menjadi beberapa bagian (misalnya per 20–30 menit), tutup aplikasi lain, atau pakai laptop.';

  // ------------------------------------------------------------ worker
  function workerBaru() {
    if (st.worker) st.worker.terminate();
    var w = new Worker('worker.js');
    w.onmessage = onWorker;
    w.onerror = function (e) {
      e.preventDefault && e.preventDefault();
      selesaiSibuk();
      progres('prog-siap', null); progres('prog-proses', null); progres('prog-mp3', null);
      var t = 'Terjadi kesalahan saat memproses. ' + PESAN_MEMORI;
      if (!st.len) pesan('pesan-file', t); else pesan('pesan-proses', t);
      st.worker = null;
    };
    st.worker = w;
    return w;
  }
  var tungguLoad = null;
  function onWorker(ev) {
    var m = ev.data;
    if (m.type === 'progress') {
      if (m.stage === 'decode') progres('prog-siap', m.value, 'Membuka audio… ' + Math.round(m.value * 100) + '%');
      else if (m.stage === 'process') progres('prog-proses', m.value, 'Membersihkan… ' + Math.round(m.value * 100) + '%');
      else if (m.stage === 'mp3') progres('prog-mp3', m.value, 'Membuat MP3… ' + Math.round(m.value * 100) + '%');
    } else if (m.type === 'loaded' || m.type === 'decodeFail') {
      if (tungguLoad) { var f = tungguLoad; tungguLoad = null; f(m); }
    } else if (m.type === 'done') {
      hasilSiap(m);
    } else if (m.type === 'mp3done') {
      st.mp3Blob = m.blob; selesaiSibuk(); progres('prog-mp3', null);
      unduhBlob(m.blob, namaDasar(st.file.name) + '-bersih.mp3');
    } else if (m.type === 'error') {
      var saatMp3 = !$('prog-mp3').hidden;
      selesaiSibuk(); progres('prog-proses', null); progres('prog-mp3', null);
      var t = m.code === 'range' ? 'Bagian contoh noise terlalu pendek. Pilih minimal ±0,5 detik yang isinya noise saja.'
        : m.code === 'memory' ? PESAN_MEMORI : 'Maaf, terjadi kesalahan: ' + m.message;
      if (saatMp3) pesan('pesan-hasil', t); else pesan('pesan-proses', t);
    }
  }
  function mintaLoad(msg, transfer) {
    return new Promise(function (resolve) { tungguLoad = resolve; st.worker.postMessage(msg, transfer || []); });
  }

  // ------------------------------------------------------------ membuka file
  function durasiMetadata(url) {
    return new Promise(function (resolve) {
      var a = new Audio(), done = false;
      function selesai(v) { if (done) return; done = true; a.removeAttribute('src'); try { a.load(); } catch (e) {} resolve(v); }
      a.preload = 'metadata';
      a.onloadedmetadata = function () { selesai(isFinite(a.duration) && a.duration > 0 ? a.duration : 0); };
      a.onerror = function () { selesai(0); };
      setTimeout(function () { selesai(0); }, 5000);
      a.src = url;
    });
  }
  function rencana(dur) {
    if (dur <= BATAS_PENUH) return { rate: 44100, mono: false };
    if (dur <= BATAS_SEDANG) return { rate: 22050, mono: true };
    return { rate: 16000, mono: true };
  }

  function resetHasil() {
    audA.pause(); audB.pause();
    if (st.wavUrl) URL.revokeObjectURL(st.wavUrl);
    st.wavBlob = null; st.wavUrl = null; st.mp3Blob = null; st.resultKey = '';
    audB.removeAttribute('src');
    $('kartu-hasil').hidden = true; $('ringkas').textContent = '';
    pesan('pesan-hasil', ''); pesan('pesan-proses', ''); $('berubah').hidden = true;
  }

  function bukaFile(file) {
    if (!file || st.busy) return;
    resetHasil();
    if (st.origUrl) URL.revokeObjectURL(st.origUrl);
    st.file = file; st.len = 0; st.peaks = null; st.sel = null; updatePilihan();
    $('kartu-atur').hidden = true; $('info').hidden = true; $('drop').hidden = true;
    pesan('pesan-file', '');
    st.origUrl = URL.createObjectURL(file);
    audA.src = st.origUrl;
    mulaiSibuk();
    progres('prog-siap', 0, 'Membaca file…');
    workerBaru();
    var plan, dur;
    durasiMetadata(st.origUrl).then(function (d) {
      dur = d || file.size * 8 / 128000; // perkiraan kalau browser tidak memberi durasi
      plan = rencana(dur);
      return file.arrayBuffer();
    }).then(function (buf) {
      var kepala = new Uint8Array(buf, 0, Math.min(buf.byteLength, 8192));
      if (dur > BATAS_PENUH && DSP.isMp3(kepala)) {
        // file panjang MP3: decode bertahap di worker (WebCodecs) supaya hemat memori
        return mintaLoad({ type: 'decodeMp3', buffer: buf, targetRate: plan.rate, mono: plan.mono }, [buf]).then(function (m) {
          if (m.type === 'loaded') return m;
          return file.arrayBuffer().then(function (b2) { return decodeWebAudio(b2, plan); });
        });
      }
      return decodeWebAudio(buf, plan);
    }).then(function (m) {
      st.sr = m.sampleRate; st.ch = m.channels; st.len = m.length; st.dur = m.length / m.sampleRate; st.peaks = m.peaks;
      progres('prog-siap', null);
      selesaiSibuk();
      $('info-nama').textContent = file.name;
      var mode = st.dur > BATAS_PENUH
        ? ' · mode hemat memori: mono ' + Math.round(st.sr / 1000) + ' kHz'
        : ' · ' + (st.sr / 1000).toFixed(1).replace('.', ',').replace(',0', '') + ' kHz ' + (st.ch === 1 ? 'mono' : 'stereo');
      $('info-meta').textContent = 'Durasi ' + fmtWaktu(st.dur) + mode;
      $('info').hidden = false; $('kartu-atur').hidden = false;
      gambarWave();
      cekPerubahan();
    }).catch(function (e) {
      selesaiSibuk(); progres('prog-siap', null);
      if (st.worker) { st.worker.terminate(); st.worker = null; }
      $('drop').hidden = false;
      var memori = e && (e.name === 'RangeError' || /memory|alloc/i.test(String(e.message)));
      pesan('pesan-file', memori ? PESAN_MEMORI
        : 'File ini tidak bisa dibuka oleh browser Kakak. Coba ubah dulu ke MP3 atau WAV, lalu pilih lagi.');
    });
  }

  function decodeWebAudio(buf, plan) {
    var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OAC) return Promise.reject(new Error('no-webaudio'));
    var ctx = null, rates = [plan.rate, 44100, 48000];
    for (var i = 0; i < rates.length && !ctx; i++) { try { ctx = new OAC(1, 1, rates[i]); } catch (e) { ctx = null; } }
    if (!ctx) return Promise.reject(new Error('no-webaudio'));
    progres('prog-siap', 0.05, 'Membuka audio… (bisa agak lama untuk file panjang)');
    return new Promise(function (resolve, reject) {
      var p = ctx.decodeAudioData(buf, resolve, reject);
      if (p && p.then) p.then(resolve, reject);
    }).then(function (ab) { return keInt16(ab, plan); });
  }

  // AudioBuffer -> Int16 (downmix mono / resample kalau perlu), bertahap supaya layar tidak beku
  function keInt16(ab, plan) {
    var nch = ab.numberOfChannels, L = ab.length, src = [], c;
    for (c = 0; c < nch; c++) src.push(ab.getChannelData(c));
    var outCh = (plan.mono || nch === 1) ? 1 : 2;
    var rate = ab.sampleRate > plan.rate * 1.01 ? plan.rate : ab.sampleRate;
    var rs = [], out = [];
    var cap = rate === ab.sampleRate ? L : Math.ceil(L * rate / ab.sampleRate) + 8;
    for (c = 0; c < outCh; c++) { out.push(new Int16Array(cap)); rs.push(rate === ab.sampleRate ? null : new DSP.Resampler(ab.sampleRate, rate)); }
    var B = 1 << 18, s = 0, w = 0, blk = new Float32Array(B);
    function langkah() {
      var t0 = Date.now();
      while (s < L && Date.now() - t0 < 40) {
        var n = Math.min(B, L - s), adv = 0, i, k;
        for (c = 0; c < outCh; c++) {
          var b = blk.subarray(0, n);
          if (outCh === 1) {
            if (nch === 1) b.set(src[0].subarray(s, s + n));
            else { b.fill(0); for (k = 0; k < nch; k++) { var d = src[k]; for (i = 0; i < n; i++) b[i] += d[s + i] / nch; } }
          } else b.set(src[Math.min(c, nch - 1)].subarray(s, s + n));
          var o = rs[c] ? rs[c].push(b) : b, dst = out[c];
          for (i = 0; i < o.length && w + i < cap; i++) dst[w + i] = DSP.toI16(o[i] * 32768);
          adv = o.length;
        }
        w = Math.min(cap, w + adv); s += n;
      }
      progres('prog-siap', 0.1 + 0.85 * s / L, 'Menyiapkan audio… ' + Math.round(s / L * 100) + '%');
      if (s < L) return tunggu().then(langkah);
      src = null; ab = null;
      var chans = out.map(function (a) { return a.subarray(0, w); });
      return mintaLoad({ type: 'load', channels: chans, sampleRate: rate }, out.map(function (a) { return a.buffer; }));
    }
    return tunggu().then(langkah);
  }

  // ------------------------------------------------------------ waveform
  var cv = $('wave'), drag = null;
  function gambarWave() {
    if (!st.peaks || $('info').hidden) return;
    var dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W) return;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    var css = getComputedStyle(document.documentElement);
    if (st.sel) {
      g.fillStyle = css.getPropertyValue('--sel');
      var xa = st.sel.a / st.dur * W, xb = st.sel.b / st.dur * W;
      g.fillRect(xa, 0, Math.max(2, xb - xa), H);
    }
    g.fillStyle = css.getPropertyValue('--wave');
    var P = st.peaks, n = P.length, mid = H / 2, maxP = 0, i;
    for (i = 0; i < n; i++) if (P[i] > maxP) maxP = P[i];
    var skala = maxP > 0 ? Math.min(1 / maxP, 4) : 1; // perbesar rekaman pelan supaya tetap terlihat
    for (var x = 0; x < W; x++) {
      var a = Math.floor(x * n / W), b = Math.max(a + 1, Math.floor((x + 1) * n / W)), m = 0;
      for (i = a; i < b; i++) if (P[i] > m) m = P[i];
      var h = Math.max(1, m * skala * (mid - 4));
      g.fillRect(x, mid - h, 1, h * 2);
    }
    var t = aktifAudio().currentTime || 0;
    if (t > 0) {
      g.fillStyle = css.getPropertyValue('--head');
      g.fillRect(Math.min(W - 2, t / st.dur * W), 0, 2, H);
    }
  }
  function modeManual() { return document.querySelector('input[name=profil]:checked').value === 'manual'; }
  function waktuDariX(ev) {
    var r = cv.getBoundingClientRect();
    return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * st.dur;
  }
  cv.addEventListener('pointerdown', function (ev) {
    if (!st.dur) return;
    ev.preventDefault();
    try { cv.setPointerCapture(ev.pointerId); } catch (e) {}
    var t = waktuDariX(ev);
    drag = { t0: t, manual: modeManual() && !st.busy };
    if (drag.manual) { st.sel = { a: t, b: t }; gambarWave(); }
  });
  cv.addEventListener('pointermove', function (ev) {
    if (!drag || !drag.manual) return;
    var t = waktuDariX(ev);
    st.sel = { a: Math.min(drag.t0, t), b: Math.max(drag.t0, t) };
    gambarWave(); updatePilihan();
  });
  function akhirDrag(ev) {
    if (!drag) return;
    var t = waktuDariX(ev), d = drag; drag = null;
    if (d.manual) {
      st.sel = { a: Math.min(d.t0, t), b: Math.max(d.t0, t) };
      if (st.sel.b - st.sel.a < 0.05) st.sel = null;
      updatePilihan(); gambarWave(); cekPerubahan();
    } else seekKe(t);
  }
  cv.addEventListener('pointerup', akhirDrag);
  cv.addEventListener('pointercancel', function () { drag = null; });
  window.addEventListener('resize', gambarWave);

  function updatePilihan() {
    var man = modeManual();
    $('pilihan-noise').hidden = !man;
    $('wave-hint').textContent = man ? 'Geser di gelombang untuk menandai bagian yang isinya noise saja.'
      : st.wavUrl ? 'Ketuk gelombang untuk pindah posisi putar.' : '';
    $('wave-hint').hidden = !$('wave-hint').textContent;
    document.querySelector('.wave-wrap').classList.toggle('pilih', man);
    if (st.sel) {
      $('pilihan-teks').textContent = 'Contoh noise: ' + fmtPresisi(st.sel.a) + ' – ' + fmtPresisi(st.sel.b) + ' (' + fmtDetik(st.sel.b - st.sel.a) + ' detik)';
      $('hapus-pilihan').hidden = false;
    } else {
      $('pilihan-teks').textContent = 'Belum ada bagian yang dipilih. Geser jari/mouse di gelombang (minimal ±0,5 detik).';
      $('hapus-pilihan').hidden = true;
    }
  }
  $('hapus-pilihan').addEventListener('click', function () { st.sel = null; updatePilihan(); gambarWave(); cekPerubahan(); });
  Array.prototype.forEach.call(document.querySelectorAll('input[name=profil]'), function (r) {
    r.addEventListener('change', function () { updatePilihan(); cekPerubahan(); });
  });

  // ------------------------------------------------------------ pengaturan & proses
  function bacaOpsi() {
    var o = {
      strength: +$('kekuatan').value, hum: $('opt-dengung').checked, snore: $('opt-dengkur').checked,
      normalize: $('opt-normal').checked, profile: { mode: 'auto' }
    };
    if (modeManual() && st.sel) o.profile = { mode: 'manual', startSec: st.sel.a, endSec: st.sel.b };
    return o;
  }
  function kunciOpsi() { var o = bacaOpsi(); o.manual = modeManual(); return JSON.stringify(o); }
  function cekPerubahan() {
    $('kekuatan-teks').textContent = DSP.STRENGTH[+$('kekuatan').value].name;
    $('kekuatan-ket').textContent = KET_KEKUATAN[+$('kekuatan').value];
    $('berubah').hidden = !st.resultKey || st.resultKey === kunciOpsi();
  }
  ['kekuatan', 'opt-dengung', 'opt-dengkur', 'opt-normal'].forEach(function (id) {
    $(id).addEventListener('input', cekPerubahan); $(id).addEventListener('change', cekPerubahan);
  });

  function mulaiSibuk() { st.busy = true; ['proses', 'unduh-wav', 'unduh-mp3', 'ganti'].forEach(function (id) { $(id).disabled = true; }); }
  function selesaiSibuk() { st.busy = false; ['proses', 'unduh-wav', 'unduh-mp3', 'ganti'].forEach(function (id) { $(id).disabled = false; }); }

  $('proses').addEventListener('click', function () {
    if (st.busy || !st.len || !st.worker) return;
    pesan('pesan-proses', '');
    if (modeManual()) {
      if (!st.sel) { pesan('pesan-proses', 'Pilih dulu bagian contoh noise di gelombang, atau ganti ke Otomatis.'); return; }
      if (st.sel.b - st.sel.a < 0.5) { pesan('pesan-proses', 'Bagian contoh noise terlalu pendek. Pilih minimal ±0,5 detik yang isinya noise saja.'); return; }
    }
    audA.pause(); audB.pause();
    st.pendingKey = kunciOpsi();
    mulaiSibuk();
    progres('prog-proses', 0, 'Membersihkan… 0%');
    st.worker.postMessage({ type: 'process', opts: bacaOpsi() });
  });

  function hasilSiap(m) {
    selesaiSibuk(); progres('prog-proses', null);
    var posisi = aktifAudio().currentTime || 0;
    if (st.wavUrl) URL.revokeObjectURL(st.wavUrl);
    st.wavBlob = m.wav; st.mp3Blob = null; st.wavUrl = URL.createObjectURL(m.wav);
    audB.src = st.wavUrl;
    st.resultKey = st.pendingKey;
    var s = m.stats, o = JSON.parse(st.resultKey), teks = [];
    teks.push('Perkiraan dari data rekaman ini: bagian paling senyap (latar/noise) turun ' + fmtDb(s.quietDb) +
      ', bagian paling keras berubah ' + fmtDb(s.loudDb) + ' (sebelum volume diratakan).');
    if (Math.abs(s.gainDb) >= 0.1) teks.push('Volume akhir ' + (s.gainDb > 0 ? 'dinaikkan ' : 'diturunkan ') + fmtDb(Math.abs(s.gainDb)).replace('+', '') + '.');
    if (o.snore) teks.push(s.snoreSec > 0.5
      ? 'Bagian mirip dengkuran yang ditekan: total ±' + (s.snoreSec < 60 ? Math.round(s.snoreSec) + ' detik.' : fmtWaktu(s.snoreSec) + ' (menit:detik).')
      : 'Tidak banyak bunyi yang terdeteksi sebagai dengkuran berulang.');
    $('ringkas').textContent = teks.join(' ');
    $('kartu-hasil').hidden = false;
    $('unduh-mp3').textContent = 'Unduh MP3 (' + DSP.mp3Kbps(st.sr, st.ch) + ' kbps)';
    pilihAB('hasil', posisi, false);
    updatePilihan();
    cekPerubahan();
    $('kartu-hasil').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ------------------------------------------------------------ pemutar A/B
  function aktifAudio() { return st.aktif === 'asli' ? audA : audB; }
  function setPos(a, t) {
    function go() { try { a.currentTime = Math.min(t, (a.duration || t + 1) - 0.01); } catch (e) {} }
    if (a.readyState >= 1) go(); else a.addEventListener('loadedmetadata', go, { once: true });
  }
  function pilihAB(mana, posisi, lanjut) {
    var lama = aktifAudio(), t = posisi != null ? posisi : (lama.currentTime || 0);
    var main_ = lanjut != null ? lanjut : !lama.paused;
    lama.pause();
    st.aktif = mana;
    var a = aktifAudio();
    setPos(a, t);
    if (main_) { var p = a.play(); if (p && p.catch) p.catch(function () {}); }
    $('ab-asli').classList.toggle('aktif', mana === 'asli'); $('ab-asli').setAttribute('aria-pressed', mana === 'asli');
    $('ab-hasil').classList.toggle('aktif', mana === 'hasil'); $('ab-hasil').setAttribute('aria-pressed', mana === 'hasil');
    updateTombol();
  }
  $('ab-asli').addEventListener('click', function () { if (st.aktif !== 'asli') pilihAB('asli'); });
  $('ab-hasil').addEventListener('click', function () { if (st.aktif !== 'hasil' && st.wavUrl) pilihAB('hasil'); });
  $('play').addEventListener('click', function () {
    var a = aktifAudio();
    if (a.paused) { var p = a.play(); if (p && p.catch) p.catch(function () {}); } else a.pause();
  });
  function seekKe(t) {
    if (!st.wavUrl) return;
    setPos(aktifAudio(), t); gambarWave(); updateWaktu();
  }
  $('seek').addEventListener('input', function () { seekKe(this.value / 1000 * st.dur); });
  function updateTombol() {
    var main_ = !aktifAudio().paused;
    $('play').textContent = main_ ? '❚❚' : '▶';
    $('play').setAttribute('aria-label', main_ ? 'Jeda' : 'Putar');
  }
  function updateWaktu() {
    var t = aktifAudio().currentTime || 0;
    $('waktu').textContent = fmtWaktu(t) + ' / ' + fmtWaktu(st.dur);
    if (document.activeElement !== $('seek')) $('seek').value = st.dur ? Math.round(t / st.dur * 1000) : 0;
  }
  var raf = 0;
  function loop() {
    updateWaktu(); gambarWave();
    raf = (!audA.paused || !audB.paused) ? requestAnimationFrame(loop) : 0;
  }
  [audA, audB].forEach(function (a) {
    a.addEventListener('play', function () { updateTombol(); if (!raf) raf = requestAnimationFrame(loop); });
    a.addEventListener('pause', function () { updateTombol(); updateWaktu(); gambarWave(); });
    a.addEventListener('ended', function () { updateTombol(); });
    a.addEventListener('timeupdate', function () { if (!raf) updateWaktu(); });
  });

  // ------------------------------------------------------------ unduh
  $('unduh-wav').addEventListener('click', function () {
    if (st.wavBlob) unduhBlob(st.wavBlob, namaDasar(st.file.name) + '-bersih.wav');
  });
  $('unduh-mp3').addEventListener('click', function () {
    if (!st.wavBlob || st.busy) return;
    pesan('pesan-hasil', '');
    if (st.mp3Blob) { unduhBlob(st.mp3Blob, namaDasar(st.file.name) + '-bersih.mp3'); return; }
    mulaiSibuk();
    progres('prog-mp3', 0, 'Membuat MP3… 0%');
    st.worker.postMessage({ type: 'mp3' });
  });

  // ------------------------------------------------------------ pilih file & drag-drop
  $('file').addEventListener('change', function () { var f = this.files && this.files[0]; this.value = ''; bukaFile(f); });
  $('ganti').addEventListener('click', function () { if (!st.busy) $('file').click(); });
  var drop = $('drop');
  ['dragenter', 'dragover'].forEach(function (t) {
    document.addEventListener(t, function (e) { e.preventDefault(); if (!$('drop').hidden) drop.classList.add('over'); });
  });
  ['dragleave', 'drop'].forEach(function (t) {
    document.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); });
  });
  document.addEventListener('drop', function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) bukaFile(f);
  });

  $('link-masukan').addEventListener('click', function (e) {
    if (this.getAttribute('href') === '#') { e.preventDefault(); alert('Form masukan sedang disiapkan. Terima kasih, Kak!'); }
  });

  // ------------------------------------------------------------ PWA
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
  var promptPasang = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); promptPasang = e; $('pasang').hidden = false; });
  $('pasang').addEventListener('click', function () {
    if (!promptPasang) return;
    promptPasang.prompt();
    promptPasang.userChoice.finally(function () { promptPasang = null; $('pasang').hidden = true; });
  });
  window.addEventListener('appinstalled', function () { $('pasang').hidden = true; });

  cekPerubahan();
})();
