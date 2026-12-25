/* Mesin video: mengganti trek suara MP4/MOV tanpa menyentuh gambar. Buatan sendiri, tanpa pustaka.
   Jalan di window, Worker, dan Node (hanya buka/ambilSuara). Global: VIDEO.

   GARIS WAKTU. Semua "awal" dalam detik pada garis waktu film (0 = awal film, setelah edit list).
   info.audio.awal = posisi sampel PERTAMA hasil decodeAudioData(ambilSuara()). Biasanya NEGATIF beberapa puluh ms,
   sebab ADTS tidak bisa menyimpan edit list sehingga priming encoder lama ikut ter-decode. Itu benar: teruskan apa adanya
   ke gantiSuara({awal}); bagian sebelum film mulai dibuang di sana. JANGAN memotong awal wav sendiri.
   Kalau peramban diam-diam membuang priming (hasil decode lebih pendek), pakai VIDEO.awalNyata(info, buffer.duration).
   info.audio.mulai/selesai = rentang yang terdengar di film asli; di luar itu suara baru dibisukan.
   info.audio.peta = bila stempel waktu suara asli bergeser dari jumlah sampelnya (perekam Android), petanya ditiru.
   Suara baru selalu mulai dari 0 film (jeda awal diisi hening) dan priming encoder baru dilewati lewat edit list. */
(function (G) {
'use strict';
const HZ = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const BATAS_MOOV = 256 * 1048576, U32 = 4294967296;
const gagal = p => { throw new Error(p); };
const cekBatal = s => { if (s && s.aborted) throw new DOMException('Dibatalkan', 'AbortError'); };
const baca = async (b, a, z) => new Uint8Array(await b.slice(a, z).arrayBuffer());
const dv = u => new DataView(u.buffer, u.byteOffset, u.byteLength);
const teks4 = (u, p) => String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3]);
const u64 = (d, p) => d.getUint32(p) * U32 + d.getUint32(p + 4);

/* ---------- baca kotak ---------- */
function anak(u, a = 8, z = u.length) {
  const d = dv(u), o = [];
  while (a + 8 <= z) {
    let n = d.getUint32(a), h = 8;
    if (n === 0) { if (teks4(u, a) === '\0\0\0\0') break; n = z - a; }      // penutup nol gaya QuickTime
    else if (n === 1) { if (a + 16 > z) gagal('kotak'); n = u64(d, a + 8); h = 16; }
    if (n < h || a + n > z) gagal('kotak rusak');
    o.push({ t: teks4(u, a + 4), u: u.subarray(a, a + n), h }); a += n;
  }
  return o;
}
const cari = (u, ...jalur) => { for (const t of jalur) { const k = anak(u).find(x => x.t === t); if (!k) return null; if (k.h !== 8) gagal('kotak besar'); u = k.u; } return u; };
const wajib = (u, ...j) => cari(u, ...j) || gagal('tanpa ' + j.join('/'));

function bacaTrek(trak) {
  const hd = wajib(trak, 'tkhd'), D = dv(hd), v = hd[8], md = wajib(trak, 'mdia', 'mdhd'), M = dv(md), v2 = md[8];
  const t = { u: trak, id: D.getUint32(v ? 28 : 20), nyala: !!(hd[11] & 1), jenis: teks4(wajib(trak, 'mdia', 'hdlr'), 16),
    ts: M.getUint32(v2 ? 28 : 20), bahasa: M.getUint16(v2 ? 40 : 28) };
  const stbl = wajib(trak, 'mdia', 'minf', 'stbl'), sd = wajib(stbl, 'stsd');
  const dref = cari(trak, 'mdia', 'minf', 'dinf', 'dref');
  if (dref) for (const k of anak(dref, 16)) if (!(k.u[11] & 1)) gagal('data di berkas lain');
  t.entri = anak(sd, 16);
  if (!t.ts || !t.entri.length) gagal('trek kosong');
  if (t.entri.some(k => /^(encv|enca|enct|drm.)$/.test(k.t)) || cari(stbl, 'saio')) gagal('terenkripsi');
  t.kodek = t.entri[0].t;
  // ukuran sampel
  const sz = wajib(stbl, 'stsz'), Z = dv(sz), tetap = Z.getUint32(12), n = Z.getUint32(16);
  if (!tetap && 20 + n * 4 > sz.length) gagal('stsz');
  t.n = n; t.uk = tetap ? () => tetap : i => Z.getUint32(20 + i * 4);
  // letak potongan (chunk)
  const s32 = cari(stbl, 'stco'), s64 = s32 ? null : wajib(stbl, 'co64'), O = dv(s32 || s64), nc = O.getUint32(12);
  if (16 + nc * (s32 ? 4 : 8) > O.byteLength) gagal('stco');
  const C = dv(wajib(stbl, 'stsc')), ns = C.getUint32(12);
  t.off = new Float64Array(nc); t.pjg = new Float64Array(nc); t.awalC = new Uint32Array(nc + 1);
  let i = 0, e = 0, per = 0;
  for (let c = 0; c < nc; c++) {
    while (e < ns && C.getUint32(16 + e * 12) <= c + 1) per = C.getUint32(20 + e++ * 12);
    t.off[c] = s32 ? O.getUint32(16 + c * 4) : u64(O, 16 + c * 8); t.awalC[c] = i;
    const z = Math.min(n, i + per); let j = 0;
    if (tetap) { j = (z - i) * tetap; i = z; } else for (; i < z; i++) j += t.uk(i);
    t.pjg[c] = j;
  }
  t.awalC[nc] = i;
  if (i !== n) gagal('jumlah sampel');
  // waktu decode tiap sampel (n + 1 angka)
  const T = dv(wajib(stbl, 'stts')), nt = T.getUint32(12); t.dts = new Float64Array(n + 1);
  let w = 0, k = 0;
  for (let r = 0; r < nt; r++) for (let q = T.getUint32(16 + r * 8), dl = T.getUint32(20 + r * 8); q-- && k < n;) { w += dl; t.dts[++k] = w; }
  while (k < n) t.dts[++k] = w;
  // edit list
  const el = cari(trak, 'edts', 'elst'); t.edit = [];
  if (el) {
    const E = dv(el), b = el[8], m = E.getUint32(12);
    for (let r = 0, p = 16; r < m; r++, p += b ? 20 : 12)
      t.edit.push({ d: b ? u64(E, p) : E.getUint32(p), m: b ? Number(E.getBigInt64(p + 8)) : E.getInt32(p + 4), laju: E.getInt32(p + (b ? 16 : 8)) });
  }
  return t;
}

/* AudioSpecificConfig dari esds -> {sfi, ch, aot, sr, nch} */
function bacaAsc(e) {
  let p = -1; for (let i = 8; i + 4 < e.length; i++) if (teks4(e, i) === 'esds') { p = i + 8; break; }
  if (p < 0) return null;
  const des = () => { const tag = e[p++]; let n = 0, b; do { b = e[p++]; n = n << 7 | b & 127; } while (b & 128); return { tag, n }; };
  let x = des(); if (x.tag !== 3) return null;
  const f = e[p + 2]; p += 3 + (f & 128 ? 2 : 0) + (f & 64 ? e[p] + 1 : 0) + (f & 32 ? 2 : 0);
  x = des(); if (x.tag !== 4) return null;
  const oti = e[p]; p += 13; if (oti < 0x40 || oti > 0x40 && (oti < 0x66 || oti > 0x68)) return { lain: oti === 0x6B || oti === 0x69 ? 'mp3' : 'mp4a' };
  x = des(); if (x.tag !== 5 || x.n < 2) return null;
  let bit = 0; const B = n => { let r = 0; while (n--) { r = r << 1 | e[p + (bit >> 3)] >> 7 - (bit & 7) & 1; bit++; } return r; };
  let aot = B(5); const sfi = B(4); if (sfi > 12) return { lain: 'aac-lain' };
  const ch = B(4); let sr = HZ[sfi], nch = ch === 7 ? 8 : ch;
  if (aot === 5 || aot === 29) { if (aot === 29) nch = 2; const s = B(4); if (s > 12) return { lain: 'aac-lain' }; sr = HZ[s]; aot = B(5); }
  return aot < 1 || aot > 4 || !ch ? { lain: 'aac-lain' } : { sfi, ch, aot, sr, nch };
}

function bacaSuara(t, mts) {
  const isi = t.edit.filter(e => e.m >= 0), kosong = t.edit.slice(0, t.edit.indexOf(isi[0])).reduce((s, e) => s + e.d, 0) / mts;
  if (isi.length > 1 || isi.some(e => e.laju !== 65536)) gagal('edit suara rumit');
  if (!t.n) return null;
  const m0 = isi[0] ? isi[0].m : 0, akhir = isi[0] && isi[0].d ? m0 + isi[0].d / mts * t.ts : t.dts[t.n];
  const e = t.entri[0].u, a = t.kodek === 'mp4a' && t.entri.length === 1 ? bacaAsc(e) : null;
  const o = { codec: a && !a.lain ? 'aac' : a && a.lain || t.kodek.trim(), sr: a && a.sr || dv(e).getUint16(32), nch: a && a.nch || dv(e).getUint16(24),
    awal: kosong, mulai: kosong, selesai: kosong + (Math.min(akhir, t.dts[t.n]) - m0) / t.ts, peta: null };
  if (o.codec !== 'aac') return o;
  // hanya bingkai yang terdengar + 2 bingkai pemanasan decoder
  let i0 = 0, i1 = t.n; while (i0 < t.n - 1 && t.dts[i0 + 1] <= m0) i0++; i0 = Math.max(0, i0 - 2);
  while (i1 > i0 + 1 && t.dts[i1 - 1] >= akhir + t.ts * .03) i1--;
  o.asc = a; o.i0 = i0; o.i1 = i1; o.awal = kosong + (t.dts[i0] - m0) / t.ts;
  const spf = 1024 / HZ[a.sfi]; o.panjang = (i1 - i0) * spf;          // detik yang seharusnya keluar dari decoder
  let maks = 0; const w = new Float64Array(i1 - i0 + 1);
  for (let i = i0; i <= i1; i++) { w[i - i0] = (t.dts[i] - t.dts[i0]) / t.ts; if (i < i1) maks = Math.max(maks, Math.abs(w[i - i0] - (i - i0) * spf)); }
  if (maks > .003) o.peta = { spf, w };
  return o;
}

async function buka(file) {
  try {
    let p = 0, moov = null, ftyp = null, mdat = 0; const lain = [];
    while (p + 8 <= file.size) {
      const h = await baca(file, p, p + 16), d = dv(h), t = teks4(h, 4); let n = d.getUint32(0);
      if (n === 1) n = u64(d, 8); else if (n === 0) n = file.size - p;
      if (n < 8 || !/^[\x20-\x7e\xa9]{4}$/.test(t)) { if (moov && mdat) break; return null; }    // sampah di ekor: abaikan
      if (p === 0 && !/^(ftyp|moov|mdat|wide|free|skip|pnot)$/.test(t)) return null;
      if (t === 'moof') return null;
      if (t === 'moov') { if (n > BATAS_MOOV || p + n > file.size) return null; moov = await baca(file, p, p + n); if (d.getUint32(0) === 1) return null; }
      else if (t === 'ftyp') ftyp = await baca(file, p, p + Math.min(n, 4096));
      else if (t === 'mdat') mdat++;
      else if (/^(uuid|udta|meta)$/.test(t) && p + n <= file.size) lain.push([p, p + n]);
      p += n;
    }
    if (!moov || !mdat) return null;
    const isi = anak(moov); if (isi.some(k => k.t === 'mvex' || k.t === 'cmov')) return null;
    const mv = wajib(moov, 'mvhd'), D = dv(mv), v = mv[8], mts = D.getUint32(v ? 28 : 20);
    const trek = isi.filter(k => k.t === 'trak').map(k => bacaTrek(k.u));
    for (const t of trek) for (let c = 0; c < t.off.length; c++) if (t.off[c] + t.pjg[c] > file.size) return null;   // terpotong
    const s = trek.filter(t => t.jenis === 'soun'), aac = t => t.kodek === 'mp4a';
    const utama = s.find(t => t.nyala && aac(t)) || s.find(t => t.nyala) || s.find(aac) || s[0] || null;
    const audio = utama && bacaSuara(utama, mts);
    let durasi = (v ? u64(D, 32) : D.getUint32(24)) / mts;
    if (!(durasi > 0 && durasi < 1e6)) durasi = Math.max(...trek.map(t => t.dts[t.n] / t.ts));
    return { durasi, adaVideo: trek.some(t => t.jenis === 'vide' && t.n > 0), audio, qt: !ftyp || teks4(ftyp, 8) === 'qt  ', moov, ftyp, mts, trek, utama, lain };
  } catch (e) { if (e && (e.name === 'NotReadableError' || e.name === 'NotFoundError')) throw e; return null; }
}

/* ---------- ambil suara (AAC -> ADTS) ---------- */
async function ambilSuara(file, info) {
  const t = info.utama, a = info.audio; if (!a || a.codec !== 'aac') return null;
  const { sfi, ch, aot } = a.asc, bagian = [];
  let c = 0; while (t.awalC[c + 1] <= a.i0) c++;
  while (c < t.off.length && t.awalC[c] < a.i1) {
    // gabungkan potongan berdekatan dalam satu bacaan (maks 4 MB) supaya tidak ribuan bacaan kecil
    const p0 = t.off[c]; let z = c, p1 = p0;
    while (z < t.off.length && t.awalC[z] < a.i1) {
      const e = t.off[z] + t.pjg[z];
      if (z > c && (t.off[z] < p1 || t.off[z] - p1 > 262144 || e - p0 > 4194304)) break;
      p1 = e; z++;
    }
    const buf = await baca(file, p0, p1), potong = []; let tot = 0;
    for (; c < z; c++) for (let i = t.awalC[c], p = t.off[c] - p0; i < t.awalC[c + 1]; i++) {
      const n = t.uk(i); if (i >= a.i0 && i < a.i1 && n) { if (n > 8184) return null; potong.push(p, n); tot += n + 7; } p += n;
    }
    const o = new Uint8Array(tot); let q = 0;
    for (let k = 0; k < potong.length; k += 2) {
      const n = potong[k + 1], L = n + 7;
      o.set([255, 241, aot - 1 << 6 | sfi << 2 | ch >> 2, (ch & 3) << 6 | L >> 11, L >> 3 & 255, (L & 7) << 5 | 31, 252], q);
      o.set(buf.subarray(potong[k], potong[k] + n), q + 7); q += L;
    }
    bagian.push(new Blob([o]));
  }
  return new Blob(bagian, { type: 'audio/aac' });
}
/* Sebagian peramban membuang priming AAC (umumnya 2112 sampel, atau 1024) saat decode. Terlihat dari hasil yang lebih pendek. */
function awalNyata(info, durasi) {
  const a = info.audio; if (!a || !a.panjang) return a ? a.awal : 0;
  const k = Math.round((a.panjang - durasi) * a.sr);
  return a.awal + ([1024, 2048, 2112].some(p => Math.abs(k - p) <= 40) ? k / a.sr : 0);
}

/* ---------- encoder ---------- */
const BINGKAI = { aac: 1024, opus: 960 };
const setelan = (kodek, sr, nch, bitrate) => kodek === 'aac'
  ? { codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: nch, bitrate, aac: { format: 'aac' } }
  : { codec: 'opus', sampleRate: 48000, numberOfChannels: nch, bitrate, opus: { format: 'opus', frameDuration: 20000 } };
const lajuBawaan = nch => nch > 1 ? 192000 : 128000;

/* sumber(i, n) -> Promise<Float32Array[]> per kanal */
async function enkode(kodek, sr, nch, bitrate, total, sumber, maju, sinyal) {
  const bingkai = [], blob = []; let isi = [], berat = 0, desk = null, salah = null, bangun = null;
  const colek = () => { if (bangun) { const f = bangun; bangun = null; f(); } };
  const enc = new G.AudioEncoder({
    output(c, m) {
      const u = new Uint8Array(c.byteLength); c.copyTo(u); bingkai.push(u.length); isi.push(u); berat += u.length;
      if (berat > 2097152) { blob.push(new Blob(isi)); isi = []; berat = 0; }
      const x = m && m.decoderConfig && m.decoderConfig.description;
      if (x && !desk) desk = new Uint8Array(x.buffer ? x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) : x.slice(0));
    },
    error(e) { salah = e; colek(); }
  });
  enc.ondequeue = colek; if (sinyal) sinyal.addEventListener('abort', colek);
  try {
    enc.configure(setelan(kodek, sr, nch, bitrate));
    const N = BINGKAI[kodek] * 20;
    for (let i = 0; i < total; i += N) {
      cekBatal(sinyal); if (salah) throw salah;
      const k = await sumber(i, N), d = new Float32Array(N * nch); k.forEach((x, c) => d.set(x, c * N));
      while (enc.encodeQueueSize > 12 && !salah && !(sinyal && sinyal.aborted)) await new Promise(r => { bangun = r; setTimeout(colek, 250); });
      cekBatal(sinyal); if (salah) throw salah;
      const ad = new G.AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: N, numberOfChannels: nch, timestamp: Math.round(i / sr * 1e6), data: d });
      enc.encode(ad); ad.close(); if (maju) maju(Math.min(1, (i + N) / total));
    }
    await enc.flush(); if (salah) throw salah; cekBatal(sinyal);
  } finally { if (sinyal) sinyal.removeEventListener('abort', colek); if (enc.state !== 'closed') enc.close(); }
  if (isi.length) blob.push(new Blob(isi));
  if (!bingkai.length) gagal('encoder tidak menghasilkan suara');
  return { bingkai, blob: new Blob(blob), desk };
}

/* Priming AAC tidak dilaporkan WebCodecs dan berbeda tiap perangkat, jadi diukur: encode derau pendek, decode, cari gesernya. */
const simpanan = {};
function priming(kodek, sr, nch, bitrate) {
  const kunci = [kodek, sr, nch, bitrate].join();
  return simpanan[kunci] || (simpanan[kunci] = ukurPriming(kodek, sr, nch, bitrate).catch(() => -1));
}
async function ukurPriming(kodek, sr, nch, bitrate) {
  if (!G.AudioEncoder || !G.AudioData || !(await G.AudioEncoder.isConfigSupported(setelan(kodek, sr, nch, bitrate))).supported) return -1;
  const POS = 6000, L = 4096, tot = 24000, s = new Float32Array(tot + 48000); let b = 12345, l = 0;
  for (let i = 0; i < L; i++) { b = b * 1103515245 + 12345 & 0x7fffffff; l += (b / 0x40000000 - 1 - l) * .4; s[POS + i] = l * .5; }
  const e = await enkode(kodek, sr, nch, bitrate, tot, async (i, n) => Array(nch).fill(s.subarray(i, i + n)));
  if (kodek === 'opus') return e.desk && e.desk.length >= 12 ? e.desk[10] | e.desk[11] << 8 : 312;      // pre-skip dari OpusHead
  if (!e.desk || !G.AudioDecoder) return -1;
  const o = []; let n = 0, salah = null;
  const dec = new G.AudioDecoder({ output(a) { const f = new Float32Array(a.numberOfFrames); a.copyTo(f, { planeIndex: 0, format: 'f32-planar' }); o.push(f); n += f.length; a.close(); }, error(x) { salah = x; } });
  dec.configure({ codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: nch, description: e.desk });
  const u = await baca(e.blob, 0, e.blob.size); let p = 0;
  e.bingkai.forEach((z, i) => { dec.decode(new G.EncodedAudioChunk({ type: 'key', timestamp: Math.round(i * 1024 / sr * 1e6), data: u.subarray(p, p + z) })); p += z; });
  await dec.flush(); if (salah) throw salah; dec.close();
  const y = new Float32Array(n); p = 0; for (const f of o) { y.set(f, p); p += f.length; }
  let terbaik = 0, geser = -1, eS = 0, eY = 0;
  for (let i = 0; i < L; i++) eS += s[POS + i] ** 2;
  for (let g = -2200; g < 6000; g++) { let j = 0; for (let i = 0; i < L; i += 2) j += s[POS + i] * (y[POS + i + g] || 0); if (j > terbaik) { terbaik = j; geser = g; } }
  for (let i = 0; i < L; i++) eY += (y[POS + geser + i] || 0) ** 2;
  if (2 * terbaik < .6 * Math.sqrt(eS * eY)) return -1;
  const hilang = e.bingkai.length * 1024 - n;                            // decoder yang membuang priming sendiri
  return Math.max(0, geser + (hilang > 0 ? hilang : 0));
}
async function pilihLaju(kodek, sr, nch, minta) {
  for (const b of new Set([minta || lajuBawaan(nch), lajuBawaan(nch), 128000, 96000])) { const p = await priming(kodek, sr, nch, b); if (p >= 0) return { bitrate: b, P: p }; }
  return null;
}
async function bisaTulis(nch) {
  for (const k of ['aac', 'opus']) if (await pilihLaju(k, 48000, Math.min(nch || 1, 2))) return k;
  return null;
}

/* ---------- wav: dibaca sepotong-sepotong ---------- */
async function bukaWav(b) {
  const h = await baca(b, 0, 4096), d = dv(h); let p = 12, f = null;
  if (teks4(h, 0) !== 'RIFF') gagal('bukan WAV');
  while (p + 8 <= h.length) {
    const t = teks4(h, p), n = d.getUint32(p + 4, true);
    if (t === 'fmt ') f = { nch: d.getUint16(p + 10, true), sr: d.getUint32(p + 12, true), bit: d.getUint16(p + 22, true) };
    if (t === 'data') { if (!f || f.bit !== 16 || f.nch > 2 || !f.nch) break; f.p = p + 8; f.n = Math.floor(Math.min(n, b.size - f.p) / 2 / f.nch); return f; }
    p += 8 + n + (n & 1);
  }
  gagal('WAV harus 16-bit mono/stereo');
}
const SIR = 24, FIR = Float32Array.from({ length: SIR }, (_, k) => { const x = k + .5; return Math.sin(Math.PI * x) / (Math.PI * x) * (.5 + .5 * Math.cos(Math.PI * x / SIR)); });
async function ambilWav(b, f, a, z) {                                     // sampel [a, z) per kanal, di luar isi = 0
  const o = Array.from({ length: f.nch }, () => new Float32Array(z - a)), i0 = Math.max(0, a), i1 = Math.min(f.n, z);
  if (i1 > i0) { const u = await baca(b, f.p + i0 * 2 * f.nch, f.p + i1 * 2 * f.nch), d = dv(u); for (let i = i0, q = 0; i < i1; i++) for (let c = 0; c < f.nch; c++, q += 2) o[c][i - a] = d.getInt16(q, true) / 32768; }
  return o;
}
async function ambil48(b, f, a, n, kali) {                                // kali = 1 (apa adanya) atau 2 (24 -> 48 kHz)
  if (kali === 1) return ambilWav(b, f, a, a + n);
  const s0 = Math.floor(a / 2) - SIR, x = await ambilWav(b, f, s0, Math.floor((a + n) / 2) + SIR + 2);
  return x.map(k => { const y = new Float32Array(n); for (let i = 0; i < n; i++) { const j = a + i, m = Math.floor(j / 2) - s0; if (j & 1) { let v = 0; for (let q = 0; q < SIR; q++) v += FIR[q] * (k[m - q] + k[m + 1 + q]); y[i] = v; } else y[i] = k[m]; } return y; });
}

/* ---------- tulis kotak ---------- */
const b8 = (...x) => x, b16 = (...x) => x.flatMap(v => [v >> 8 & 255, v & 255]), b32 = (...x) => x.flatMap(v => [v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255]);
const huruf = s => [...s].map(c => c.charCodeAt(0));
function kotak(t, ...isi) {
  let n = 8; for (const x of isi) n += x.length;
  const o = new Uint8Array(n); o.set(b32(n)); o.set(huruf(t), 4); n = 8; for (const x of isi) { o.set(x, n); n += x.length; } return o;
}
const tabel = (n, per, f) => { const o = new Uint8Array(n * per), d = dv(o); for (let i = 0; i < n; i++) f(d, i * per, i); return o; };
const letak = (off, besar) => kotak(besar ? 'co64' : 'stco', b32(0, off.length), tabel(off.length, besar ? 8 : 4, (d, p, i) => { if (besar) { d.setUint32(p, Math.floor(off[i] / U32)); p += 4; } d.setUint32(p, off[i] % U32); }));
/* salin pohon kotak apa adanya; hanya jalur yang ada di `ganti` yang diubah (fungsi -> kotak baru / null = buang) */
function ubah(u, ganti) {
  const t = teks4(u, 4);
  return kotak(t, ...anak(u).map(k => { const g = ganti[k.t]; return !g ? k.u : typeof g === 'function' ? g(k.u) : ubah(k.u, g); }).filter(Boolean));
}
function trekSuara(s, off, besar) {
  const { kodek, nch, sr, desk, bitrate, bingkai, perC, delta, P, id, durFilm, qt, bahasa } = s, n = bingkai.length, tot = delta.reduce((a, b) => a + b, 0);
  let khusus;
  if (kodek === 'aac') {
    const dsi = [5, desk.length, ...desk], dcd = [4, 13 + dsi.length, 0x40, 0x15, 0, 0x18, 0, ...b32(bitrate, bitrate), ...dsi];
    const esds = kotak('esds', b32(0), [3, 3 + dcd.length + 3, ...b16(0), 0, ...dcd, 6, 1, 2]);
    khusus = qt ? [b32(1024, 0, 0, 2), kotak('wave', kotak('frma', huruf('mp4a')), kotak('mp4a', b32(0)), esds, b32(8, 0))] : [esds];   // gaya QuickTime v1 untuk .mov
  } else khusus = [kotak('dOps', [0, nch], b16(P), b32(48000), b16(0), [0])];
  const v1 = qt && kodek === 'aac';
  const entri = kotak(kodek === 'aac' ? 'mp4a' : 'Opus', b16(0, 0, 0, 1), b16(v1 ? 1 : 0, 0, 0, 0, nch, 16, v1 ? 0xfffe : 0, 0), b32(sr * 65536), ...khusus);
  const stts = []; for (const d of delta) { const a = stts[stts.length - 1]; if (a && a[1] === d) a[0]++; else stts.push([1, d]); }
  const sisa = n % perC, penuh = Math.floor(n / perC), sc = []; if (penuh) sc.push([1, perC]); if (sisa) sc.push([penuh + 1, sisa]);
  const mat = b32(65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000);
  return kotak('trak',
    kotak('tkhd', b32(3, 0, 0, id, 0, durFilm, 0, 0), b16(0, 0, 256, 0), mat, b32(0, 0)),
    kotak('edts', kotak('elst', b32(0, 1, durFilm, P, 65536))),
    kotak('mdia',
      kotak('mdhd', b32(0, 0, 0, sr, tot), b16(bahasa, 0)),
      kotak('hdlr', b32(0), qt ? huruf('mhlr') : b32(0), huruf('soun'), b32(0, 0, 0), qt ? [12, ...huruf('SoundHandler')] : [...huruf('SoundHandler'), 0]),
      kotak('minf', kotak('smhd', b32(0, 0)), ...(qt ? [kotak('hdlr', b32(0), huruf('dhlrurl '), b32(0, 0, 0), [11, ...huruf('DataHandler')])] : []), kotak('dinf', kotak('dref', b32(0, 1), kotak('url ', b32(1)))),
        kotak('stbl', kotak('stsd', b32(0, 1), entri),
          kotak('stts', b32(0, stts.length), tabel(stts.length, 8, (d, p, i) => { d.setUint32(p, stts[i][0]); d.setUint32(p + 4, stts[i][1]); })),
          kotak('stsc', b32(0, sc.length), ...sc.map(x => b32(...x, 1))),
          kotak('stsz', b32(0, 0, n), tabel(n, 4, (d, p, i) => d.setUint32(p, bingkai[i]))),
          letak(off, besar),
          kotak('sgpd', b32(0x1000000), huruf('roll'), b32(2, 1), b16(kodek === 'aac' ? -1 : -4)), kotak('sbgp', b32(0), huruf('roll'), b32(1, n, 1))))));
}

async function gantiSuara(file, info, wav, opsi = {}) {
  const { sinyal, maju } = opsi, f = await bukaWav(wav), nch = f.nch, asal = info.audio; cekBatal(sinyal);
  let kodek = opsi.kodek || await bisaTulis(nch); if (!kodek) gagal('Peramban ini tidak bisa menulis suara ke video');
  const kali = f.sr === 24000 ? 2 : 1, sr = f.sr * kali;
  if (sr !== 48000 && !(kodek === 'aac' && sr === 44100)) gagal('Laju WAV tidak didukung: ' + f.sr);
  const pil = await pilihLaju(kodek, sr, nch, opsi.bitrate); if (!pil) gagal('Encoder ' + kodek + ' tidak tersedia');
  const { bitrate, P } = pil, awal = opsi.awal != null ? opsi.awal : asal ? asal.awal : 0, film = info.durasi, peta = asal && asal.peta;
  const mulai = asal ? asal.mulai : 0, selesai = Math.min(film, asal ? asal.selesai : film);
  /* waktu film untuk detik ke-x wav (mengikuti stempel waktu asli bila bergeser) */
  const kePeta = x => { if (!peta || x <= 0) return x; const i = Math.min(peta.w.length - 2, Math.floor(x / peta.spf)), r = x / peta.spf - i; return peta.w[i] + (r <= 1 ? r * (peta.w[i + 1] - peta.w[i]) : peta.w[i + 1] - peta.w[i] + (r - 1) * peta.spf); };
  const geser = Math.round(awal * sr), nWav = f.n * kali, akhir = Math.min(selesai, awal + kePeta(nWav / sr));
  if (!(akhir > 0)) gagal('Suara kosong');
  // aliran: hening s/d `mulai`, lalu isi wav, lalu ekor hening supaya isi terakhir keluar dari encoder
  const isiN = peta ? geser + nWav : Math.min(geser + nWav, Math.ceil(akhir * sr)), bisu = Math.round(mulai * sr);
  const e = await enkode(kodek, sr, nch, bitrate, isiN + P + BINGKAI[kodek] * 2, async (i, n) => {
    const k = await ambil48(wav, f, i - geser, n, kali); if (i < bisu) k.forEach(x => x.fill(0, 0, Math.min(n, bisu - i))); return k;
  }, maju && (x => maju(x * .97)), sinyal);
  if (kodek === 'aac' && !e.desk) gagal('Encoder tidak memberi konfigurasi');
  // waktu tiap bingkai
  const B = BINGKAI[kodek], perlu = Math.ceil((isiN + P) / B) + 1, bingkai = e.bingkai.slice(0, Math.max(1, perlu)), n = bingkai.length;
  let delta = new Array(n).fill(B);
  if (peta) { let lalu = 0; const w = i => Math.round(P + (awal + kePeta((i * B - P) / sr - awal)) * sr); for (let i = 0; i < n; i++) { const t = Math.max(lalu + 1, w(i + 1)); delta[i] = t - lalu; lalu = t; } }
  const perC = Math.max(kodek === 'aac' ? 24 : 25, Math.ceil(n / 1500)), nC = Math.ceil(n / perC), ukC = new Float64Array(nC); bingkai.forEach((z, i) => { ukC[Math.floor(i / perC)] += z; });
  const wC = []; { let t = -P; for (let i = 0; i < n; i++) { if (i % perC === 0) wC.push(t / sr); t += delta[i]; } }

  // susunan data baru: potongan gambar/lainnya sesuai urutan asli, suara baru diselipkan menurut waktu
  const tetap = info.trek.filter(t => t.jenis !== 'soun'), urut = [];
  tetap.forEach((t, k) => { for (let c = 0; c < t.off.length; c++) urut.push([t.off[c], k, c]); }); urut.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  /* Berkas gaya ffmpeg menyelang-seling per bingkai: ratusan ribu irisan Blob membekukan peramban. Maka:
     'iris'   = irisan murni (rekaman HP, umumnya 1 potongan per 0,5-1 detik);
     'salin'  = irisan kecil dirapatkan bertahap per 4 MB menjadi Blob (hanya bila total <= 384 MB);
     'gabung' = berkas sangat besar: sela kecil ikut terbawa, jadi byte suara lama tertinggal TANPA dirujuk (hasil.sisaSuaraLama = true). */
  let putus = 0, berat = 0; { let z = -1; for (const [o, k, c] of urut) { if (o !== z) putus++; z = o + tetap[k].pjg[c]; berat += tetap[k].pjg[c]; } }
  const cara = opsi._cara || (putus <= 3000 ? 'iris' : berat <= 402653184 ? 'salin' : 'gabung'); let sisa = false;
  const offBaru = tetap.map(t => new Float64Array(t.off.length)), offS = new Float64Array(nC), data = []; let pos = 0, cs = 0, ps = 0, s0 = -1, s1 = -1;
  const tutup = () => { if (s1 > s0) data.push([s0, s1]); s0 = s1 = -1; };
  const selip = () => { tutup(); let z = ps; offS[cs] = pos; z += ukC[cs++]; data.push(e.blob.slice(ps, z)); pos += z - ps; ps = z; };
  for (const [o, k, c] of urut) {
    const t = tetap[k], w = t.dts[t.awalC[c]] / t.ts;
    if (t.jenis === 'vide') while (cs < nC && wC[cs] <= w) selip();
    if (o !== s1) { if (cara === 'gabung' && s1 >= 0 && o > s1 && o - s1 < 262144) { pos += o - s1; sisa = true; } else { tutup(); s0 = o; } }
    offBaru[k][c] = pos; s1 = o + t.pjg[c]; pos += t.pjg[c];
  }
  while (cs < nC) selip(); tutup();
  const isiData = [];
  for (let i = 0; i < data.length;) {
    cekBatal(sinyal); const x = data[i];
    if (x instanceof Blob) { isiData.push(x); i++; continue; }
    if (cara !== 'salin') { isiData.push(file.slice(...x)); i++; continue; }
    let j = i, tot = 0; while (j < data.length && !(data[j] instanceof Blob) && data[j][0] >= x[0] && (j === i || data[j][1] - x[0] <= 4194304)) { tot += data[j][1] - data[j][0]; j++; }
    if (j === i + 1) isiData.push(file.slice(...x));
    else { const u = await baca(file, x[0], data[j - 1][1]), o = new Uint8Array(tot); let q = 0; for (let k = i; k < j; k++) { o.set(u.subarray(data[k][0] - x[0], data[k][1] - x[0]), q); q += data[k][1] - data[k][0]; } isiData.push(new Blob([o])); }
    i = j;
  }

  // moov baru
  const durFilm = Math.max(1, Math.round(akhir * info.mts)), idBuang = info.trek.filter(t => t.jenis === 'soun' && t !== info.utama).map(t => t.id);
  let id = info.utama ? info.utama.id : 0; if (!id) id = Math.max(0, ...info.trek.map(t => t.id)) + 1;
  const idAda = new Set([id, ...tetap.map(t => t.id)]);
  const tref = u => { const r = anak(u).map(k => { const d = dv(k.u), v = []; for (let p = 8; p + 4 <= k.u.length; p += 4) { const x = d.getUint32(p); if (!idBuang.includes(x) && idAda.has(x)) v.push(x); } return v.length ? kotak(k.t, b32(...v)) : null; }).filter(Boolean); return r.length ? kotak('tref', ...r) : null; };
  const durTrek = u => { const h = wajib(u, 'tkhd'), d = dv(h); return h[8] ? u64(d, 36) : d.getUint32(28); };
  const durasi = Math.max(durFilm, ...tetap.map(t => durTrek(t.u)).filter(x => x < 4294967295));
  const mvhd = u => { const o = u.slice(), d = dv(o); if (o[8]) { d.setUint32(32, Math.floor(durasi / U32)); d.setUint32(36, durasi % U32); } else d.setUint32(24, durasi); d.setUint32(o.length - 4, Math.max(d.getUint32(o.length - 4), id + 1)); return o; };
  const suara = { kodek, nch, sr, desk: e.desk, bitrate, bingkai, perC, delta, P, id, durFilm, qt: info.qt, bahasa: info.utama ? info.utama.bahasa : 0x55c4 };
  const susun = (dasar, besar) => {
    const g = a => Float64Array.from(a, x => x + dasar), baru = trekSuara(suara, g(offS), besar), bag = []; let k = 0, sudah = false;
    anak(info.moov).forEach(x => {
      if (x.t === 'mvhd') bag.push(mvhd(x.u));
      else if (x.t !== 'trak') { if (x.t !== 'free' && x.t !== 'skip') bag.push(x.u); }
      else if (info.trek[k].jenis === 'soun') { if (info.trek[k++] === info.utama) { bag.push(baru); sudah = true; } }
      else { const o = letak(g(offBaru[tetap.indexOf(info.trek[k++])]), besar); bag.push(ubah(x.u, { tref, mdia: { minf: { stbl: { stco: () => o, co64: () => o } } } })); }
    });
    if (!sudah) { let i = bag.length; while (i && teks4(bag[i - 1], 4) !== 'trak') i--; bag.splice(i || bag.length, 0, baru); }
    return kotak('moov', ...bag);
  };
  const ftyp = info.ftyp || new Uint8Array(0), pjgMoov = b => susun(0, b).length;
  let besar = false, h = 8, dasar = ftyp.length + pjgMoov(false) + 8;
  if (dasar + pos >= U32 - 16) { besar = true; h = 16; dasar = ftyp.length + pjgMoov(true) + 16; }
  const kepala = h === 8 ? [...b32(pos + 8), ...huruf('mdat')] : [...b32(1), ...huruf('mdat'), ...b32(Math.floor((pos + 16) / U32), (pos + 16) % U32)];
  const hasil = new Blob([ftyp, susun(dasar, besar), new Uint8Array(kepala), ...isiData, ...info.lain.map(([a, z]) => file.slice(a, z))], { type: info.qt ? 'video/quicktime' : 'video/mp4' });
  hasil.sisaSuaraLama = sisa;
  if (maju) maju(1);
  return hasil;
}

const VIDEO = { buka, ambilSuara, awalNyata, bisaTulis, gantiSuara, _priming: priming };
if (typeof module !== 'undefined' && module.exports) module.exports = VIDEO; else G.VIDEO = VIDEO;
})(typeof self !== 'undefined' ? self : globalThis);
