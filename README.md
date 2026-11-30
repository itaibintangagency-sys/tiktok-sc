# tiktok-sc

Database toko, produk, dan performa untuk tim data internal. Laporan order mentah
(MCN dan TAP) diunggah ke halaman web, diolah otomatis ke Supabase, dan ditampilkan
sebagai performa per toko. Skrip pengambilan data pelengkap dijalankan terjadwal oleh
n8n dan hasilnya langsung ke database.

Status: tahap perencanaan. Lihat [docs/PLAN.md](docs/PLAN.md).

## Struktur

```
web/                   halaman upload dan dashboard toko (Next.js)
supabase/migrations/   skema SQL bertahap
scrapers/tiktok/       skrip TikTok
scrapers/shopee/       skrip Shopee
n8n/                   ekspor workflow n8n (JSON)
docs/                  rencana dan dokumentasi
```

## Aturan penting

- Jangan commit cookie, token, `.env`, atau data mentah (`*.csv`, `*.xlsx`, folder `MCN/` dan `TAP/`).
  Semua itu sudah diblokir di `.gitignore`.
- Nilai rahasia hanya dibaca dari `.env` (lihat `.env.example` untuk daftar nama variabel).
- Hanya CSV mentah dari dashboard yang diterima. Jangan buka atau simpan ulang di Excel atau Sheets
  sebelum diunggah, karena ID panjang dan tanggal bisa rusak.
