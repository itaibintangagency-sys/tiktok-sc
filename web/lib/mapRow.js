import { HEADERS } from "./headers.js";

// Posisi kolom (mulai 0) per versi header. Pemetaan berdasarkan POSISI karena MCN 8-22 Nov
// memakai nama 'Commissions & rewards' untuk dua kolom berbeda.
// Hanya kolom yang disimpan di database yang dikirim (tabel order_line dirampingkan untuk paket gratis).
const MCN_COLS = {
  order_id: 0, sku_id: 1, product_id: 2, product_name: 3, price: 4, quantity: 5, refunded: 6,
  creator_username: 7, shop_name: 9, shop_code: 10, order_type: 12, settlement_status: 13,
  content_type: 14, commission_gmv: 23, creator_earnings: 37, agency_earnings: 41, time_created: 43,
};

const TAP_COLS = {
  order_id: 0, sku_id: 1, creator_username: 2, product_id: 3, product_name: 4, price: 5,
  quantity: 6, refunded: 7, shop_name: 8, shop_code: 9, order_type: 11, settlement_status: 12,
  content_type: 13, commission_gmv: 17, time_created: 42,
};

export const SPECS = {
  MCN_V1: { source: "MCN", cols: MCN_COLS },
  MCN_V2: { source: "MCN", cols: MCN_COLS },
  TAP_V1: { source: "TAP", cols: TAP_COLS },
};

const NUMERIC = ["price", "quantity", "commission_gmv", "creator_earnings", "agency_earnings"];
const NUM_RE = /^-?\d+(\.\d+)?$/;
const TIME_RE = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/;
/** Cocokkan header file dengan versi yang dikenal. Mengembalikan {version} atau {error}. */
export function detectVersion(header) {
  const h = header.map((x) => String(x ?? "").replace(/^﻿/, "").trim());
  for (const [version, expected] of Object.entries(HEADERS)) {
    if (h.length === expected.length && h.every((x, i) => x === expected[i])) {
      return { version, source: SPECS[version].source };
    }
  }
  // Cari versi terdekat untuk pesan yang berguna.
  let best = null;
  for (const [version, expected] of Object.entries(HEADERS)) {
    const diffs = [];
    const n = Math.max(h.length, expected.length);
    for (let i = 0; i < n; i++) {
      if (h[i] !== expected[i]) diffs.push(`kolom ${i + 1}: ada "${h[i] ?? "(kosong)"}", seharusnya "${expected[i] ?? "(tidak ada)"}"`);
    }
    if (!best || diffs.length < best.diffs.length) best = { version, diffs };
  }
  const shown = best.diffs.slice(0, 6).join("; ");
  const more = best.diffs.length > 6 ? ` (+${best.diffs.length - 6} perbedaan lain)` : "";
  return {
    error: `Format kolom tidak dikenal (${h.length} kolom). Paling mirip ${best.version} dengan ${best.diffs.length} perbedaan: ${shown}${more}. Unggahan dihentikan supaya data tidak salah masuk.`,
  };
}

function toIsoTime(s) {
  const m = TIME_RE.exec(s);
  if (!m) return undefined;
  return `${m[3]}-${m[2]}-${m[1]} ${m[4]}:${m[5]}:${m[6]}`;
}

/** Ubah satu baris CSV (array) menjadi objek untuk ingest. Melempar Error bila baris tidak valid. */
export function mapRow(row, version, lineNo) {
  const spec = SPECS[version];
  const o = {};
  for (const [name, idx] of Object.entries(spec.cols)) {
    const raw = row[idx];
    const v = raw === undefined || raw === null ? "" : String(raw).trim();
    o[name] = v === "" ? null : v;
  }
  for (const k of ["order_id", "sku_id", "product_id", "shop_code", "settlement_status", "time_created"]) {
    if (!o[k]) throw new Error(`Baris ${lineNo}: kolom wajib '${k}' kosong`);
  }
  for (const k of NUMERIC) {
    if (o[k] === undefined) { o[k] = null; continue; } // kolom tidak ada di sumber ini
    if (o[k] !== null && !NUM_RE.test(o[k])) throw new Error(`Baris ${lineNo}: nilai '${k}' bukan angka (${o[k]})`);
  }
  const tc = toIsoTime(o.time_created);
  if (!tc) throw new Error(`Baris ${lineNo}: format waktu tidak dikenal (${o.time_created})`);
  o.time_created = tc;
  if (o.commission_gmv === null) o.commission_gmv = "0";
  return o;
}
