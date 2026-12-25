# Amajing Pembersih Suara (v2)

PWA untuk membersihkan noise di rekaman suara (kipas, hujan, ketikan, dengung listrik, dengkuran). Mesin AI berjalan di browser. File tidak di-upload.

## Cara pakai
1. Pilih file audio/video, atau rekam dari mikrofon. Dari video hanya suaranya yang diambil.
2. Tekan **Bersihkan suara**. Untuk rekaman panjang, coba 15 detik dulu.
3. Bandingkan **Asli / Hasil**, ganti jenis rekaman atau atur detail (hasil diperbarui tanpa mengulang AI).
4. Unduh WAV (16/24-bit) atau MP3 (128/192/320 kbps).

Pintasan: spasi = putar/jeda, A = ganti Asli/Hasil.

## Privasi dan offline
Tidak ada upload, akun, atau analytics. Mesin AI (23,5 MB) diunduh sekali dari situs ini saat pertama dipakai, lalu aplikasi bisa dipakai offline.

## Batasan
- AI dilatih untuk suara orang: musik dan nyanyian bisa hilang. Pakai mesin Klasik untuk itu.
- Suara orang lain di latar tidak dipisahkan. Dengkuran yang menumpuk di atas ucapan biasanya masih tersisa.
- 15–30 menit diproses mono; lebih dari 30 menit mono 24 kHz.

## Pembaruan versi
Naikkan `CACHE` di `sw.js` setiap ada berkas berubah. Ganti `CACHE_AI` (`mesin-ai.js`) dan `AI` (`sw.js`) hanya kalau isi folder `ai/` berubah.

## Lisensi
Kode aplikasi © Amajing Labs. DeepFilterNet3 (MIT/Apache-2.0), ONNX Runtime Web (MIT), lamejs (LGPL-3.0). Rincian: [lisensi/](lisensi/).

---
Dibuat oleh **Amajing Labs** · [Saweria](https://saweria.co/amajinglabs)
