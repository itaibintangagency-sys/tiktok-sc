# Plan: Database Toko, Produk, dan Performa (TikTok dulu, Shopee menyusul)

Versi: 1 Des 2026. Status: perencanaan selesai, belum ada yang dibangun.

## 1. Tujuan

Satu database dan satu halaman web internal untuk tim data:

- Unggah laporan order mentah (CSV MCN dan TAP), lalu data diolah otomatis.
- Lihat **performa per toko** (toko = brand untuk sementara): penjualan, order, status settle, pendapatan, tren.
- Katalog produk dan toko, diperkaya data tambahan (kategori, rating toko, tipe toko, kota).
- Skrip scraping yang sudah ada dijalankan terjadwal oleh n8n, hasilnya langsung ke database, dan error dilaporkan lewat WhatsApp (WAHA).

Tolok ukur keberhasilan: waktu troubleshoot per bulan turun dari 1-3 hari menjadi kurang dari 1 jam, dan angka dashboard cocok dengan angka file asli.

## 2. Keputusan yang sudah dibuat

| Topik | Keputusan |
|---|---|
| Penyimpanan | Supabase, project `tiktoksc` (sudah aktif). 6 tabel lama kosong boleh dihapus, **tampilkan daftar dan minta konfirmasi dulu** |
| Cakupan awal | TikTok dulu. Shopee menyusul setelah ada contoh file |
| Prioritas | Toko (brand) dulu. Kreator ditunda |
| Pemakai | Tim data dan orang berperan khusus. Login dan peran wajib |
| Jadwal pakai | Awal bulan, tanggal 1-5 |
| Halaman | Web sederhana (upload + tabel). Alat dashboard lain dikonsultasikan nanti |
| Biaya | Boleh berbayar setelah trial |
| Skrip | Tetap dipakai dan diupgrade, hasil langsung ke database, dijalankan n8n |
| Notifikasi | n8n + WAHA (nomor khusus, pesan kecil ke internal) |
| Data lama | Simpan selama mungkin. Opsi: 3 bulan data mentah di Supabase, ringkasan bulanan selamanya, arsip BigQuery ditunda |
| Brand mapping | Menyusul, informasi dari tim. Sementara 1 toko = 1 brand, kunci `shop_code` |

## 3. Temuan audit data (12 CSV, hanya dibaca)

- Semua file bersih: tidak ada baris rusak, tidak ada kunci `Order ID + SKU ID` ganda dalam satu file.
- Tidak ada tumpang tindih tanggal antar periode.
- **MCN 8-10 Okt tidak ada.** File `1-10 Okt` hanya berisi 1-7 Okt. Perkiraan hilang: sekitar 100 ribu baris (perkiraan kasar).
- TAP baru mulai 19 Okt, tanpa celah setelahnya.
- **~93-96% baris TAP juga ada di MCN** (kunci `Order ID + SKU ID`). Jangan dijumlahkan.
- **Status settle berbeda 10% antara MCN dan TAP** untuk baris yang sama, dan polanya bukan soal waktu. Simpan status per sumber.
- MCN 8-22 Nov: dua kolom berganti nama menjadi `Commissions & rewards` (posisi 38 dan 42, sebelumnya creator earnings dan agency earnings). Dipetakan berdasarkan posisi. Ini inferensi dari besaran angka, perlu konfirmasi.
- Berkas `1-7 Nov (MCN).xlsx` rusak: ID jadi notasi ilmiah, tanggal jadi angka serial. **Hanya CSV mentah yang boleh dipakai.**
- `shop_code` stabil, nama toko berubah (42 kode punya lebih dari satu nama). Kunci = `shop_code`.
- Penjualan sangat terkonsentrasi (MCN 1-7 Nov): 126 toko = 80% GMV, 625 toko = 95%; 891 produk = 90%, 1.778 produk = 95%.

### Angka dasar untuk uji penerimaan
Angka dasar per periode (baris, order unik, GMV) disimpan di luar repo karena repo ini publik. Gunakan sebagai pembanding saat uji penerimaan.

## 4. Arsitektur

```
Dashboard TikTok --(unduh CSV mentah, manual)--> Halaman upload (web)
                                                   | parse di browser, kirim bertahap
                                                   v
Skrip Python --(dijalankan n8n)--> Supabase (Postgres): staging -> validasi -> upsert
   |                                    |
   | error / CAPTCHA / cookie mati      +--> ringkasan per toko per periode
   v                                    +--> Dashboard toko (login + peran)
 n8n --> WAHA --> WhatsApp
```

Prinsip:
- Jalur data inti = upload laporan resmi. Skrip hanya untuk data pelengkap (daftar campaign, kontak, kategori, rating, tipe toko).
- Uploader mengenali versi header (lama dan 8-22 Nov), memetakan berdasarkan posisi, dan **menolak** header tidak dikenal dengan pesan jelas.
- Seluruh ID dibaca sebagai teks.
- Tabel baru: RLS aktif sejak awal.

## 5. Model data (sketsa)

- `upload_batch`: file, sumber (MCN/TAP), versi header, periode, jumlah baris, total GMV, waktu upload, status.
- `order_line`: kunci unik (`source`, `order_id`, `sku_id`); `shop_code`, `product_id`, status (per sumber), GMV, komisi/earnings, waktu order; hanya kolom yang dipakai.
- `shop`: `shop_code`, nama terbaru, `brand_id` (kosong dulu), tipe toko, kota, rating.
- `shop_name_history`: riwayat nama per `shop_code`.
- `product`: `product_id`, nama, shop, kategori, harga, foto.
- `brand`: nama; dipetakan ke toko saat daftar tersedia.
- `shop_perf_period`: ringkasan per toko per minggu dan bulan.
- `user_role`: peran akses.
- Tabel rahasia (terpisah, akses admin dan skrip saja): `scraper_secret` (cookie), `scrape_run` (log jalan skrip).

Ukuran: ±1,2 juta baris per bulan (perkiraan). Simpan hanya kolom yang terpakai. Ukur setelah data nyata dimuat.

## 6. Fase kerja

**Fase 0: audit data. Selesai.**

**Fase 1: MVP (prioritas)**
1. Supabase: tampilkan daftar tabel lama yang dihapus, minta konfirmasi, buat skema baru dengan RLS.
2. Halaman upload (parse CSV bertahap di browser) + upsert + rekonsiliasi.
3. Muat 12 file, cocokkan dengan angka dasar di atas.
4. Dashboard toko: peringkat, detail, indikator periode tidak lengkap.
5. Login dan peran.

Kriteria selesai Fase 1:
- Upload satu minggu MCN dan TAP < 10 menit.
- Total GMV, jumlah baris, dan jumlah order unik di database sama dengan angka dasar.
- Upload ulang file yang sama tidak menggandakan data.
- Header tak dikenal ditolak dengan pesan jelas.
- Pengguna tanpa peran tidak bisa membaca data.

**Fase 2: katalog dari order + pelengkap seperlunya**
- Katalog produk dan toko dari laporan order (tanpa scraping).
- Pelengkap (kategori, rating toko, tipe toko, kota) hanya untuk produk dan toko berpenjualan teratas (±95% GMV), lalu hanya yang baru.
- Percobaan kecil: tebak kategori dari nama produk, bandingkan dengan kategori hasil scraping untuk mengukur akurasi.

**Fase 3: upgrade skrip + n8n**
- Pengaturan terpusat (.env, tidak ada cookie di kode), pengecekan cookie di awal.
- TikTok `INPUT_1` dan `CONTACT`: retry, checkpoint, error jelas.
- Gabungkan pengambilan halaman yang sama (TikTok INPUT_2 dan DOWNLOAD; Shopee INPUT_2 dan DOWNLOAD). Foto dari URL yang sudah dikembalikan API.
- Hasil langsung ke Supabase.
- Penyeragaman kolom dan skala komisi Shopee dan TikTok.
- Pengecekan respons (struktur, kolom wajib, tidak kosong) + tes harian satu produk.
- n8n: jadwal tanggal 1-5, notifikasi WAHA, formulir pembaruan cookie di web.
- Keputusan sebelum fase ini: di mana skrip Python dijalankan (PC Windows selalu menyala, VPS, atau Sumopod bila mengizinkan Python dan Playwright; belum dicek).

**Fase 4: Shopee.** Setelah ada contoh CSV Shopee dan keluaran skrip.

**Fase 5: nanti.** Brand mapping, halaman kreator, arsip BigQuery (bila perlu).

## 7. Yang tidak dikerjakan

- Tidak membuat atau memakai cara menyelesaikan atau melewati CAPTCHA (agent, repo, atau layanan solver).
- Tidak menambah teknik penyamaran baru pada skrip.
- Pada CAPTCHA: deteksi, berhenti rapi, simpan progres, notifikasi WhatsApp, lalu lanjut setelah cookie baru dimasukkan manual.

## 8. Risiko dan mitigasi

| Risiko | Mitigasi |
|---|---|
| Format laporan berubah (sudah terjadi di 8-22 Nov) | Versi header, tolak header tak dikenal, notifikasi |
| Endpoint internal berubah | Satu modul per endpoint, tes harian, jalur cadangan upload manual |
| Cookie kedaluwarsa / CAPTCHA | Cek di awal, jeda dan lanjut, notifikasi, laju lebih pelan |
| Akun platform dibatasi | Utamakan upload laporan resmi, kurangi permintaan, ajukan API resmi atau akses terpercaya ke account manager |
| Data pribadi (email, WA seller) | Tidak masuk MVP; saat masuk, tabel terpisah dengan RLS ketat |
| Storage Supabase | Simpan kolom perlu saja, ukur nyata, paket Pro bila perlu |
| File besar (200 MB) | Parse bertahap di browser, uji dengan file asli |

## 9. Pertanyaan terbuka

1. Bisakah MCN 8-10 Okt diunduh ulang?
2. Apakah TAP memang baru dimulai 19 Okt?
3. Seberapa sering laporan lama diunduh ulang (untuk memperbarui status settle)?
4. Arti pasti dua kolom `Commissions & rewards` di MCN 8-22 Nov.
5. Daftar pemetaan brand dari tim.
6. Contoh CSV Shopee (untuk Fase 4).
7. Tenggat tepatnya.
8. Tempat menjalankan skrip Python (Fase 3).
9. Hasil permintaan ke account manager (API resmi, feed data, akses terpercaya).

## 10. Saran struktur repo

```
/web                  halaman upload + dashboard
/supabase/migrations  skema SQL bertahap
/scrapers/tiktok      skrip TikTok (diupgrade)
/scrapers/shopee      skrip Shopee (diupgrade)
/n8n                  ekspor workflow (JSON)
/docs                 PLAN.md, kamus data, hasil audit
.env.example          nama variabel saja, tanpa nilai
.gitignore
```

Wajib masuk `.gitignore`: `.env`, semua cookie, `*.csv`, `*.xlsx`, folder `MCN/`, `TAP/`, hasil scraping, dan `debug_html/`.

PERINGATAN: skrip lama memuat cookie sesi login yang masih utuh. **Jangan di-commit ke repo.** Ganti cookie dengan pembacaan dari `.env` sebelum skrip masuk repo, dan anggap cookie yang pernah tertulis sebagai sudah terpapar (logout atau ganti sesi).

