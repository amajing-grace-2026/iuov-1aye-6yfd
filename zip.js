/* Amajing Pembersih Suara — pembuat ZIP tanpa kompresi (audio/video sudah padat, dikompresi lagi percuma).
 * Isi file tidak disalin ke memori: hanya dibaca per potongan untuk CRC-32, lalu Blob-nya disambung apa adanya. */
(function (root) {
  'use strict';
  var T = new Uint32Array(256), BATAS = 4294967295; // tanpa ZIP64
  for (var i = 0; i < 256; i++) { var c = i; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[i] = c >>> 0; }
  function crc(c, u) { for (var i = 0, n = u.length; i < n; i++) c = T[(c ^ u[i]) & 255] ^ (c >>> 8); return c; }
  // nama yang sama diberi nomor: "a.mp3", "a (2).mp3"
  function namaUnik(daftar) {
    var ada = {};
    return daftar.map(function (n) {
      n = n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_'); var m = /^(.*?)(\.[^.]*)?$/.exec(n), x = n, i = 2;
      while (ada[x.toLowerCase()]) x = m[1] + ' (' + i++ + ')' + (m[2] || ''); ada[x.toLowerCase()] = 1; return x;
    });
  }
  function ukuran(isi) { var te = new TextEncoder(), s = 22; namaUnik(isi.map(function (f) { return f.nama; })).forEach(function (n, i) { s += 76 + 2 * te.encode(n).length + isi[i].blob.size; }); return s; }
  // isi: [{nama, blob}]; galat 'BESAR' kalau lebih dari 4 GB
  async function buat(isi, maju, sinyal) {
    var total = ukuran(isi); if (total > BATAS || isi.length > 65535) throw new Error('BESAR');
    var te = new TextEncoder(), nama = namaUnik(isi.map(function (f) { return f.nama; })), d = new Date(), bagian = [], pusat = [], pos = 0, baca = 0, np = 0, L = 1 << 22;
    var jam = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, tgl = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
    for (var i = 0; i < isi.length; i++) {
      var b = isi[i].blob, c = 0xFFFFFFFF, nb = te.encode(nama[i]);
      for (var p = 0; p < b.size; p += L) {
        c = crc(c, new Uint8Array(await b.slice(p, p + L).arrayBuffer())); baca += Math.min(L, b.size - p); if (maju) maju(baca / total);
        if (sinyal && sinyal.aborted) throw new Error('BATAL');
      }
      c = (c ^ 0xFFFFFFFF) >>> 0;
      var h = new DataView(new ArrayBuffer(30)), q = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x04034b50, true); q.setUint32(0, 0x02014b50, true); q.setUint16(4, 20, true);
      [[h, 4], [q, 6]].forEach(function (x) { // bagian yang sama di kedua kepala
        var v = x[0], o = x[1]; v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 6, jam, true); v.setUint16(o + 8, tgl, true);
        v.setUint32(o + 10, c, true); v.setUint32(o + 14, b.size, true); v.setUint32(o + 18, b.size, true); v.setUint16(o + 22, nb.length, true);
      });
      q.setUint32(42, pos, true); bagian.push(h.buffer, nb, b); pusat.push(q.buffer, nb); np += 46 + nb.length; pos += 30 + nb.length + b.size;
    }
    var e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, isi.length, true); e.setUint16(10, isi.length, true); e.setUint32(12, np, true); e.setUint32(16, pos, true);
    return new Blob(bagian.concat(pusat, [e.buffer]), { type: 'application/zip' });
  }
  root.ZIP = { buat: buat, ukuran: ukuran, namaUnik: namaUnik, BATAS: BATAS };
})(self);
