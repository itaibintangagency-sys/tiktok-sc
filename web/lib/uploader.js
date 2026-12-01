"use client";
import Papa from "papaparse";
import { getSupabase } from "./supabase";
import { detectVersion, mapRow } from "./mapRow";

const CHUNK_ROWS = 2000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Panggil RPC dan ulangi bila database membatalkan karena batas waktu. Pembatalan karena timeout
 * membatalkan transaksinya juga, jadi mengulang aman (tidak menggandakan data atau hitungan).
 * Kesalahan lain (jaringan, izin, data) tidak diulang.
 */
async function rpcRetry(sb, fn, args, tries = 5) {
  let last;
  for (let i = 0; i < tries; i++) {
    let res;
    try {
      res = await sb.rpc(fn, args);
    } catch (e) {
      // Gangguan jaringan (mis. "Failed to fetch"): ulangi. Bila server sempat menyimpan sebelum koneksi putus,
      // angka rekonsiliasi saat penutupan batch akan menolak, jadi tidak ada data salah yang lolos diam-diam.
      res = { error: { message: `network: ${e?.message || e}` } };
    }
    if (!res.error) return res;
    last = res;
    if (!/statement timeout|network|failed to fetch|fetch failed|load failed/i.test(res.error.message || "")) return res;
    await sleep(2000 * (i + 1));
  }
  return last;
}

/** Apakah penyimpanan BigQuery sudah dikonfigurasi di server? */
async function bqAvailable() {
  try {
    const r = await fetch("/api/bq-load");
    return r.ok && (await r.json()).enabled === true;
  } catch {
    return false;
  }
}

function readHeader(file) {
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      preview: 1,
      skipEmptyLines: true,
      complete: (r) => resolve(r.data[0] || []),
      error: reject,
    });
  });
}

function iso(d) {
  return d.toISOString().slice(0, 10);
}

function* daySlices(from, to) {
  let d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end) {
    // 3 hari per panggilan agar tiap panggilan tetap di bawah batas waktu 8 detik.
    const e = new Date(Math.min(d.getTime() + 2 * 86400000, end.getTime()));
    yield [iso(d), iso(e)];
    d = new Date(e.getTime() + 86400000);
  }
}

/** Hitung ulang ringkasan harian untuk satu sumber dan rentang tanggal (3 hari per panggilan). */
export async function recomputeSummary(source, from, to, onProgress) {
  const sb = getSupabase();
  for (const [a, b] of daySlices(from, to)) {
    onProgress?.(`Menghitung ${a} s.d. ${b}...`);
    let { error } = await rpcRetry(sb, "refresh_shop_perf_daily", { p_source: source, p_from: a, p_to: b });
    if (error && a !== b) {
      // Cadangan: hitung per hari bila potongan 3 hari terlalu berat.
      for (let d = a; d <= b; d = new Date(new Date(`${d}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10)) {
        onProgress?.(`Menghitung ${d}...`);
        ({ error } = await rpcRetry(sb, "refresh_shop_perf_daily", { p_source: source, p_from: d, p_to: d }));
        if (error) break;
      }
    }
    if (error) throw new Error(error.message);
  }
}

/**
 * Unggah satu file CSV mentah MCN/TAP.
 * Alur: cek header -> buat batch -> kirim baris bertahap -> tutup batch (rekonsiliasi) -> hitung ringkasan harian.
 */
export async function runUpload(file, onProgress) {
  const sb = getSupabase();
  const { data: ud } = await sb.auth.getUser();
  const uid = ud?.user?.id;
  if (!uid) throw new Error("Sesi login tidak ditemukan. Silakan login ulang.");

  onProgress({ stage: "Memeriksa format kolom...", percent: 0 });
  const header = await readHeader(file);
  const det = detectVersion(header);
  if (det.error) throw new Error(det.error);
  const { version, source } = det;

  const { data: batch, error: e1 } = await sb
    .from("upload_batch")
    .insert({ source, file_name: file.name, file_size: file.size, header_version: version, uploaded_by: uid })
    .select("id")
    .single();
  if (e1) throw new Error(`Gagal membuat batch: ${e1.message}`);
  const batchId = batch.id;

  let lineNo = 0;
  let rowCount = 0;
  let gmv = 0;
  let sent = 0;
  let buffer = [];
  const orders = new Set();

  // Salinan baris mentah ke BigQuery (arsip jangka panjang). Kegagalan di sini TIDAK menggagalkan unggahan
  // ke database; hanya dicatat sebagai peringatan dan pengiriman ke BigQuery dihentikan untuk file ini.
  let bqOn = await bqAvailable();
  let bqError = null;
  let bqRows = 0;
  const bqCleared = new Set();
  const sendBq = async (part) => {
    if (!bqOn) return;
    try {
      const clear = [...new Set(part.map((r) => String(r.time_created).slice(0, 10)))].filter((d) => !bqCleared.has(d));
      const { data: s } = await sb.auth.getSession();
      const res = await fetch("/api/bq-load", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${s.session?.access_token}` },
        body: JSON.stringify({ source, clear, rows: part }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      clear.forEach((d) => bqCleared.add(d));
      bqRows += part.length;
    } catch (e) {
      bqOn = false;
      bqError = String(e.message || e);
    }
  };

  const sendPart = async (part) => {
    const { error } = await rpcRetry(sb, "ingest_order_chunk", { p_batch: batchId, p_rows: part });
    if (error) throw new Error(`Gagal menyimpan baris: ${error.message}`);
    sent += part.length;
    await sendBq(part);
  };

  try {
    await new Promise((resolve, reject) => {
      // PENTING: parser.abort() memanggil complete() lebih dulu. Tanpa penanda ini, error di tengah file
      // tertelan (promise terselesaikan "berhasil") dan file yang terpotong dianggap selesai.
      let fatal = null;
      Papa.parse(file, {
        skipEmptyLines: true,
        chunkSize: 4 * 1024 * 1024,
        chunk: async (results, parser) => {
          parser.pause();
          try {
            for (const row of results.data) {
              lineNo++;
              if (lineNo === 1) continue; // header
              if (row.length !== header.length) {
                throw new Error(`Baris ${lineNo}: jumlah kolom ${row.length}, seharusnya ${header.length}`);
              }
              const m = mapRow(row, version, lineNo);
              gmv += Number(m.commission_gmv);
              orders.add(m.order_id);
              rowCount++;
              buffer.push(m);
              if (buffer.length >= CHUNK_ROWS) {
                await sendPart(buffer);
                buffer = [];
              }
            }
            onProgress({
              stage: `Mengunggah ${source} (${version})`,
              percent: Math.min(99, Math.round((results.meta.cursor / file.size) * 100)),
              rows: rowCount,
              sent,
            });
            parser.resume();
          } catch (err) {
            fatal = err;
            parser.abort();
            reject(err);
          }
        },
        complete: (res) => {
          if (fatal) return reject(fatal);
          if (res?.meta?.aborted) return reject(new Error("Pembacaan file dihentikan sebelum selesai."));
          resolve();
        },
        error: (err) => reject(err),
      });
    });

    if (buffer.length) {
      await sendPart(buffer);
      buffer = [];
    }
    if (rowCount === 0) throw new Error("File tidak berisi baris data.");

    onProgress({ stage: "Mencocokkan dengan angka dari file...", percent: 99, rows: rowCount, sent });
    const { error: eu } = await sb
      .from("upload_batch")
      .update({ client_row_count: rowCount, client_gmv: gmv, client_order_count: orders.size })
      .eq("id", batchId);
    if (eu) throw new Error(`Gagal mencatat angka file: ${eu.message}`);

    const { data: fin, error: ef } = await rpcRetry(sb, "finalize_upload", { p_batch: batchId });
    if (ef) throw new Error(`Gagal menutup batch: ${ef.message}`);

    let refreshed = 0;
    let refreshWarning = null;
    if (fin.ok && fin.period_start && fin.period_end) {
      try {
        await recomputeSummary(source, fin.period_start, fin.period_end, (m) =>
          onProgress({ stage: `Ringkasan harian: ${m}`, percent: 99, rows: rowCount, sent }));
        refreshed = 1;
      } catch (er) {
        // Data sudah tersimpan dan cocok; hanya ringkasan harian yang belum lengkap. Batch tidak ditandai gagal.
        refreshWarning = `Data tersimpan dan cocok, tetapi ringkasan harian belum lengkap (${String(er.message || er)}). Pakai tombol "Hitung ulang ringkasan" di riwayat.`;
        await sb.from("upload_batch").update({ error: refreshWarning }).eq("id", batchId);
      }
    }
    // Pembersihan: simpan baris order mentah 31 hari terakhir saja (ringkasan harian tidak disentuh).
    let purged = 0;
    if (fin.ok) {
      try {
        for (let i = 0; i < 40; i++) {
          onProgress({ stage: "Membersihkan baris order lama (di luar 31 hari)...", percent: 99, rows: rowCount, sent });
          const { data: pg, error: ep } = await rpcRetry(sb, "purge_order_lines", { p_keep_days: 31, p_batch_days: 3 });
          if (ep) throw new Error(ep.message);
          purged += pg.dihapus || 0;
          if (pg.selesai) break;
        }
      } catch (ep) {
        refreshWarning = (refreshWarning ? refreshWarning + " " : "") + `Pembersihan baris lama gagal (${String(ep.message || ep)}); ukuran database belum dikurangi.`;
      }
    }
    if (bqError) {
      refreshWarning = (refreshWarning ? refreshWarning + " " : "") + `Salinan ke BigQuery gagal (${bqError}); data tetap aman di database. Unggah ulang file ini untuk mencoba lagi.`;
    }
    onProgress({ stage: "Selesai", percent: 100, rows: rowCount, sent });
    return { ...fin, bq_rows: bqRows, purged, source, version, file_name: file.name, client_row_count: rowCount, client_gmv: gmv, refreshed, refresh_warning: refreshWarning };
  } catch (err) {
    // Tandai batch gagal agar tidak menggantung sebagai 'uploading'.
    await sb.from("upload_batch").update({ status: "failed", error: String(err.message || err), finished_at: new Date().toISOString() }).eq("id", batchId);
    throw err;
  }
}
