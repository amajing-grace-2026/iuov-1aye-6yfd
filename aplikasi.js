/* Amajing Pembersih Suara — antarmuka. Satu-satunya request jaringan: berkas aplikasi & mesin AI dari folder sendiri. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var M15 = 15 * 60, M30 = 30 * 60;
  var PRESET = {
    otomatis: ['Otomatis', 'Cocok untuk kebanyakan rekaman suara.', { kuat: 90, hp: 80, dengung: 'auto', eq: 'natural', deess: 0, komp: 20, lufs: -16, jeda: 0 }],
    podcast: ['Podcast', 'Peredaman maksimal, suara lebih hangat dan rata.', { kuat: 100, hp: 80, dengung: 'auto', eq: 'hangat', deess: 1, komp: 50, lufs: -16, jeda: 0 }],
    rapat: ['Rapat/Kuliah', 'Suara jauh atau pelan dibuat lebih jelas dan rata.', { kuat: 90, hp: 100, dengung: 'auto', eq: 'jernih', deess: 0, komp: 70, lufs: -16, jeda: 0 }],
    vn: ['Voice note', 'Lebih keras dan jernih untuk didengar di HP.', { kuat: 90, hp: 100, dengung: 'auto', eq: 'jernih', deess: 1, komp: 40, lufs: -14, jeda: 0 }],
    kamar: ['Dengkuran/Kamar', 'Peredaman maksimal. Dengkuran yang menumpuk di atas suara biasanya masih tersisa sedikit.', { kuat: 100, hp: 100, dengung: 'auto', eq: 'natural', deess: 0, komp: 0, lufs: -19, jeda: 0 }],
    lembut: ['Lembut', 'Sebagian suasana ruangan tetap terdengar.', { kuat: 45, hp: 60, dengung: 'auto', eq: 'natural', deess: 0, komp: 0, lufs: -16, jeda: 0 }]
  };
  var MEMORI = 'Memori perangkat tidak cukup untuk file ini. Coba tutup aplikasi lain, potong rekaman jadi beberapa bagian, atau pakai laptop.';
  var TAK_BISA = 'File ini tidak bisa dibuka oleh browser Kakak. Coba ubah dulu ke MP3 atau WAV.';

  var VIDEO_BISU = 'Video ini tidak punya suara, jadi tidak ada yang bisa dibersihkan. Pilih video atau rekaman lain, Kak.';

  var P = Object.assign({}, PRESET.otomatis[2]);
  var R = null;        // rekaman aktif { nama, blob, sr, nch, n, lufs, dbtp, dengung, puncak }
  var H = null;        // hasil tahap akhir terakhir
  var pekerja = null;  // pekerja utama
  var sibuk = '';      // '' | 'buka' | 'proses' | 'ekspor' | 'rekam'
  var kunciStem = '', cobaAktif = false, menerapkan = false, noProses = 0, batalProses = null;
  var pilihan = null;  // contoh noise {a, b} detik
  var tampil = { a: 0, n: 0, spek: false, versi: 0, puncakA: null, puncakH: null, spekA: null, spekH: null };
  var pm = new Pemutar(segarkanPutar);
  var potong = null;   // potong awal/akhir {a, b} dalam sampel, null = utuh
  var layar = 'awal';  // 'awal' | 'studio' | 'antre' | 'rekam'
  var antre = null;    // daftar file { item: [], buka: item yang sedang didengar }
  var jalan = null;    // daftar sedang dikerjakan { awalan, henti }
  var memulihkan = false;

  // ------------------------------------------------------------ util
  function wkt(s) { s = Math.max(0, Math.floor(s || 0)); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), d = s % 60; return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (d < 10 ? '0' : '') + d; }
  function ang(x, d) { return x.toFixed(d == null ? 1 : d).replace('.', ',').replace('-', '\u2212'); }
  function pesan(id, t, paksa) { if (jalan && !paksa) return; $(id).textContent = t || ''; $(id).hidden = !t; if (t) $(id).scrollIntoView({ block: 'nearest' }); }
  function kerja(id, f, teks, sisa) {
    if (jalan) { if (f == null) return; id = 'kerja-antre'; teks = jalan.awalan + teks; }
    var el = $(id); el.hidden = f == null; if (f == null) return;
    el.querySelector('.kerja-teks').textContent = teks; el.querySelector('.bar i').style.width = (Math.max(0, Math.min(1, f)) * 100).toFixed(1) + '%';
    var s = el.querySelector('.kerja-sisa'); if (s) s.textContent = sisa || '';
  }
  function dasar(n) { return (n || 'audio').replace(/\.[^.]+$/, '') || 'audio'; }
  function unduhBlob(b, nama) { var u = URL.createObjectURL(b), a = document.createElement('a'); a.href = u; a.download = nama; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 60000); }
  function galatMemori(e) { return e && (e.name === 'RangeError' || /memory|alloc/i.test(String(e.message || e))); }
  function hpKah() { return (navigator.userAgentData && navigator.userAgentData.mobile) || /Mobi|Android|iPhone|iPad/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform)); }

  // satu langkah dari alur biasa (buka, proses, ekspor) yang ditunggu kode lain; galat = { jenis: 'batal'|'gagal', teks, henti }
  var menunggu = null;
  function langkah(harap, mulai) {
    return new Promise(function (ya, tidak) {
      if (jalan && jalan.henti) { tidak({ jenis: 'batal' }); return; }
      menunggu = { harap: harap, ya: ya, tidak: tidak }; mulai();
    });
  }
  function kabar(jenis, isi) {
    var t = menunggu; if (!t) return;
    if (jenis === t.harap) { menunggu = null; t.ya(isi); }
    else if (jenis === 'gagal' || jenis === 'batal') { menunggu = null; t.tidak(Object.assign({ jenis: jenis }, isi)); }
  }
  function lihat(m) {
    layar = m; var dariDaftar = !!(antre && antre.buka);
    $('layar-awal').hidden = m !== 'awal'; $('layar-rekam').hidden = m !== 'rekam'; $('studio').hidden = m !== 'studio' && m !== 'antre';
    $('panel-antre').hidden = m !== 'antre'; $('panggung').hidden = m === 'antre'; $('ke-daftar').hidden = !dariDaftar; $('ganti').hidden = dariDaftar;
    $('kembali').hidden = !R && !antre; $('kembali').textContent = R ? 'Kembali ke rekaman tadi' : 'Kembali ke daftar file';
  }
  function pulang() { lihat(jalan ? 'antre' : R ? 'studio' : antre ? 'antre' : 'awal'); segarkanAksi(); }

  // ------------------------------------------------------------ membuka file: rekaman lama baru diganti setelah yang baru siap
  var buka = null; // { w, batal, tolak }
  function bukaFile(file, durasiTahu) {
    if (!file) return;
    if (sibuk) { pesan('pesan-atas', sibuk === 'rekam' ? 'Selesaikan rekaman dulu, Kak.' : 'Masih ada proses berjalan. Tunggu selesai atau tekan Batal dulu, Kak.'); return; }
    pesan('pesan-atas', ''); pesan('pesan-proses', ''); pm.jeda(); setSibuk('buka');
    $('layar-awal').hidden = true; kerja('kerja-buka', 0, 'Membuka file\u2026');
    var b = buka = { w: new Worker('pekerja-utama.js'), batal: false }, plan;
    var siap = new Promise(function (ya, tidak) {
      b.tolak = tidak;
      b.w.onerror = function (e) { if (e.preventDefault) e.preventDefault(); tidak(new Error(e.message || 'worker')); };
      b.w.onmessage = function (ev) {
        var m = ev.data;
        if (m.t === 'maju') kerja('kerja-buka', m.tahap === 'buka' ? m.f * 0.8 : 0.8 + 0.2 * m.f, m.tahap === 'buka' ? 'Membuka file\u2026 ' + Math.round(m.f * 100) + '%' : 'Memeriksa suara\u2026');
        else if (m.t === 'siap') ya(m); else if (m.t === 'galat') { if (m.saat === 'buka' && b.ulang) b.ulang(m); else tidak(new Error(m.pesan)); }
      };
    });
    siap.catch(function () {});
    (async function () {
      var kepala = await file.slice(0, 65536).arrayBuffer(); if (!kepala.byteLength) throw new Error('kosong');
      var wav = AKHIR.bacaKepalaWav(kepala, file.size), mp3 = !wav && DSP.isMp3(new Uint8Array(kepala));
      var info = null, video = null, sumber = file;
      if (!wav && !mp3 && window.VIDEO) { // MP4/MOV/M4A: ambil trek suaranya saja, jadi video besar tidak dimuat utuh
        try { info = await VIDEO.buka(file); } catch (e) { info = null; } if (b.batal) return;
        if (info && info.adaVideo && !info.audio) throw new Error('BISU');
        if (info && !info.audio) info = null;
        if (info) { try { sumber = await VIDEO.ambilSuara(file, info) || file; } catch (e) { sumber = file; } if (info.adaVideo) video = { file: file, info: info }; }
      }
      var dur = wav ? wav.n / wav.sr : info && info.durasi || durasiTahu || await durasiMeta(file) || file.size * 8 / 128000;
      plan = { sr: dur > M30 ? 24000 : 48000, mono: dur > M15 };
      if (b.batal) return;
      var sekaligus = function () { // didekode browser sekaligus; kalau trek suaranya saja gagal, coba berkas utuh
        return sumber === file ? biasa(file, plan, b) : biasa(sumber, plan, b).catch(function (e) { if (b.batal || galatMemori(e)) throw e; video = null; return biasa(file, plan, b); });
      };
      if (wav) b.w.postMessage({ t: 'buka', file: file, wav: wav, plan: plan });
      else if ((mp3 || sumber !== file) && dur > 180) { // panjang: didekode bertahap di pekerja supaya hemat memori
        b.ulang = function (g) { b.ulang = null; if (/memory|alloc/i.test(g.pesan)) b.tolak(new Error(g.pesan)); else sekaligus().catch(b.tolak); };
        b.w.postMessage({ t: 'buka', file: sumber, adts: !mp3, plan: plan });
      } else await sekaligus();
      var m = await siap; if (b.batal) return;
      if (video) { video.awal = VIDEO.awalNyata ? VIDEO.awalNyata(info, m.n / m.sr) : info.audio.awal; try { video.kodek = await VIDEO.bisaTulis(m.nch) || null; } catch (e) { video.kodek = null; } if (b.batal) return; }
      buka = null; terpasang(file, b.w, m, video);
    })().catch(async function (e) {
      b.w.terminate(); if (b.batal) return;
      var bisu = e.message === 'BISU' || !galatMemori(e) && e.message !== 'BESAR' && await tanpaSuara(file).catch(function () { return false; });
      if (b.batal) return; buka = null;
      selesaiBuka(); var t = (galatMemori(e) ? MEMORI : e.message === 'BESAR' ? 'File ini terlalu besar untuk dibuka sekaligus (lebih dari 1 GB). Ubah dulu ke MP3 atau WAV.' : bisu ? VIDEO_BISU : TAK_BISA); pesan('pesan-atas', t); kabar('gagal', { teks: t });
    });
  }
  function selesaiBuka() { kerja('kerja-buka', null); setSibuk(''); pulang(); }
  $('batal-buka').addEventListener('click', function () { if (!buka) return; buka.batal = true; buka.w.terminate(); buka = null; selesaiBuka(); });
  // true kalau wadah video (MP4/MOV/WebM) terbaca dan memang tidak memuat trek suara
  async function tanpaSuara(file) {
    var teks = async function (a, n) { return new TextDecoder('latin1').decode(await file.slice(a, a + n).arrayBuffer()); }, k = await teks(0, 1 << 20);
    if (k.slice(0, 4) === '\x1aE\xdf\xa3') return /V_[A-Z]/.test(k) && !/A_[A-Z]/.test(k);
    if (k.slice(4, 8) !== 'ftyp') return false;
    for (var p = 0, i = 0; p + 8 <= file.size && i < 1000; i++) {
      var h = new DataView(await file.slice(p, p + 16).arrayBuffer()), n = h.getUint32(0), t = await teks(p + 4, 4);
      if (n === 1 && h.byteLength >= 16) n = h.getUint32(8) * 4294967296 + h.getUint32(12); else if (n === 0) n = file.size - p;
      if (t === 'moov') { var m = await teks(p, Math.min(n, 2e7)); return /hdlr[\s\S]{8}vide/.test(m) && !/hdlr[\s\S]{8}soun/.test(m); }
      if (n < 8) return false; p += n;
    }
    return false;
  }
  function durasiMeta(file) {
    return new Promise(function (ok) {
      var u = URL.createObjectURL(file), v = document.createElement(/^video/.test(file.type) ? 'video' : 'audio'), sudah = false;
      function s(x) { if (sudah) return; sudah = true; v.removeAttribute('src'); try { v.load(); } catch (e) {} URL.revokeObjectURL(u); ok(x); }
      v.preload = 'metadata'; v.onloadedmetadata = function () { s(isFinite(v.duration) && v.duration > 0 ? v.duration : 0); }; v.onerror = function () { s(0); }; setTimeout(function () { s(0); }, 5000); v.src = u;
    });
  }
  // decode oleh browser (M4A, OGG, FLAC, video, MP3 pendek), lalu disimpan sebagai WAV 16-bit
  async function biasa(file, plan, b) {
    if (file.size > 1e9) throw new Error('BESAR');
    var C = window.OfflineAudioContext || window.webkitOfflineAudioContext, ctx = new C(1, 1, plan.sr);
    kerja('kerja-buka', 0.05, 'Membuka file\u2026');
    var buf = await file.arrayBuffer(), ab = await new Promise(function (ok, no) { var p = ctx.decodeAudioData(buf, ok, no); if (p && p.catch) p.catch(no); });
    buf = null; if (b.batal) return;
    var nIn = ab.numberOfChannels, n = ab.length, mono = ab.duration > M15 || nIn === 1, nc = mono ? 1 : 2, bagian = [], B = 1 << 18, c, i, ch = [];
    if (!n) throw new Error('kosong');
    for (c = 0; c < nIn; c++) ch.push(ab.getChannelData(c));
    for (var p = 0; p < n; p += B) {
      var m = Math.min(B, n - p), o = new Int16Array(m * nc);
      for (i = 0; i < m; i++) for (c = 0; c < nc; c++) { var v = 0; if (mono) { for (var k = 0; k < nIn; k++) v += ch[k][p + i]; v /= nIn; } else v = ch[c][p + i]; v = Math.round(v * 32768); o[i * nc + c] = v > 32767 ? 32767 : v < -32768 ? -32768 : v; }
      bagian.push(new Blob([o])); kerja('kerja-buka', 0.3 + 0.5 * p / n, 'Menyiapkan suara\u2026');
      await new Promise(function (r) { setTimeout(r, 0); }); if (b.batal) return;
    }
    b.w.postMessage({ t: 'muat', blob: new Blob([AKHIR.kepalaWav(ab.sampleRate, nc, 16, n)].concat(bagian)), sr: ab.sampleRate, nch: nc, n: n });
  }
  function terpasang(file, w, m, video) {
    if (!jalan && !memulihkan) { antre = null; layar = 'studio'; } // satu rekaman baru menggantikan daftar
    if (pekerja) pekerja.terminate(); clearTimeout(jamAtur); kerja('kerja-proses', null); // sisa "Menerapkan" milik rekaman lama
    pekerja = w; w.onmessage = dariPekerja; w.onerror = function (e) { if (e.preventDefault) e.preventDefault(); gagal('Terjadi kesalahan saat memproses. ' + MEMORI); };
    R = m; R.nama = file.name; R.tipe = file.type || ''; R.video = video || null; H = null; potong = null; modePotong = false; kunciStem = ''; cobaAktif = false; menerapkan = false; pilihan = null; simpanan = {}; siapBagi = null; isiContoh(); P = Object.assign({}, P);
    pm.pasangAsli({ blob: m.blob, sr: m.sr, nch: m.nch, n: m.n });
    tampil = { a: 0, n: m.n, spek: false, versi: tampil.versi + 1, puncakA: m.puncak, puncakH: null, spekA: null, spekH: null };
    var d = m.n / m.sr;
    $('nama').textContent = file.name; $('nama').title = file.name;
    $('meta').textContent = wkt(d) + ', ' + (m.nch === 1 ? 'mono' : 'stereo') + ' ' + m.sr / 1000 + ' kHz' + (/^video/.test(R.tipe) ? ', suara dari video' : '');
    isiFormat(); pilihTampil(false); selesaiBuka(); pesan('pesan-atas', ''); $('pakai-klasik').hidden = true;
    segarkan(); if (!jalan) window.scrollTo(0, 0); kabar('buka');
  }

  // ------------------------------------------------------------ pesan dari pekerja utama
  var tahapAkhir = null;
  function dariPekerja(ev) {
    if (ev.target !== pekerja) return; var m = ev.data;
    if (m.t === 'maju') {
      if (sibuk === 'proses' && m.tahap === 'proses') kerja('kerja-proses', m.f, 'Membersihkan\u2026 ' + Math.round(m.f * 100) + '%', sisaWaktu(m.f));
      else if (m.tahap === 'akhir') { if (sibuk === 'proses') kerja('kerja-proses', m.f, 'Merapikan suara\u2026 ' + Math.round(m.f * 100) + '%'); else if (menerapkan) kerja('kerja-proses', m.f, 'Menerapkan pengaturan\u2026'); }
      else if (m.tahap === 'ekspor' && sibuk === 'ekspor') kerja('kerja-proses', m.f, 'Menyiapkan unduhan\u2026 ' + Math.round(m.f * 100) + '%');
    } else if (m.t === 'stemSiap') { if (sibuk === 'proses' && m.no === noProses) mintaAkhir(true); }
    else if (m.t === 'cepat') { if (H && menerapkan) pm.pasangHasil(Object.assign({}, bentukHasil(H), { cepat: { blob: m.blob, a: m.a, n: m.n } })); }
    else if (m.t === 'hasil') hasilDatang(m);
    else if (m.t === 'gambar') {
      if (m.versi !== tampil.versi) return;
      if (m.puncak) tampil.puncakA = m.puncak; if (m.spekAsli) tampil.spekA = petaSpek(m.spekAsli, m.kolom, m.baris); if (m.spekHasil) tampil.spekH = petaSpek(m.spekHasil, m.kolom, m.baris);
      dasarGambar();
    } else if (m.t === 'ekspor') { if (m.id === noEkspor) kabar('ekspor', m); }
    else if (m.t === 'keadaan') kabar('keadaan', m);
    else if (m.t === 'galat') gagal(m.kode === 'memori' ? MEMORI : m.kode === 'contoh' ? 'Contoh noise terlalu pendek. Tandai minimal 0,5 detik.' : 'Maaf, terjadi kesalahan: ' + m.pesan);
  }
  function gagal(t, klasik, henti) { if (batalProses) batalProses(); batalProses = null; menerapkan = false; noProses++; setSibuk(''); kerja('kerja-proses', null); pesan('pesan-proses', t); $('pakai-klasik').hidden = !klasik || !!jalan; segarkan(); kabar('gagal', { teks: t, henti: henti }); }

  // ------------------------------------------------------------ mesin AI
  var totalAI = AI.BERKAS.reduce(function (s, b) { return s + b[1]; }, 0), aiSiap = false, titipan = null; // titipan: berkas AI di memori kalau tidak bisa disimpan
  function urlAI(n) { return new URL(AI.FOLDER + n, location.href).href; }
  async function cekAI() { try { var c = await caches.open(AI.CACHE_AI), k = 0; for (var i = 0; i < AI.BERKAS.length; i++) if (await c.match(urlAI(AI.BERKAS[i][0]))) k++; aiSiap = k === AI.BERKAS.length; } catch (e) { aiSiap = false; } segarkanAksi(); }
  async function unduhAI(sinyal) {
    if (aiSiap) return;
    var c = null; try { c = await caches.open(AI.CACHE_AI); } catch (e) {}
    var pegang = {}, penuh = !c, dapat = 0, mb = function (x) { return ang(x / 1e6, 1); };
    for (var i = 0; i < AI.BERKAS.length; i++) {
      var nama = AI.BERKAS[i][0], ukuran = AI.BERKAS[i][1], u = urlAI(nama);
      if (c && await c.match(u)) { dapat += ukuran; continue; }
      var r = await fetch(u, { signal: sinyal, cache: 'no-cache' }); if (!r.ok) throw new Error('unduh');
      var bagian = [], n = 0;
      if (r.body && r.body.getReader) {
        var rd = r.body.getReader();
        for (;;) { var x = await rd.read(); if (x.done) break; bagian.push(x.value); n += x.value.length; kerja('kerja-proses', (dapat + n) / totalAI, 'Mengunduh mesin AI\u2026 ' + mb(dapat + n) + ' dari ' + mb(totalAI) + ' MB', 'Hanya sekali. Setelah ini bisa dipakai tanpa internet.'); }
      } else { var ab = await r.arrayBuffer(); bagian.push(ab); n = ab.byteLength; }
      if (n !== ukuran) throw new Error('unduh');
      var tipe = /\.wasm$/.test(nama) ? 'application/wasm' : /js$/.test(nama) ? 'text/javascript' : 'application/octet-stream';
      var isi = new Blob(bagian, { type: tipe }); bagian = null;
      // penyimpanan penuh atau diblokir: tetap jalan dari memori untuk sesi ini
      try { if (penuh) throw 0; await c.put(u, new Response(isi, { headers: { 'Content-Type': tipe, 'Content-Length': String(n) } })); } catch (e) { penuh = true; pegang[nama] = isi; }
      dapat += n;
    }
    aiSiap = true; titipan = penuh ? pegang : null; if (penuh) return;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  }
  function jumlahPekerja() {
    var c = navigator.hardwareConcurrency || 2, g = navigator.deviceMemory || 0;
    if (hpKah()) return g >= 8 && c >= 8 ? 2 : 1;
    return g && g <= 4 ? 1 : Math.max(1, Math.min(3, Math.floor(c / 2)));
  }
  // bersihkan [mulai, mulai+n) dengan AI; segmen dibagi ke beberapa pekerja
  function jalankanAI(mulai, n, no) {
    var sr = R.sr, X = sr / 50, L = 10 * sr, seg = [], k, nch = R.dual ? 1 : R.nch, antre = [], w = [], beres = 0, t0 = 0;
    // awal segmen kelipatan 480 sampel pada 48 kHz supaya sejajar dengan bingkai model
    var kel = sr === 48000 ? 480 : 240, a0 = Math.floor(mulai / kel) * kel, akhir = mulai + n; mulai = a0; n = akhir - a0;
    for (k = 0; k < n; k += L) seg.push({ a: k, n: Math.min(L, n - k) });
    if (seg.length > 1 && seg[seg.length - 1].n < sr) { seg[seg.length - 2].n += seg.pop().n; }
    seg.forEach(function (s, i) { for (var c = 0; c < nch; c++) antre.push({ k: i, ch: c, s: s }); });
    var total = antre.length, jum = Math.min(jumlahPekerja(), total);
    pekerja.postMessage({ t: 'stemMulai', mulai: mulai, n: n, X: X, seg: seg, nch: nch, no: no, float: R.gainAI !== 1 });
    var dg = P.dengung === 'mati' ? 0 : P.dengung === 'auto' ? R.dengung : +P.dengung;
    return new Promise(function (ya, tidak) {
      var tamat = false;
      function tutup() { if (tamat) return false; tamat = true; w.forEach(function (x) { x.terminate(); }); if (batalProses === batal) batalProses = null; return true; }
      function batal() { if (tutup()) tidak(new Error('BATAL')); }
      batalProses = batal;
      function beri(x) {
        var g = antre.shift(); x.g = g; if (!g) return;
        var ekor = g.k < seg.length - 1 ? X : 0;
        x.postMessage({ t: 'segmen', id: g.k, tugas: { blob: R.blob, sr: sr, nch: R.nch, total: R.n, ch: R.dual ? -1 : g.ch, s0: mulai + g.s.a, n: g.s.n + ekor, gain: R.gainAI, dengung: dg } });
      }
      function buat() {
        var x = new Worker('pekerja-ai.js'); w.push(x);
        x.onerror = function (e) { if (e.preventDefault) e.preventDefault(); rusak(x, e.message || 'worker'); };
        x.onmessage = function (ev) {
          var m = ev.data; if (tamat || no !== noProses) return;
          if (m.t === 'siap') { if (!t0) { t0 = performance.now(); mulaiHitung(); } x.siap = true; beri(x); }
          else if (m.t === 'segmen') {
            pekerja.postMessage({ t: 'stemBagian', k: x.g.k, ch: x.g.ch, data: m.data }, [m.data.buffer]); beres++;
            kerja('kerja-proses', beres / total, 'AI membersihkan suara\u2026 ' + Math.round(beres / total * 100) + '%', sisaWaktu(beres / total));
            if (beres === total) { tutup(); ya(); } else beri(x);
          } else if (m.t === 'galat') rusak(x, m.pesan);
        };
        x.postMessage({ t: 'mulai', berkas: titipan });
      }
      // satu pekerja gagal (mis. memori): kembalikan tugasnya dan lanjut dengan sisa pekerja, termasuk yang sudah menganggur
      function rusak(x, p) { if (tamat || w.indexOf(x) < 0) return; x.terminate(); w = w.filter(function (y) { return y !== x; }); if (x.g) antre.unshift(x.g); var l = w.filter(function (y) { return y.siap && !y.g; })[0]; if (l) beri(l); if (!w.length && tutup()) tidak(new Error(p)); }
      for (k = 0; k < jum; k++) buat();
    });
  }
  // mesin klasik menghitung sekaligus, jadi diberi pekerja sendiri: Batal mematikannya tanpa menyentuh hasil lama
  function jalankanKlasik(m) {
    var x = new Worker('pekerja-utama.js'), henti = batalProses = function () { x.terminate(); if (batalProses === henti) batalProses = null; };
    x.onerror = function (e) { if (e.preventDefault) e.preventDefault(); gagal('Terjadi kesalahan saat memproses. ' + MEMORI); };
    x.onmessage = function (ev) {
      var d = ev.data; if (m.no !== noProses) return;
      if (d.t === 'klasikJadi') { henti(); pekerja.postMessage({ t: 'stemPakai', stem: d.stem }); }
      else { if (d.t === 'galat') henti(); dariPekerja({ target: pekerja, data: d }); }
    };
    x.postMessage(m);
  }
  var tHitung = 0;
  function mulaiHitung() { tHitung = performance.now(); }
  function sisaWaktu(f) { var t = (performance.now() - tHitung) / 1000; if (f <= 0.02 || t < 2 || f >= 1) return ''; var s = t * (1 - f) / f; return 'Sisa sekitar ' + (s < 60 ? Math.max(5, Math.ceil(s / 5) * 5) + ' detik' : Math.ceil(s / 60) + ' menit'); }

  function mesin() { return $('mesin').value; }
  function kunciMesin() { return mesin() === 'ai' ? 'ai' : JSON.stringify(['klasik', $('k-tingkat').value, $('k-dengkur').checked, $('k-contoh').value, $('k-contoh').value === 'pilih' ? pilihan : 0]); }
  async function proses(coba) {
    if (sibuk || !R) return;
    pesan('pesan-proses', ''); pesan('pesan-atas', ''); $('pakai-klasik').hidden = true;
    var m = mesin(), manual = m === 'klasik' && $('k-contoh').value === 'pilih';
    if (manual && !(pilihan && pilihan.b - pilihan.a >= 0.5)) { pesan('pesan-proses', 'Tandai dulu contoh noise di gambar gelombang atau isi waktunya, minimal 0,5 detik.'); kabar('gagal', { teks: 'Contoh noise belum ditandai.' }); return; }
    var no = ++noProses, a = 0, n = R.n;
    if (coba) { n = Math.min(R.n, 15 * R.sr); a = Math.min(Math.floor(pm.posisi()), R.n - n); if (R.sr === 48000) a = Math.floor(a / 480) * 480; else a = Math.floor(a / 240) * 240; }
    clearTimeout(jamAtur); if (menerapkan) { pekerja.postMessage({ t: 'batal', id: idAkhir }); menerapkan = false; aturPemutar(); }
    setSibuk('proses'); tahapAkhir = { kunci: kunciMesin(), coba: !!coba && n < R.n };
    kerja('kerja-proses', 0, m === 'ai' ? 'Menyiapkan mesin AI\u2026' : 'Membersihkan\u2026');
    if (m === 'klasik') { mulaiHitung(); jalankanKlasik({ t: 'klasik', no: no, blob: R.blob, sr: R.sr, nch: R.nch, total: R.n, dual: R.dual, mulai: a, n: n, opsi: { tingkat: +$('k-tingkat').value, dengkur: $('k-dengkur').checked, contoh: manual ? pilihan : null } }); return; }
    var ac = new AbortController(); batalProses = function () { ac.abort(); };
    try {
      if (typeof WebAssembly === 'undefined') throw new Error('wasm');
      await unduhAI(ac.signal); if (no !== noProses) return;
      kerja('kerja-proses', 0, 'Menyiapkan mesin AI\u2026');
      await jalankanAI(a, n, no); if (no !== noProses) return;
      kerja('kerja-proses', 1, 'Merapikan suara\u2026');
    } catch (e) {
      if (no !== noProses || e.message === 'BATAL' || e.name === 'AbortError') return;
      pekerja.postMessage({ t: 'batal', id: idAkhir });
      var unduh = e.message === 'unduh' || (e.name === 'TypeError' && !aiSiap);
      gagal(unduh ? 'Mesin AI belum bisa diunduh. Periksa internet Kakak lalu coba lagi, atau pakai mesin klasik.' : galatMemori(e) ? 'Memori perangkat tidak cukup untuk mesin AI. Tutup aplikasi lain lalu coba lagi, atau pakai mesin klasik.' : 'Mesin AI tidak bisa berjalan di browser ini. Kakak bisa pakai mesin klasik.', true, !galatMemori(e));
    }
  }
  $('bersihkan').addEventListener('click', function () { if (layar === 'antre') jalankanAntre(); else proses(false); });
  $('coba').addEventListener('click', function () { proses(true); });
  function ulangKlasik(coba) { $('mesin').value = 'klasik'; $('k-contoh').value = 'auto'; $('detail').open = true; $('pakai-klasik').hidden = true; pesan('pesan-proses', ''); segarkan(); proses(coba); }
  $('pakai-klasik').addEventListener('click', function () { ulangKlasik(false); });
  $('ulang-klasik').addEventListener('click', function () { if (!sibuk && !menerapkan) ulangKlasik(cobaAktif); });
  $('batal-proses').addEventListener('click', function () {
    var saat = sibuk; noProses++; noEkspor++; if (batalProses) { batalProses(); batalProses = null; }
    if (menerapkan && saat !== 'proses' && H && terpakai) { P = Object.assign({}, terpakai); if (!cobaAktif) potong = terpakai.potong; isiAtur(); aturPemutar(); }
    menerapkan = false; setSibuk(''); kerja('kerja-proses', null); pekerja.postMessage({ t: 'batal', id: idAkhir });
    kabar('batal'); segarkan(); if (saat === 'proses') selaraskan();
  });
  // sesudah batal/gagal: hasil lama tetap terpasang; pengaturan yang belum sempat diterapkan diterapkan sekarang
  function selaraskan() { if (H && terpakai && (ID.some(function (i) { return P[i] !== terpakai[i]; }) || !cobaAktif && !samaPotong(potong, terpakai.potong))) berubah(0); }

  // ------------------------------------------------------------ tahap akhir
  var idAkhir = 0, diminta = null, terpakai = null; // pengaturan yang sedang dihitung / yang dipakai hasil sekarang
  function mintaAkhir(baru) {
    var pt = (sibuk === 'proses' ? tahapAkhir.coba : cobaAktif) ? null : potong; // contoh 15 detik selalu utuh
    menerapkan = true; diminta = Object.assign({}, P, { potong: pt }); pesan('pesan-proses', '');
    pekerja.postMessage({ t: 'akhir', id: ++idAkhir, baru: !!baru, P: Object.assign({}, P, { potong: pt && [pt.a, pt.b] }), pos: H ? pm.posisi() - H.mulai : 0 });
  }
  function bentukHasil(m) { return { blob: m.blob, nch: m.nch, n: m.n, mulai: m.mulai, nStem: m.nStem, simpan: m.simpan, cepat: null, coba: cobaAktif }; }
  function hasilDatang(m) {
    if (!menerapkan || m.id !== idAkhir) return; var baru = sibuk === 'proses'; menerapkan = false; H = m; terpakai = diminta; pekerja.postMessage({ t: 'terima', id: m.id });
    if (baru) { kunciStem = tahapAkhir.kunci; cobaAktif = tahapAkhir.coba; if (cobaAktif) modePotong = false; }
    kerja('kerja-proses', null); if (baru) setSibuk('');
    aturPemutar(); if (baru) pm.pilih('b');
    tampil.versi++; tampil.puncakH = m.puncak; tampil.spekH = null;
    if (tampil.a !== m.mulai || tampil.n !== m.nStem) { tampil.a = m.mulai; tampil.n = m.nStem; tampil.puncakA = null; tampil.spekA = null; }
    mintaGambar(); laporan(); segarkan();
    if (baru && !jalan) { var k = $('panggung').getBoundingClientRect(); if (k.top < 0 || k.top > innerHeight * 0.6) window.scrollTo({ top: Math.max(0, k.top + scrollY - 12), behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }
    if (baru) kabar('hasil');
  }
  function laporan() {
    var L = function (v) { return isFinite(v) ? ang(v) : 'senyap'; };
    // untuk contoh 15 detik, angka "sebelum" milik seluruh rekaman tidak sebanding: tampilkan hasilnya saja
    var pecah = function (id, a, b, sat) { $(id).textContent = (cobaAktif || a == null ? '' : L(a) + ' \u2192 ') + L(b) + ' ' + sat; };
    var pt = terpakai && terpakai.potong; pecah('r-lufs', pt ? H.lufsA : R.lufs, H.lufs, 'LUFS'); pecah('r-tp', pt ? null : R.dbtp, H.dbtp, 'dBTP');
    // angka hanya ditampilkan kalau bermakna: ada suara orang, ada sela tanpa ucapan, dan rekaman asli memang punya noise
    var ai = kunciStem === 'ai', bukan = ai && isFinite(R.lufs) && !(R.lufs - H.acuan <= 20), l = H.latar;
    var kosong = !isFinite(R.dbtp) ? 'senyap' : l == null ? 'terlalu pendek diukur' : bukan ? 'tidak bisa diukur' : ai && H.sela < 0.1 ? 'tidak ada jeda untuk diukur' : H.jarak >= 35 && l < 3 ? 'sudah senyap dari awal' : '';
    $('r-latar').textContent = kosong || (l > 60 ? 'turun lebih dari 60 dB' : l >= 0.5 ? 'turun ' + ang(l, 0) + ' dB' : l <= -0.5 ? 'naik ' + ang(-l, 0) + ' dB' : 'tidak berubah');
    var k = []; if (H.dengung) k.push('Dengung listrik ' + H.dengung + ' Hz diredam.');
    if (pt) k.push('Dipotong dari ' + wktd(pt.a / R.sr) + ' sampai ' + wktd(pt.b / R.sr) + '.');
    var pot = ((pt ? pt.b - pt.a : H.nStem) - H.n) / R.sr; if (H.simpan.length > 1) k.push('Jeda dipotong ' + ang(pot) + ' detik, durasi jadi ' + wkt(H.n / R.sr) + '.');
    if (!isFinite(R.dbtp)) k.push('Rekaman ini senyap, tidak ada suara yang bisa dibersihkan.');
    else if (bukan) k.push('AI hampir tidak menemukan suara orang di rekaman ini. Kalau isinya musik atau suara lain, mesin Klasik lebih cocok.');
    else if (P.lufs != null && !(H.lufs >= P.lufs - 1)) k.push(H.dbtp > -2 ? 'Beda bagian keras dan pelan terlalu jauh, jadi volumenya ditahan supaya suara tidak pecah.' : 'Rekaman terlalu pelan, jadi volumenya tidak dinaikkan penuh supaya noise tidak ikut keras.');
    if (titipan) k.push('Penyimpanan perangkat penuh atau diblokir browser, jadi mesin AI tidak tersimpan dan perlu diunduh lagi lain kali.');
    if (cobaAktif) k.push('Angka ini untuk contoh 15 detik.');
    if (!kosong) k.push(l <= -0.5 ? 'Noise terdengar lebih jelas karena beda bagian keras dan pelan mengecil' + (terpakai && terpakai.komp ? '. Turunkan Ratakan keras-pelan atau naikkan Kekuatan.' : ', bukan karena ada noise baru. Naikkan Kekuatan untuk meredamnya.') : 'Noise latar dihitung dari bagian paling senyap dibanding bagian paling keras.');
    $('ulang-klasik').hidden = !bukan;
    $('r-ket').textContent = k.join(' ');
  }
  function aturPemutar() { pm.batas = cobaAktif ? null : potong; pm.pasangHasil(bentukHasil(H)); aturVolume(); }
  function aturVolume() {
    var a = 1, b = 1;
    var La = H && H.lufsA != null ? H.lufsA : R.lufs;
    if (H && $('samakan').checked && isFinite(La) && isFinite(H.lufs)) { var d = H.lufs - La; if (d > 0) b = Math.pow(10, -d / 20); else a = Math.pow(10, d / 20); }
    pm.volume(a, b);
  }
  $('samakan').addEventListener('change', aturVolume);

  // ------------------------------------------------------------ pengaturan
  var ID = ['hp', 'dengung', 'eq', 'deess', 'lufs', 'jeda', 'kuat', 'komp'], jamAtur = 0;
  function tombolPreset(k) {
    var b = document.createElement('button'); b.type = 'button'; b.dataset.k = k; b.textContent = PRESET[k][0];
    b.addEventListener('click', function () { P = Object.assign({}, PRESET[k][2]); isiAtur(); berubah(0); }); if (k === 'saya') b.className = 'milik'; $('preset').appendChild(b);
  }
  Object.keys(PRESET).forEach(tombolPreset);
  function isiAtur() { ID.forEach(function (id) { $(id).value = P[id] == null ? '' : String(P[id]); }); teksAtur(); }
  function isian(el) { var r = (el.value - el.min) / (el.max - el.min) * 100; el.style.setProperty('--isi', r + '%'); }
  function teksAtur() {
    var cocok = Object.keys(PRESET).filter(function (k) { return ID.every(function (i) { return PRESET[k][2][i] === P[i]; }); })[0];
    Array.prototype.forEach.call($('preset').children, function (b) { b.setAttribute('aria-pressed', b.dataset.k === cocok); });
    $('preset-ket').textContent = cocok ? PRESET[cocok][1] : 'Pengaturan sendiri.';
    $('simpan-preset').hidden = !!cocok; $('simpan-preset').textContent = PRESET.saya ? 'Perbarui Preset saya' : 'Simpan jadi Preset saya';
    var red = Math.round(P.kuat * 0.4);
    $('kuat-teks').textContent = P.kuat + '% \u00b7 ' + (P.kuat >= 100 ? 'peredaman maksimal' : P.kuat <= 0 ? 'tidak dibersihkan' : 'redam maks. ' + red + ' dB');
    $('komp-teks').textContent = P.komp ? P.komp + '%' : 'Mati'; isian($('kuat')); isian($('komp'));
    $('kuat').setAttribute('aria-valuetext', $('kuat-teks').textContent);
  }
  function berubah(ms) {
    teksAtur(); simpanSetelan(); clearTimeout(jamAtur); if (layar === 'antre') segarkanAksi();
    if (H && !sibuk) jamAtur = setTimeout(function () { if (H && !sibuk) { mintaAkhir(); segarkanAksi(); } }, ms == null ? 180 : ms);
  }
  ID.forEach(function (id) {
    $(id).addEventListener('input', function () { var v = $(id).value; P[id] = id === 'dengung' || id === 'eq' ? v : id === 'lufs' && v === '' ? null : +v; berubah(); });
  });
  ['mesin', 'k-tingkat', 'k-contoh', 'k-dengkur'].forEach(function (id) { $(id).addEventListener('change', function () { simpanSetelan(); segarkan(); dasarGambar(); }); });

  function isiContoh() { $('k-mulai').value = pilihan ? pilihan.a.toFixed(1) : ''; $('k-selesai').value = pilihan ? pilihan.b.toFixed(1) : ''; }
  ['k-mulai', 'k-selesai'].forEach(function (id) { $(id).addEventListener('input', function () {
    var a = parseFloat($('k-mulai').value), b = parseFloat($('k-selesai').value), d = R ? R.n / R.sr : 0;
    pilihan = a >= 0 && b > a && a < d ? { a: a, b: Math.min(b, d) } : null; pesan('pesan-proses', ''); segarkan();
  }); });

  // ------------------------------------------------------------ keadaan tombol
  function setSibuk(s) { sibuk = s; segarkanAksi(); jagaLayar(); }
  function segarkanAksi() {
    var s = !!sibuk || !!jalan, daftar = layar === 'antre', usang = !!H && kunciStem !== kunciMesin(), jadi = !!H && !cobaAktif && !usang;
    ['bersihkan', 'coba', 'ganti', 'mesin', 'k-tingkat', 'k-contoh', 'k-dengkur', 'k-mulai', 'k-selesai', 'pilih', 'rekam', 'simpan-preset', 'potong', 'pt-a', 'pt-b', 'pt-utuh', 'kembali', 'antre-tambah', 'antre-tutup', 'antre-format', 'antre-video', 'antre-zip'].forEach(function (id) { $(id).disabled = s; });
    ID.forEach(function (id) { $(id).disabled = s; }); Array.prototype.forEach.call($('preset').children, function (b) { b.disabled = s; });
    $('unduh').disabled = $('ulang-klasik').disabled = $('format').disabled = $('bagikan').disabled = $('ke-daftar').disabled = s || menerapkan;
    $('aksi').hidden = jadi || sibuk === 'proses';
    $('bersihkan').textContent = usang ? 'Bersihkan ulang' : cobaAktif ? 'Bersihkan seluruh rekaman' : 'Bersihkan suara';
    $('coba').hidden = !R || R.n <= 20 * R.sr; $('coba').textContent = cobaAktif ? 'Coba 15 detik di posisi ini' : 'Coba 15 detik dulu';
    var u = $('ket-unduh-ai'); u.hidden = mesin() !== 'ai' || aiSiap; u.textContent = 'Pertama kali: mengunduh mesin AI ' + Math.round(totalAI / 1e6) + ' MB. Setelah itu bisa offline.';
    if (daftar) {
      var kj = daftarKerja(); $('aksi').hidden = s || !kj.length; $('coba').hidden = true; $('bersihkan').textContent = teksKerja(kj);
    }
    var ulang = daftar && !!kj.length && kj[0].status === 'gagal'; $('bersihkan').classList.toggle('utama', !ulang); $('bersihkan').classList.toggle('garis', ulang);
    teksUnduh();
  }
  function segarkan() {
    segarkanAksi();
    $('blok-klasik').hidden = mesin() !== 'klasik'; $('k-contoh').parentNode.hidden = layar === 'antre'; if (layar === 'antre') $('k-contoh').value = 'auto';
    var man = mesin() === 'klasik' && $('k-contoh').value === 'pilih'; $('k-ket').hidden = $('k-waktu').hidden = !man;
    $('k-ket').textContent = pilihan ? 'Contoh noise: ' + ang(pilihan.a) + '\u2013' + ang(pilihan.b) + ' detik.' : 'Geser di gambar gelombang pada bagian yang isinya noise saja, minimal 0,5 detik, atau isi waktunya di sini.';
    document.querySelector('.kanvas-wrap').classList.toggle('tandai', man);
    $('kartu-hasil').hidden = !H || layar === 'antre'; $('unduhan').hidden = cobaAktif; $('baris-samakan').hidden = !H; $('info-coba').hidden = !(H && cobaAktif);
    $('l-hasil').hidden = !H; $('studio').classList.toggle('ada-hasil', !!H); $('ab-hasil').disabled = !H;
    if (R) { var rendah = R.sr < 32000; Array.prototype.forEach.call($('format').options, function (o) { if (o.value === '320' || o.value === '192') { o.hidden = o.disabled = rendah; } }); if (rendah && /192|320/.test($('format').value)) $('format').value = '128'; }
    aturPotong(); if (antre) gambarAntre(); dasarGambar(); segarkanPutar();
  }

  // ------------------------------------------------------------ gambar gelombang & spektrogram
  var kv = $('kanvas'), alas = document.createElement('canvas'), warna = null;
  function petaWarna() { // biru tua -> biru -> amber -> putih
    var t = [[0, 5, 14, 30], [70, 20, 58, 112], [130, 70, 130, 200], [185, 242, 163, 43], [255, 255, 246, 224]], o = new Uint8Array(1024);
    for (var i = 0; i < 256; i++) { var k = 0; while (k < t.length - 2 && i > t[k + 1][0]) k++; var f = (i - t[k][0]) / (t[k + 1][0] - t[k][0]); for (var c = 0; c < 3; c++) o[i * 4 + c] = t[k][c + 1] + f * (t[k + 1][c + 1] - t[k][c + 1]); o[i * 4 + 3] = 255; }
    return o;
  }
  function petaSpek(d, K, B) {
    warna = warna || petaWarna(); var c = document.createElement('canvas'); c.width = K; c.height = B; var g = c.getContext('2d'), im = g.createImageData(K, B);
    for (var x = 0; x < K; x++) for (var y = 0; y < B; y++) { var v = d[x * B + (B - 1 - y)] * 4, o = (y * K + x) * 4; im.data[o] = warna[v]; im.data[o + 1] = warna[v + 1]; im.data[o + 2] = warna[v + 2]; im.data[o + 3] = 255; }
    g.putImageData(im, 0, 0); return c;
  }
  function mintaGambar() {
    var q = { t: 'gambar', a: tampil.a, n: tampil.n, versi: tampil.versi, asli: !tampil.puncakA, spekAsli: tampil.spek && !tampil.spekA, spekHasil: tampil.spek && !!H && !tampil.spekH };
    if (q.asli || q.spekAsli || q.spekHasil) pekerja.postMessage(q); dasarGambar();
  }
  function pilihTampil(s) { tampil.spek = s; $('v-gelombang').setAttribute('aria-pressed', !s); $('v-spektro').setAttribute('aria-pressed', s); }
  $('v-gelombang').addEventListener('click', function () { pilihTampil(false); mintaGambar(); });
  $('v-spektro').addEventListener('click', function () { pilihTampil(true); mintaGambar(); });
  function dasarGambar() {
    if (!R || $('studio').hidden) return;
    var d = Math.min(3, devicePixelRatio || 1), W = kv.clientWidth, T = kv.clientHeight; if (!W) return;
    kv.width = alas.width = Math.round(W * d); kv.height = alas.height = Math.round(T * d);
    var g = alas.getContext('2d'); g.scale(d, d); var dua = !!H, h = dua ? T / 2 : T;
    lajur(g, 0, h, tampil.puncakA, tampil.spekA, '#8fb0dc', false); if (dua) { lajur(g, h, h, tampil.puncakH, tampil.spekH, '#F2A32B', true); g.fillStyle = 'rgba(255,255,255,.16)'; g.fillRect(0, h - 0.5, W, 1); }
    if (pilihan && mesin() === 'klasik' && $('k-contoh').value === 'pilih') { var x0 = keX(pilihan.a * R.sr), x1 = keX(pilihan.b * R.sr); g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(x0, 0, Math.max(2, x1 - x0), h); }
    if (potong && !cobaAktif) { x0 = keX(potong.a); x1 = keX(potong.b); g.fillStyle = 'rgba(5,12,26,.72)'; g.fillRect(0, 0, x0, T); g.fillRect(x1, 0, W - x1, T); g.fillStyle = '#fff'; g.fillRect(x0 - 1, 0, 2, T); g.fillRect(x1 - 1, 0, 2, T); }
    letakPegang();
    function lajur(g, y, h, pk, sp, wr, hs) {
      if (tampil.spek) {
        if (!sp) { g.fillStyle = '#a9bfdd'; g.font = '14px system-ui'; g.textAlign = 'center'; g.fillText('Menghitung spektrogram\u2026', W / 2, y + h / 2 + 5); return; }
        g.imageSmoothingEnabled = true;
        if (!hs) g.drawImage(sp, 0, y, W, h);
        else H.simpan.forEach(function (s) { g.drawImage(sp, s.dst / H.n * sp.width, 0, s.len / H.n * sp.width, sp.height, s.src / H.nStem * W, y, s.len / H.nStem * W, h); });
        g.fillStyle = 'rgba(255,255,255,.75)'; g.font = '11px system-ui'; g.textAlign = 'right'; var fm = Math.min(16000, R.sr / 2);
        [[200, '200 Hz'], [1000, '1 kHz'], [5000, '5 kHz']].forEach(function (f) { g.fillText(f[1], W - 6, y + h - h * Math.log(f[0] / 60) / Math.log(fm / 60) + 4); });
        return;
      }
      if (!pk) return; var maks = 0, i, n = pk.length, t = y + h / 2, L = 3; for (i = 0; i < n; i++) if (pk[i] > maks) maks = pk[i];
      var sk = maks > 0 ? Math.min(1 / maks, 8) : 1; g.fillStyle = wr;
      for (var x = 0; x < W; x += L) { var a = Math.floor(x * n / W), b = Math.max(a + 1, Math.floor((x + L) * n / W)), m = 0; for (i = a; i < b && i < n; i++) if (pk[i] > m) m = pk[i]; var q = Math.max(0.75, m * sk * (h / 2 - 8)); g.fillRect(x, t - q, L - 1, 2 * q); }
    }
    kepala();
  }
  function keX(p) { return (p - tampil.a) / tampil.n * kv.clientWidth; }
  function kepala() {
    var g = kv.getContext('2d'), d = kv.width / (kv.clientWidth || 1); g.clearRect(0, 0, kv.width, kv.height); g.drawImage(alas, 0, 0);
    var x = keX(pm.posisi()) * d; if (x >= 0 && x <= kv.width) { g.fillStyle = '#fff'; g.fillRect(Math.min(kv.width - 2 * d, x), 0, 2 * d, kv.height); }
  }
  if (window.ResizeObserver) new ResizeObserver(function () { dasarGambar(); }).observe(kv); else addEventListener('resize', dasarGambar);
  var tarik = null;
  function dariX(e) { var r = kv.getBoundingClientRect(); return tampil.a + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * tampil.n; }
  kv.addEventListener('pointerdown', function (e) { if (!R) return; tarik = { p: dariX(e), tandai: mesin() === 'klasik' && $('k-contoh').value === 'pilih' && !sibuk }; try { kv.setPointerCapture(e.pointerId); } catch (x) {} });
  kv.addEventListener('pointermove', function (e) { if (!tarik || !tarik.tandai) return; var q = dariX(e) / R.sr, p = tarik.p / R.sr; pilihan = { a: Math.min(p, q), b: Math.max(p, q) }; dasarGambar(); });
  kv.addEventListener('pointerup', function (e) { if (!tarik) return; var t = tarik; tarik = null; if (t.tandai) { if (pilihan && pilihan.b - pilihan.a < 0.05) pilihan = null; else pesan('pesan-proses', ''); isiContoh(); segarkan(); } else pm.loncat(dariX(e)); });
  kv.addEventListener('pointercancel', function () { tarik = null; });

  // ------------------------------------------------------------ transpor
  var raf = 0, geser = false;
  function segarkanPutar() {
    if (!R) return; var p = pm.posisi(), f = tampil.n ? (p - tampil.a) / tampil.n : 0;
    $('waktu').textContent = wkt(p / R.sr) + ' / ' + wkt(R.n / R.sr); $('cari').setAttribute('aria-valuetext', wkt(p / R.sr));
    if (!geser) $('cari').value = Math.round(Math.max(0, Math.min(1, f)) * 1000); isian($('cari'));
    $('putar-ikon').setAttribute('href', pm.main ? '#i-jeda' : '#i-putar'); $('putar').setAttribute('aria-label', pm.main ? 'Jeda' : 'Putar');
    $('ab-asli').setAttribute('aria-pressed', pm.mode === 'a'); $('ab-hasil').setAttribute('aria-pressed', pm.mode === 'b');
    if (alas.width) kepala();
    media(p);
    if (pm.main && !raf) raf = requestAnimationFrame(function () { raf = 0; segarkanPutar(); });
  }
  $('putar').addEventListener('click', function () { if (pm.main) pm.jeda(); else pm.putar(); });
  $('cari').addEventListener('input', function () { geser = true; pm.loncat(tampil.a + this.value / 1000 * tampil.n); geser = false; });
  $('ab-asli').addEventListener('click', function () { pm.pilih('a'); }); $('ab-hasil').addEventListener('click', function () { pm.pilih('b'); });
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey || !R || layar !== 'studio') return; var t = e.target, tag = t.tagName;
    if (e.key === ' ' && !/^(BUTTON|SELECT|SUMMARY|A)$/.test(tag) && !(tag === 'INPUT' && /checkbox|text/.test(t.type))) { e.preventDefault(); $('putar').click(); }
    else if ((e.key === 'a' || e.key === 'A') && tag !== 'SELECT' && t.type !== 'text') pm.pilih(pm.mode === 'a' ? 'b' : 'a');
  });

  // ------------------------------------------------------------ unduh
  $('unduh').addEventListener('click', function () {
    if (!H || sibuk || menerapkan) return; pesan('pesan-proses', '');
    siapkanBerkas($('format').value).then(function (x) { unduhBlob(x.blob, x.nama); }, function () {});
  });

  // ------------------------------------------------------------ menyiapkan berkas: WAV, MP3, atau video dengan suara baru
  var noEkspor = 0, simpanan = {}; // hasil ekspor terakhir dipakai ulang selama hasilnya belum berubah
  async function siapkanBerkas(f) {
    if (simpanan.H !== H) simpanan = { H: H };
    if (simpanan[f]) return simpanan[f];
    var r = R, tempat = simpanan, nama = dasar(r.nama) + '-bersih';
    if (f === 'wav16') return { blob: H.blob, nama: nama + '.wav', tipe: 'audio/wav' };
    setSibuk('ekspor'); kerja('kerja-proses', 0, 'Menyiapkan unduhan\u2026');
    var blob = (await langkah('ekspor', function () { pekerja.postMessage({ t: 'ekspor', id: ++noEkspor, format: f === 'video' ? 'utuh' : f === 'wav24' ? 'wav24' : 'mp3', kbps: +f || 0 }); })).blob;
    var x = { blob: blob, nama: nama + (f === 'wav24' ? '.wav' : '.mp3'), tipe: f === 'wav24' ? 'audio/wav' : 'audio/mpeg' };
    if (f === 'video') {
      var ac = new AbortController(), v = r.video, akh = (/\.(mov|qt|m4v)$/i.exec(r.nama) || ['.mp4'])[0].toLowerCase(), mov = /mov|qt/.test(akh); batalProses = function () { ac.abort(); };
      try {
        blob = await VIDEO.gantiSuara(v.file, v.info, blob, { kodek: v.kodek, bitrate: r.nch === 1 ? 128000 : 192000, awal: v.awal, sinyal: ac.signal, maju: function (p) { if (!ac.signal.aborted) kerja('kerja-proses', p, 'Memasang suara ke video\u2026 ' + Math.round(p * 100) + '%'); } });
      } catch (e) {
        if (ac.signal.aborted) throw { jenis: 'batal' };
        batalProses = null; var t = galatMemori(e) ? MEMORI : 'Video ini belum bisa disusun ulang. Kakak tetap bisa mengunduh suaranya sebagai MP3 atau WAV.'; gagal(t); throw { jenis: 'gagal', teks: t };
      }
      if (ac.signal.aborted) throw { jenis: 'batal' };
      batalProses = null; x = { blob: blob, nama: nama + akh, tipe: mov ? 'video/quicktime' : 'video/mp4', sisa: blob.sisaSuaraLama === true };
    }
    setSibuk(''); kerja('kerja-proses', null); tempat[f] = x; teksUnduh(); return x;
  }
  var SISA = 'Suara asli masih tersimpan di dalam berkas video ini walau tidak diputar. Kalau isinya rahasia, jangan bagikan videonya; pakai unduhan suara saja.';
  function isiFormat() {
    var s = $('format'), o = s.querySelector('[value=video]'); if (o) o.remove();
    if (R.video && R.video.kodek) { o = document.createElement('option'); o.value = 'video'; o.textContent = 'Video (gambar asli, suara bersih)'; s.insertBefore(o, s.firstChild); s.value = 'video'; } else s.value = setelan.format;
  }
  function teksUnduh() {
    var t = '', f = $('format').value, v = R && R.video;
    if (R && f === 'video') t = 'Gambar tidak diubah, hanya suaranya yang diganti.' + (P.jeda || potong ? ' Potong jeda dan potong awal/akhir tidak dipakai di video supaya gambar dan suara tetap pas.' : '') + (v.kodek === 'opus' ? ' Browser ini menyimpan suaranya dalam format Opus, yang belum tentu bisa diputar di semua aplikasi. Kalau bermasalah, unduh lewat Chrome di HP atau laptop lain.' : '') + (simpanan.H === H && simpanan.video && simpanan.video.sisa ? ' ' + SISA : '');
    else if (v && !v.kodek) t = 'Browser ini belum bisa menyusun video, jadi yang bisa diunduh hanya suaranya. Coba Chrome versi terbaru.';
    else if (R && !v && /^video/.test(R.tipe)) t = 'Dari video ini hanya suaranya yang bisa diunduh. Unduhan video utuh didukung untuk kebanyakan file MP4 dan MOV.';
    $('ket-video').textContent = t; $('ket-video').hidden = !t;
    $('bagikan-teks').textContent = siapBagi && siapBagi.H === H && siapBagi.f === f ? 'Sudah siap, tekan untuk bagikan' : 'Bagikan';
  }
  $('format').addEventListener('change', function () { if (this.value !== 'video') { setelan.format = this.value; simpanSetelan(); } teksUnduh(); });

  // Bagikan lewat menu HP. Izin browser hanya berlaku beberapa detik setelah ditekan, jadi kalau penyiapannya lama perlu tekan sekali lagi.
  var siapBagi = null;
  try { $('bagikan').hidden = !(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'a.mp3', { type: 'audio/mpeg' })] })); } catch (e) {}
  $('bagikan').addEventListener('click', async function () {
    if (!H || sibuk || menerapkan) return; pesan('pesan-proses', ''); var f = $('format').value, h = H, x;
    try { x = await siapkanBerkas(f); } catch (e) { return; }
    var file = new File([x.blob], x.nama, { type: x.tipe });
    if (!navigator.canShare({ files: [file] })) { pesan('pesan-proses', 'Format ini tidak bisa dibagikan langsung dari browser. Unduh dulu, lalu kirim dari galeri atau file.'); return; }
    try { siapBagi = null; await navigator.share({ files: [file] }); }
    catch (e) { if (e.name === 'NotAllowedError') siapBagi = { H: h, f: f }; else if (e.name !== 'AbortError') pesan('pesan-proses', 'Belum berhasil dibagikan. Unduh dulu, lalu kirim dari galeri atau file.'); }
    teksUnduh();
  });

  // ------------------------------------------------------------ potong awal/akhir
  var modePotong = false;
  function wktd(s) { var t = Math.round(s * 10); return wkt(Math.floor(t / 10)) + ',' + t % 10; }
  function bacaWaktu(t) { t = t.trim().replace(',', '.'); return /^(\d+:){0,2}\d+(\.\d*)?$/.test(t) ? t.split(':').reduce(function (s, x) { return s * 60 + +x; }, 0) : NaN; }
  function samaPotong(x, y) { return x === y || !!x && !!y && x.a === y.a && x.b === y.b; }
  // ujung: 'a' atau 'b'; p dalam sampel. Sisa minimal 0,5 detik.
  function geserPotong(ujung, p) {
    var a = potong ? potong.a : 0, b = potong ? potong.b : R.n, m = Math.round(R.sr / 2); p = Math.round(p);
    if (ujung === 'a') a = Math.max(0, Math.min(b - m, p)); else b = Math.min(R.n, Math.max(a + m, p));
    potong = a <= 0 && b >= R.n ? null : { a: a, b: b }; aturPotong(); dasarGambar();
  }
  function terapkanPotong(ms) { pm.pasangBatas(potong); teksUnduh(); if (H && !(terpakai && samaPotong(potong, terpakai.potong) && !menerapkan)) berubah(ms || 0); }
  function aturPotong() {
    var boleh = !!R && !cobaAktif && R.n > R.sr, buka = boleh && modePotong;
    $('potong').hidden = !boleh; $('potong').setAttribute('aria-expanded', buka); $('blok-potong').hidden = $('pg-a').hidden = $('pg-b').hidden = !buka;
    if (!buka) return;
    var a = (potong ? potong.a : 0) / R.sr, b = (potong ? potong.b : R.n) / R.sr;
    [['a', a], ['b', b]].forEach(function (x) {
      var i = $('pt-' + x[0]), g = $('pg-' + x[0]); if (document.activeElement !== i) i.value = wktd(x[1]);
      g.setAttribute('aria-valuemin', 0); g.setAttribute('aria-valuemax', (R.n / R.sr).toFixed(1)); g.setAttribute('aria-valuenow', x[1].toFixed(1)); g.setAttribute('aria-valuetext', wktd(x[1])); g.setAttribute('aria-disabled', !!sibuk);
    });
  }
  function letakPegang() {
    if (!modePotong || !R) return; var W = kv.clientWidth, a = keX(potong ? potong.a : 0), b = keX(potong ? potong.b : R.n);
    $('pg-a').style.transform = 'translateX(' + Math.max(0, Math.min(W - 60, a - 30)) + 'px)'; $('pg-b').style.transform = 'translateX(' + Math.max(30, Math.min(W - 30, b)) + 'px)';
  }
  $('potong').addEventListener('click', function () { modePotong = !modePotong; aturPotong(); dasarGambar(); });
  $('pt-utuh').addEventListener('click', function () { potong = null; aturPotong(); dasarGambar(); terapkanPotong(); });
  ['a', 'b'].forEach(function (u) {
    var g = $('pg-' + u), i = $('pt-' + u), pegang = null;
    g.addEventListener('pointerdown', function (e) { if (sibuk) return; e.preventDefault(); g.focus(); pegang = { x: e.clientX, p: potong ? potong[u] : u === 'a' ? 0 : R.n }; try { g.setPointerCapture(e.pointerId); } catch (x) {} });
    g.addEventListener('pointermove', function (e) { if (pegang) geserPotong(u, pegang.p + (e.clientX - pegang.x) / kv.clientWidth * tampil.n); });
    ['pointerup', 'pointercancel'].forEach(function (t) { g.addEventListener(t, function () { if (pegang) { pegang = null; terapkanPotong(); } }); });
    g.addEventListener('keydown', function (e) {
      if (sibuk || !R) return; var k = { ArrowLeft: -0.1, ArrowDown: -0.1, ArrowRight: 0.1, ArrowUp: 0.1, PageDown: -1, PageUp: 1 }[e.key], p = potong ? potong[u] : u === 'a' ? 0 : R.n;
      if (e.key === 'Home') p = 0; else if (e.key === 'End') p = R.n; else if (k) p += k * R.sr; else return;
      e.preventDefault(); geserPotong(u, p); terapkanPotong(400);
    });
    i.addEventListener('change', function () {
      var t = bacaWaktu(i.value); if (!R) return;
      if (isFinite(t)) geserPotong(u, u === 'b' && t > R.n / R.sr - 0.06 ? R.n : t * R.sr);
      var x = potong ? potong[u] : u === 'a' ? 0 : R.n; i.value = wktd(x / R.sr); terapkanPotong();
    });
  });

  // ------------------------------------------------------------ banyak file: alur yang sama dijalankan bergiliran
  var KONFIRMASI = 'Daftar file dan hasilnya akan diganti. Lanjutkan?';
  function yakinGanti() { return !antre || !antre.item.some(function (i) { return i.H; }) || confirm(KONFIRMASI); }
  function masukkan(f) {
    if (!f.length) return;
    if (sibuk || jalan) { pesan('pesan-atas', sibuk === 'rekam' ? 'Selesaikan rekaman dulu, Kak.' : 'Masih ada proses berjalan. Tunggu selesai atau tekan Batal dulu, Kak.', true); return; }
    if (layar === 'antre') { pesan('pesan-atas', ''); tambahAntre(f); return; }
    if (!yakinGanti()) return;
    if (f.length === 1) { bukaFile(f[0]); return; }
    pesan('pesan-atas', ''); pesan('pesan-proses', ''); $('pakai-klasik').hidden = true;
    lepas(); antre = { item: [], buka: null }; $('antre-format').value = setelan.format; lihat('antre'); tambahAntre(f); window.scrollTo(0, 0);
  }
  function tambahAntre(f) { f.forEach(function (x) { antre.item.push({ file: x, status: 'tunggu', pesan: '' }); }); segarkan(); }
  function lepas() { // lepaskan rekaman aktif beserta pekerjanya
    pm.pasangAsli(null); if (pekerja) pekerja.terminate(); pekerja = null; clearTimeout(jamAtur); R = H = null; potong = null; pilihan = null; kunciStem = ''; cobaAktif = menerapkan = modePotong = false; simpanan = {}; siapBagi = null;
  }
  function kunciSetelan() { return JSON.stringify([ID.map(function (i) { return P[i]; }), kunciMesin()]); }
  function daftarKerja() {
    var k = kunciSetelan(), t = antre.item.filter(function (i) { return i.status === 'tunggu' || i.status === 'jadi' && !i.khusus && i.setelan !== k; });
    return t.length ? t : antre.item.filter(function (i) { return i.status === 'gagal'; });
  }
  function teksKerja(k) {
    var t = k.filter(function (i) { return i.status === 'tunggu'; }).length;
    return t ? 'Bersihkan ' + t + ' file' + (t < antre.item.length ? ' lagi' : '') : k.length && k[0].status === 'gagal' ? 'Coba lagi ' + k.length + ' file yang gagal' : 'Terapkan pengaturan ke ' + k.length + ' file';
  }
  function ambilMesin() { return { mesin: mesin(), tingkat: $('k-tingkat').value, dengkur: $('k-dengkur').checked }; }
  function pasangMesin(m) { $('mesin').value = m.mesin; $('k-tingkat').value = m.tingkat; $('k-dengkur').checked = m.dengkur; $('k-contoh').value = 'auto'; }
  async function ambilKeadaan(it) {
    var m = await langkah('keadaan', function () { pekerja.postMessage({ t: 'keadaan' }); });
    Object.assign(it, { S: m.S, R: R, H: H, P: Object.assign({}, P), potong: potong, kunciStem: kunciStem, mesin: ambilMesin(), setelan: kunciSetelan(), berkas: null });
  }
  function pasangItem(it) {
    var w = new Worker('pekerja-utama.js'); w.postMessage({ t: 'pulihkan', S: it.S, puncak: it.R.puncak });
    memulihkan = true; terpasang({ name: it.R.nama, type: it.R.tipe }, w, it.R, it.R.video); memulihkan = false;
    H = it.H; kunciStem = it.kunciStem; potong = it.potong; terpakai = Object.assign({}, it.P, { potong: potong }); P = Object.assign({}, it.P); pasangMesin(it.mesin); isiAtur();
    simpanan = { H: H }; if (it.berkas) simpanan[it.berkas.f] = it.berkas;
    aturPemutar(); tampil.puncakH = H.puncak; if (!jalan) pm.pilih('b'); laporan(); segarkan();
  }
  function formatAntre(r) { var f = $('antre-format').value; return $('antre-video').checked && r.video && r.video.kodek ? 'video' : r.sr < 32000 && /192|320/.test(f) ? '128' : f; }
  async function buatBerkas(it) { var f = formatAntre(it.R), x = await siapkanBerkas(f); it.berkas = Object.assign({ f: f }, x); }
  async function kerjakan(it, atur) {
    if (it.S && it.kunciStem === kunciMesin()) { // stem AI masih berlaku: cukup tahap akhir
      var km = ambilMesin(); pasangItem(it); pasangMesin(km); P = Object.assign({}, atur);
      await langkah('hasil', function () { tahapAkhir = { kunci: it.kunciStem, coba: false }; setSibuk('proses'); mintaAkhir(false); });
    } else {
      await langkah('buka', function () { bukaFile(it.file); }); P = Object.assign({}, atur);
      await langkah('hasil', function () { proses(false); });
    }
    await ambilKeadaan(it); await buatBerkas(it);
  }
  function mulaiJalan() { pesan('pesan-atas', ''); pesan('pesan-proses', ''); $('pakai-klasik').hidden = true; jalan = { awalan: '', henti: false, P: Object.assign({}, P), mesin: ambilMesin() }; jagaLayar(); segarkan(); }
  function akhiriJalan(t) {
    var j = jalan; menunggu = null; lepas(); jalan = null; sibuk = ''; batalProses = null; P = j.P; pasangMesin(j.mesin); isiAtur();
    kerja('kerja-antre', null); jagaLayar(); lihat('antre'); segarkan(); pesan('pesan-atas', t);
  }
  async function jalankanAntre() {
    if (sibuk || jalan || !antre) return; var k = daftarKerja(), t = ''; if (!k.length) return;
    $('k-contoh').value = 'auto'; mulaiJalan(); var set = kunciSetelan();
    $('panel-antre').scrollIntoView({ block: 'start' });
    for (var i = 0; i < k.length && !jalan.henti; i++) {
      var it = k[i]; jalan.awalan = k.length > 1 ? 'File ' + (i + 1) + ' dari ' + k.length + '. ' : ''; it.status = 'jalan'; it.pesan = ''; kerja('kerja-antre', 0, 'Membuka file\u2026'); gambarAntre();
      try { await kerjakan(it, jalan.P); it.status = 'jadi'; }
      catch (e) {
        setSibuk(''); it.status = it.H ? 'jadi' : e.jenis === 'batal' || e.henti ? 'tunggu' : 'gagal';
        if (e.jenis !== 'batal') {
          if (e.henti) { t = e.teks; if (!it.H) $('detail').open = true; break; }
          it.pesan = e.teks || 'Terjadi kesalahan saat memproses file ini.'; it.setelan = set;
        }
      }
      lepas(); pasangMesin(jalan.mesin); P = Object.assign({}, jalan.P);
    }
    akhiriJalan(t); $('antre-judul').focus({ preventScroll: true });
  }
  $('batal-antre').addEventListener('click', function () {
    if (!jalan) return; jalan.henti = true; if (buka) { buka.batal = true; buka.w.terminate(); buka = null; }
    noProses++; noEkspor++; if (batalProses) { batalProses(); batalProses = null; } menerapkan = false; kabar('batal');
  });
  // berkas siap unduh untuk beberapa item; yang formatnya berubah atau hasilnya disunting dibuat ulang dulu
  async function siapkanItem(d, sesudah) {
    if (sibuk || jalan) return; var t = '', x = null; mulaiJalan();
    var kurang = d.filter(function (i) { return !i.berkas || i.berkas.f !== formatAntre(i.R); });
    try {
      for (var i = 0; i < kurang.length; i++) { jalan.awalan = kurang.length > 1 ? 'File ' + (i + 1) + ' dari ' + kurang.length + '. ' : ''; pasangItem(kurang[i]); await buatBerkas(kurang[i]); lepas(); }
      jalan.awalan = ''; if (jalan.henti) throw { jenis: 'batal' }; x = await sesudah(d.map(function (i) { return i.berkas; }));
    } catch (e) { if (e.jenis !== 'batal' && e.message !== 'BATAL') t = e.message === 'BESAR' ? 'Total hasilnya lebih dari 4 GB, terlalu besar untuk satu ZIP. Unduh satu per satu, atau pilih format MP3.' : e.teks || 'Berkas belum bisa disiapkan. Coba unduh satu per satu, Kak.'; }
    akhiriJalan(t); if (x) unduhBlob(x.blob, x.nama);
  }
  $('antre-zip').addEventListener('click', function () {
    siapkanItem(antre.item.filter(function (i) { return i.H; }), async function (b) {
      var ac = new AbortController(), d = new Date(), dd = function (x) { return (x < 10 ? '0' : '') + x; }; batalProses = function () { ac.abort(); };
      return { blob: await ZIP.buat(b, function (f) { kerja('kerja-antre', f, 'Menyusun ZIP\u2026 ' + Math.round(f * 100) + '%'); }, ac.signal), nama: 'suara-bersih-' + d.getFullYear() + dd(d.getMonth() + 1) + dd(d.getDate()) + '.zip' };
    });
  });
  function gambarAntre() {
    var ul = $('antre'), n = { tunggu: 0, jalan: 0, jadi: 0, gagal: 0 }; ul.textContent = '';
    function tombol(li, teks, ikon, aksi, mati) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'tb kecil garis' + (ikon ? ' ikon' : ''); b.disabled = mati; b.addEventListener('click', aksi);
      if (ikon) { b.setAttribute('aria-label', teks); b.title = teks; b.innerHTML = '<svg aria-hidden="true"><use href="#' + ikon + '"/></svg>'; } else b.textContent = teks; li.appendChild(b); return b;
    }
    antre.item.forEach(function (it) {
      n[it.status]++; var li = document.createElement('li'), d = document.createElement('div'), b = document.createElement('b'), s = document.createElement('span'); li.className = it.status; d.className = 'isi'; b.textContent = it.file.name; b.title = it.file.name;
      s.textContent = it.status === 'jadi' ? 'Selesai, ' + wkt(it.H.n / it.R.sr) + (it.khusus ? ', diatur sendiri' : '') + (it.pesan ? '. ' + it.pesan : it.berkas && it.berkas.sisa ? '. ' + SISA : '') : it.status === 'jalan' ? 'Sedang dikerjakan' : it.status === 'gagal' ? it.pesan : 'Menunggu, ' + (it.file.size < 1e5 ? '<0,1' : ang(it.file.size / 1e6)) + ' MB';
      d.appendChild(b); d.appendChild(s); li.appendChild(d);
      if (it.status === 'jadi') {
        tombol(li, 'Dengar', '', function () { bukaItem(it); }, !!jalan).setAttribute('aria-label', 'Dengar ' + it.file.name);
        tombol(li, 'Unduh ' + it.file.name, 'i-unduh', function () { if (jalan) { if (it.berkas) unduhBlob(it.berkas.blob, it.berkas.nama); } else siapkanItem([it], function (x) { return x[0]; }); }, !!jalan && !it.berkas);
      } else if (it.status !== 'jalan') tombol(li, 'Hapus ' + it.file.name + ' dari daftar', 'i-silang', function () { antre.item.splice(antre.item.indexOf(it), 1); if (!antre.item.length) { antre = null; pulang(); } segarkan(); $(antre ? 'antre-judul' : 'pilih').focus({ preventScroll: true }); }, !!jalan);
      ul.appendChild(li);
    });
    var t = antre.item.length, k = []; if (n.jadi) k.push(n.jadi + ' selesai'); if (n.gagal) k.push(n.gagal + ' gagal'); if (n.jalan + n.tunggu) k.push(n.jalan + n.tunggu + ' menunggu');
    $('antre-judul').textContent = t + ' file'; var ket = n.tunggu === t ? 'Semua file memakai pengaturan yang sama.' : k.join(', ') + '.'; if ($('antre-ket').textContent !== ket) $('antre-ket').textContent = ket;
    $('antre-zip').hidden = n.jadi < 2 || !!jalan;
    $('antre-baris-video').hidden = !window.VIDEO || !antre.item.some(function (i) { return /^video\/(mp4|quicktime)/.test(i.file.type) || /\.(mp4|mov|m4v)$/i.test(i.file.name); });
  }
  function bukaItem(it) { if (sibuk || jalan) return; pesan('pesan-atas', ''); antre.P = P; antre.mesin = ambilMesin(); antre.buka = it; pasangItem(it); $('ke-daftar').focus({ preventScroll: true }); }
  $('ke-daftar').addEventListener('click', async function () {
    if (sibuk || menerapkan) return; var it = antre.buka; pm.jeda(); clearTimeout(jamAtur);
    if (H && H !== it.H && !cobaAktif) { P = Object.assign({}, terpakai); delete P.potong; potong = terpakai.potong; setSibuk('proses'); try { await ambilKeadaan(it); it.khusus = true; it.pesan = ''; } catch (e) {} }
    lepas(); antre.buka = null; sibuk = ''; P = antre.P; pasangMesin(antre.mesin); isiAtur(); pesan('pesan-proses', ''); $('pakai-klasik').hidden = true; lihat('antre'); segarkan(); jagaLayar(); $('antre-judul').focus({ preventScroll: true });
  });
  $('antre-tambah').addEventListener('click', function () { $('file').click(); });
  $('antre-tutup').addEventListener('click', function () { lihat('awal'); segarkan(); window.scrollTo(0, 0); });
  $('antre-format').addEventListener('change', function () { setelan.format = this.value; simpanSetelan(); });
  $('antre-format').innerHTML = $('format').innerHTML;

  // file dari menu "Bagikan" HP: dititipkan sw.js di cache, diambil sekali lalu dihapus
  async function ambilTitipan() {
    var q = new URLSearchParams(location.search).get('bagikan'), T = 'amajing-titipan-pembersih-suara', f = []; if (!window.caches) return;
    try {
      if (q) {
        history.replaceState(null, '', './'); var c = await caches.open(T), k = await c.keys();
        for (var i = 0; i < k.length; i++) { var r = await c.match(k[i]), b = await r.blob(); f.push(new File([b], decodeURIComponent(r.headers.get('X-Nama') || 'kiriman'), { type: r.headers.get('Content-Type') || '' })); }
      }
    } catch (e) { f = []; }
    try { await caches.delete(T); } catch (e) {}
    if (f.length) masukkan(f); else if (q) pesan('pesan-atas', 'File yang dibagikan tidak terbaca. Simpan dulu filenya, lalu pilih lewat tombol Pilih file.');
  }

  // ------------------------------------------------------------ ingat pengaturan (di perangkat ini saja)
  var KS = 'amajing-pembersih-suara', setelan = { format: '192' };
  function punyaOpsi(id, v) { return Array.prototype.some.call($(id).options, function (o) { return o.value === String(v); }); }
  function sahP(o) {
    if (!o || typeof o !== 'object') return null; var h = {};
    return ID.every(function (i) { var e = $(i), v = h[i] = o[i]; return v !== undefined && (e.type === 'range' ? typeof v === 'number' && v >= +e.min && v <= +e.max : punyaOpsi(i, v == null ? '' : v)); }) ? h : null;
  }
  function bacaSetelan() {
    var o = null; try { o = JSON.parse(localStorage.getItem(KS)); } catch (e) {} if (!o || typeof o !== 'object') return;
    P = sahP(o.P) || P; if (o.format !== 'video' && punyaOpsi('format', o.format)) setelan.format = o.format; $('format').value = setelan.format;
    var m = o.mesin; if (m && punyaOpsi('mesin', m.mesin) && punyaOpsi('k-tingkat', m.tingkat)) { pasangMesin({ mesin: m.mesin, tingkat: m.tingkat, dengkur: !!m.dengkur }); if (m.mesin === 'klasik') $('detail').open = true; }
    if (sahP(o.saya)) pasangSaya(sahP(o.saya));
  }
  function simpanSetelan() {
    if (jalan || memulihkan || antre && antre.buka) return true; // file yang diatur sendiri tidak mengubah kebiasaan
    var x = {}; ID.forEach(function (i) { x[i] = P[i]; });
    try { localStorage.setItem(KS, JSON.stringify({ P: x, mesin: ambilMesin(), format: setelan.format, saya: PRESET.saya ? PRESET.saya[2] : null })); return true; } catch (e) { return false; }
  }
  function pasangSaya(x) { var baru = !PRESET.saya; PRESET.saya = ['Preset saya', 'Pengaturan yang Kakak simpan.', x]; if (baru) tombolPreset('saya'); }
  $('simpan-preset').addEventListener('click', function () {
    var x = {}; ID.forEach(function (i) { x[i] = P[i]; }); pasangSaya(x); teksAtur(); document.querySelector('.milik').focus();
    var ok = simpanSetelan(); if (antre && antre.buka) try { var o = JSON.parse(localStorage.getItem(KS)) || {}; o.saya = x; localStorage.setItem(KS, JSON.stringify(o)); } catch (e) { ok = false; }
    if (!ok) $('preset-ket').textContent = 'Preset dipakai sampai aplikasi ditutup, karena browser ini tidak mengizinkan penyimpanan.';
  });

  // ------------------------------------------------------------ layar tetap menyala & kontrol di layar kunci
  var kunciLayar = null, mintaKunci = false;
  async function jagaLayar() {
    if (!navigator.wakeLock) return; var mau = !!(sibuk || jalan);
    if (!mau) { if (kunciLayar) { var l = kunciLayar; kunciLayar = null; l.release().catch(function () {}); } return; }
    if (kunciLayar || mintaKunci || document.visibilityState !== 'visible') return; mintaKunci = true;
    try { var k = await navigator.wakeLock.request('screen'); kunciLayar = k; k.addEventListener('release', function () { if (kunciLayar === k) kunciLayar = null; }); } catch (e) {}
    mintaKunci = false; if (!(sibuk || jalan)) jagaLayar();
  }
  document.addEventListener('visibilitychange', jagaLayar);

  // Web Audio sendiri tidak memunculkan kontrol media di HP; elemen audio senyap yang berulang mewakilinya.
  var bisu = null, msMain = false, msDetik = -1;
  function media(p) {
    if (!('mediaSession' in navigator)) return; var ms = navigator.mediaSession;
    if (pm.main !== msMain) {
      msMain = pm.main; msDetik = -1;
      if (msMain) {
        if (!bisu) {
          var n = 80000; bisu = new Audio(URL.createObjectURL(new Blob([AKHIR.kepalaWav(8000, 1, 16, n), new Uint8Array(n * 2)], { type: 'audio/wav' }))); bisu.loop = true;
          bisu.addEventListener('pause', function () { if (pm.main && bisu.paused) pm.jeda(); }); // mis. telepon masuk atau headset dicabut
          var aksi = { play: function () { pm.putar(); }, pause: function () { pm.jeda(); }, seekto: function (d) { if (R) pm.loncat(d.seekTime * R.sr); }, seekbackward: function () { if (R) pm.loncat(pm.posisi() - 10 * R.sr); }, seekforward: function () { if (R) pm.loncat(pm.posisi() + 10 * R.sr); } };
          Object.keys(aksi).forEach(function (a) { try { ms.setActionHandler(a, aksi[a]); } catch (e) {} });
        }
        try { ms.metadata = new MediaMetadata({ title: R.nama, artist: 'Amajing Pembersih Suara', artwork: [{ src: 'ikon/ikon-512.png', sizes: '512x512', type: 'image/png' }] }); } catch (e) {}
        var q = bisu.play(); if (q) q.catch(function () {});
      } else if (bisu) bisu.pause();
      ms.playbackState = msMain ? 'playing' : 'paused';
    }
    var d = Math.floor(p / R.sr); if (msMain && d !== msDetik && ms.setPositionState) { msDetik = d; try { ms.setPositionState({ duration: R.n / R.sr, position: Math.min(p, R.n) / R.sr, playbackRate: 1 }); } catch (e) {} }
  }

  // ------------------------------------------------------------ rekam mikrofon
  var rek = null;
  $('rekam').addEventListener('click', async function () {
    if (sibuk || jalan || !yakinGanti()) return; pesan('pesan-atas', '');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { pesan('pesan-atas', 'Browser ini belum bisa merekam. Rekam dengan aplikasi perekam di HP, lalu pilih filenya di sini.'); return; }
    setSibuk('rekam');
    var s = null, ctx = null;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      var tipe = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].filter(function (t) { return MediaRecorder.isTypeSupported(t); })[0];
      var r = new MediaRecorder(s, Object.assign({ audioBitsPerSecond: 192000 }, tipe ? { mimeType: tipe } : {})), bagian = [], C = window.AudioContext || window.webkitAudioContext, an; ctx = new C(); an = ctx.createAnalyser();
      an.fftSize = 2048; ctx.createMediaStreamSource(s).connect(an); if (ctx.state !== 'running') ctx.resume().catch(function () {});
      rek = { r: r, s: s, ctx: ctx, anl: an, an: 0, t0: performance.now(), pakai: false, lv: [], buf: new Uint8Array(2048) };
      r.onerror = function () { if (rek) rek.pakai = true; }; // perekam berhenti sendiri: yang sudah terekam tetap dibuka
      r.ondataavailable = function (e) { if (e.data && e.data.size) bagian.push(e.data); };
      r.onstop = function () {
        var q = rek; if (!q) return; var dur = (performance.now() - q.t0) / 1000; rek = null; q.s.getTracks().forEach(function (t) { t.stop(); }); q.ctx.close().catch(function () {});
        setSibuk(''); pulang();
        if (!q.pakai) return; if (!bagian.length || dur < 0.3) { pesan('pesan-atas', 'Rekaman terlalu pendek. Coba lagi, Kak.'); return; }
        var t = r.mimeType || tipe || 'audio/webm', d = new Date(), dd = function (x) { return (x < 10 ? '0' : '') + x; };
        bukaFile(new File(bagian, 'rekaman-' + d.getFullYear() + dd(d.getMonth() + 1) + dd(d.getDate()) + '-' + dd(d.getHours()) + dd(d.getMinutes()) + (/mp4/.test(t) ? '.m4a' : /ogg/.test(t) ? '.ogg' : '.webm'), { type: t }), dur);
      };
      s.getAudioTracks()[0].addEventListener('ended', function () { if (rek && r.state !== 'inactive') { rek.pakai = true; r.stop(); } });
      r.start(1000); lihat('rekam'); $('rek-selesai').focus(); gambarRekam();
    } catch (e) {
      rek = null; if (s) s.getTracks().forEach(function (t) { t.stop(); }); if (ctx) ctx.close().catch(function () {}); // mikrofon jangan tertinggal menyala
      setSibuk(''); pesan('pesan-atas', e.name === 'NotAllowedError' ? 'Izin mikrofon belum diberikan. Buka pengaturan situs di browser, izinkan mikrofon, lalu coba lagi.' : 'Mikrofon tidak ditemukan atau sedang dipakai aplikasi lain.');
    }
  });
  function gambarRekam() {
    if (!rek) return; var c = $('rek-kanvas'), d = Math.min(3, devicePixelRatio || 1), W = c.clientWidth, T = c.clientHeight;
    if (c.width !== Math.round(W * d)) { c.width = Math.round(W * d); c.height = Math.round(T * d); }
    rek.anl.getByteTimeDomainData(rek.buf); var m = 0; for (var i = 0; i < 2048; i++) m = Math.max(m, Math.abs(rek.buf[i] - 128) / 128);
    if (performance.now() - rek.an > 50) { rek.an = performance.now(); rek.lv.push(m); if (rek.lv.length > 400) rek.lv.shift(); }
    var g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, T); g.fillStyle = '#F2A32B';
    for (var x = W - 4, k = rek.lv.length - 1; x > 0 && k >= 0; x -= 5, k--) { var h = Math.max(2, rek.lv[k] * T); g.fillRect(x, (T - h) / 2, 3, h); }
    $('rek-waktu').textContent = wkt((performance.now() - rek.t0) / 1000); requestAnimationFrame(gambarRekam);
  }
  $('rek-selesai').addEventListener('click', function () { if (rek && rek.r.state !== 'inactive') { rek.pakai = true; rek.r.stop(); } });
  $('rek-batal').addEventListener('click', function () { if (rek && rek.r.state !== 'inactive') rek.r.stop(); });

  // ------------------------------------------------------------ pilih & seret file
  $('pilih').addEventListener('click', function () { $('file').click(); }); $('ganti').addEventListener('click', function () { pm.jeda(); lihat('awal'); window.scrollTo(0, 0); });
  $('file').addEventListener('change', function () { var f = Array.from(this.files); this.value = ''; masukkan(f); });
  ['dragenter', 'dragover'].forEach(function (t) { document.addEventListener(t, function (e) { e.preventDefault(); $('drop').classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (t) { document.addEventListener(t, function (e) { e.preventDefault(); $('drop').classList.remove('over'); }); });
  document.addEventListener('drop', function (e) { masukkan(Array.from(e.dataTransfer ? e.dataTransfer.files : [])); });
  $('kembali').addEventListener('click', function () { pulang(); segarkan(); });
  addEventListener('beforeunload', function (e) { if (jalan || sibuk === 'rekam' || sibuk === 'proses') e.preventDefault(); });

  // ------------------------------------------------------------ PWA
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    var punya = !!navigator.serviceWorker.controller, muat = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () { if (muat) location.reload(); });
    addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').then(function (g) {
        function tawar(w) { if (!punya || !w) return; $('versi-baru').hidden = false; $('muat-baru').onclick = function () { muat = true; w.postMessage('pakai-baru'); }; }
        if (g.waiting) tawar(g.waiting);
        g.addEventListener('updatefound', function () { var w = g.installing; if (w) w.addEventListener('statechange', function () { if (w.state === 'installed' && g.waiting) tawar(w); }); });
      }).catch(function () {});
    });
  }
  var pasang = null;
  addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); pasang = e; $('pasang').hidden = false; });
  $('pasang').addEventListener('click', function () { if (!pasang) return; pasang.prompt(); pasang.userChoice.finally(function () { pasang = null; $('pasang').hidden = true; }); });
  addEventListener('appinstalled', function () { $('pasang').hidden = true; });

  bacaSetelan(); isiAtur(); segarkan(); cekAI(); ambilTitipan();
})();
