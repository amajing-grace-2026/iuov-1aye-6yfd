# Amajing Pembersih Suara

Aplikasi web (PWA) untuk mengurangi noise di rekaman audio: desis, dengung listrik 50 Hz, kipas/AC, dan dengkuran berulang. Semua proses berjalan di browser.

## Cara pakai

1. Buka aplikasi, pilih atau seret file audio (MP3, WAV, M4A, OGG — selama browser bisa membukanya).
2. Pilih kekuatan (Ringan / Sedang / Kuat) dan sumber contoh noise: **Otomatis** (bagian paling senyap) atau **Pilih sendiri** di gambar gelombang.
3. Nyalakan opsi yang perlu: hilangkan dengung 50 Hz, kurangi dengkuran, ratakan volume.
4. Tekan **Bersihkan suara**, bandingkan **Asli / Hasil**, lalu unduh **WAV** atau **MP3**.

Rekaman lebih dari 12 menit diproses mono 22 kHz (12–30 menit) atau 16 kHz (di atas 30 menit) supaya memori HP cukup.

## Privasi

File tidak keluar dari perangkat. Tidak ada upload, tidak ada akun, tidak ada analytics. Setelah dibuka sekali, aplikasi bisa dipakai offline.

## Batasan

Pengurangan noise tidak bisa membuat rekaman benar-benar bersih. Noise yang stabil (desis, dengung, kipas) paling mudah dikurangi; suara lain yang berubah-ubah (orang bicara, musik) tidak bisa dipisahkan. Dengkuran biasanya hanya berkurang, tidak hilang total.

## Lisensi

Kode aplikasi © Amajing Labs. Encoder MP3 memakai **lamejs** (LGPL-3.0), disertakan tanpa perubahan sebagai file terpisah `lib/lame.min.js`. Rincian: [lisensi/](lisensi/).

---
Dibuat oleh **Amajing Labs** · [Saweria](https://saweria.co/amajinglabs)
