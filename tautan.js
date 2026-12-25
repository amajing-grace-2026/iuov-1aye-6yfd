/* SATU-SATUNYA tempat mengisi link Form masukan (halaman utama dan panduan).
 * Isi dengan alamat lengkap, contoh: 'https://forms.gle/xxxx'. Selama kosong, tautan "Kirim masukan" disembunyikan. */
var LINK_MASUKAN = '';

(function () {
  if (!/^https:\/\/\S+$/.test(LINK_MASUKAN)) return;
  document.querySelectorAll('[data-masukan]').forEach(function (a) { a.href = LINK_MASUKAN; a.target = '_blank'; a.rel = 'noopener'; a.hidden = false; });
})();
