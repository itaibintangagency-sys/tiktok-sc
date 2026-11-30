// Uji parser tanpa jaringan: baca CSV mentah di folder, deteksi versi header, petakan semua baris,
// lalu cetak jumlah baris, order unik, dan total GMV per file untuk dibandingkan dengan angka audit.
// Pakai: node scripts/check-files.mjs <folder-berisi-MCN-dan-TAP>
import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { detectVersion, mapRow } from "../lib/mapRow.js";

const root = process.argv[2];
if (!root) { console.error("Berikan folder yang berisi MCN/ dan TAP/"); process.exit(1); }

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.toLowerCase().endsWith(".csv")) yield p;
  }
}

function parseFile(p) {
  return new Promise((resolve, reject) => {
    let header = null, version = null, line = 0, rows = 0, gmv = 0;
    const orders = new Set(), keys = new Set();
    let dup = 0, failed = null;
    Papa.parse(fs.createReadStream(p, { encoding: "utf8" }), {
      skipEmptyLines: true,
      step: (res, parser) => {
        line++;
        const row = res.data;
        if (line === 1) {
          header = row;
          const det = detectVersion(row);
          if (det.error) { failed = det.error; parser.abort(); return; }
          version = det.version;
          return;
        }
        if (row.length !== header.length) { failed = `baris ${line}: ${row.length} kolom`; parser.abort(); return; }
        try {
          const m = mapRow(row, version, line);
          rows++; gmv += Number(m.commission_gmv); orders.add(m.order_id);
          const k = m.order_id + "|" + m.sku_id;
          if (keys.has(k)) dup++; else keys.add(k);
        } catch (e) { failed = e.message; parser.abort(); }
      },
      complete: () => resolve({ version, rows, orders: orders.size, gmv, dup, failed }),
      error: reject,
    });
  });
}

for (const p of [...walk(root)].sort()) {
  const t0 = Date.now();
  const r = await parseFile(p);
  const name = path.relative(root, p);
  console.log(`${name} | ${r.version} | baris=${r.rows} order=${r.orders} gmv=${r.gmv} dupKey=${r.dup}${r.failed ? " | GAGAL: " + r.failed : ""} | ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
