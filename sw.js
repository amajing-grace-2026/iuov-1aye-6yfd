// Service worker Amajing Pembersih Suara — "cache dulu" supaya aplikasi bisa dibuka offline.
// Naikkan nomor versi CACHE setiap kali ada file aplikasi yang diubah, supaya pengguna mendapat versi baru.
const CACHE = 'pembersih-suara-v1';
const FILES = ['./', './index.html', './app.css', './app.js', './dsp.js', './worker.js', './manifest.webmanifest',
  './lib/lame.min.js', './ikon/ikon.svg', './ikon/ikon-192.png', './ikon/ikon-512.png', './ikon/maskable-512.png',
  './lisensi/', './lisensi/teks/LGPL-3.0.txt', './lisensi/teks/GPL-3.0.txt', './lisensi/teks/lamejs-LICENSE.txt'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('pembersih-suara-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return; // link luar (Saweria, form) lewat langsung
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))
  );
});
