// Service worker Amajing Pembersih Suara — "cache dulu" supaya aplikasi bisa dibuka offline.
// Naikkan CACHE setiap kali ada berkas aplikasi yang berubah. Berkas mesin AI disimpan terpisah (AI) dan tidak ikut terhapus.
const CACHE = 'pembersih-suara-v2', AWALAN = 'pembersih-suara-', AI = 'amajing-ai-dfn3-v1', TITIPAN = 'amajing-titipan-pembersih-suara';
// worker.js hanya untuk halaman v1 yang masih terbuka saat pergantian; v2 memakai nama berkas baru supaya tidak tercampur.
const FILES = ['./', './index.html', './gaya.css', './aplikasi.js', './tautan.js', './pemutar.js', './dsp.js', './mesin-ai.js', './mesin-akhir.js', './zip.js', './video.js', './panduan/',
  './pekerja-utama.js', './pekerja-ai.js', './worker.js', './manifest.webmanifest', './lib/lame.min.js',
  './ikon/ikon.svg', './ikon/ikon-192.png', './ikon/ikon-512.png', './ikon/maskable-512.png',
  './lisensi/', './lisensi/teks/LGPL-3.0.txt', './lisensi/teks/GPL-3.0.txt', './lisensi/teks/lamejs-LICENSE.txt',
  './lisensi/teks/DeepFilterNet-MIT.txt', './lisensi/teks/DeepFilterNet-APACHE-2.0.txt', './lisensi/teks/onnxruntime-MIT.txt'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))); // lewati cache HTTP supaya tidak dapat berkas lama
    // v1 tidak punya tombol "Muat ulang", jadi v2 langsung mengambil alih. Versi berikutnya menunggu persetujuan pengguna.
    if ((await caches.keys()).includes(AWALAN + 'v1')) await self.skipWaiting();
  })());
});
self.addEventListener('message', e => { if (e.data === 'pakai-baru') self.skipWaiting(); });

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // hanya cache milik aplikasi ini; origin github.io dipakai bersama aplikasi lain
    for (const k of await caches.keys()) if (k.startsWith(AWALAN) && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method === 'POST' && url.origin === location.origin && url.pathname === new URL('terima', self.registration.scope).pathname) { e.respondWith(terima(req)); return; }
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const lingkup = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(lingkup)) return;
  if (url.pathname.startsWith(lingkup + 'ai/')) { // diunduh & disimpan oleh aplikasi (dengan progres), di sini hanya dilayani
    e.respondWith(caches.open(AI).then(c => c.match(url.href)).then(r => r || fetch(req)));
    return;
  }
  e.respondWith((async () => {
    const c = await caches.open(CACHE), hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try { return await fetch(req); } catch (x) { return req.mode === 'navigate' ? (await c.match('./index.html')) || Response.error() : Response.error(); }
  })());
});

// "Bagikan ke" dari aplikasi lain (share_target): file dititipkan sebentar di cache sendiri, lalu halaman mengambil dan menghapusnya.
async function terima(req) {
  try {
    const daftar = (await req.formData()).getAll('berkas').filter(f => f && typeof f !== 'string' && f.size);
    if (!daftar.length) throw 0;
    await caches.delete(TITIPAN);
    const c = await caches.open(TITIPAN);
    for (let i = 0; i < daftar.length; i++) {
      const f = daftar[i];
      await c.put(new URL('titipan/' + i, self.registration.scope).href, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Nama': encodeURIComponent(f.name || 'kiriman') } }));
    }
    return Response.redirect('./?bagikan=1', 303);
  } catch (x) { await caches.delete(TITIPAN); return Response.redirect('./?bagikan=gagal', 303); }
}
