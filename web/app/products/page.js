"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import AuthGate from "../../components/AuthGate";
import RangeBar from "../../components/RangeBar";
import { getSupabase } from "../../lib/supabase";
import { useDataRange } from "../../lib/useRange";
import { bqQuery } from "../../lib/bq";
import { downloadCsv } from "../../lib/csv";
import { num, pct, rp } from "../../lib/format";

function ProductsInner() {
  const [source, setSource] = useState("TAP");
  const [useBq, setUseBq] = useState(false); // arsip BigQuery (riwayat lebih panjang)
  const r = useDataRange(source, useBq ? { bq: true } : { raw: true });
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!r.valid) { setRows([]); return; }
    let alive = true;
    (async () => {
      setLoading(true); setError("");
      const { data, error } = useBq
        ? await bqQuery({ kind: "products", source, from: r.from, to: r.to, limit: 300 })
        : await getSupabase().rpc("product_ranking", { p_source: source, p_from: r.from, p_to: r.to, p_shop_code: null, p_limit: 300 });
      if (!alive) return;
      setLoading(false);
      if (error) { setError(error.message.includes("timeout") ? "Terlalu lama. Pilih rentang tanggal yang lebih pendek." : error.message); setRows([]); return; }
      setRows(data || []);
    })();
    return () => { alive = false; };
  }, [source, r.from, r.to, r.valid, useBq]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? rows.filter((x) => `${x.product_name || ""} ${x.shop_name || ""} ${x.product_id}`.toLowerCase().includes(t)) : rows;
  }, [rows, q]);
  const total = rows.reduce((a, x) => a + Number(x.gmv), 0);

  return (
    <>
      <h1>Performa produk</h1>
      <RangeBar source={source} setSource={setSource} r={r} note={useBq ? "Riwayat penuh dari arsip BigQuery (maks 93 hari per tampilan)." : "Mode cepat: baris order mentah di database hanya 31 hari terakhir. Aktifkan arsip BigQuery untuk riwayat lebih panjang."}>
        <label><input type="checkbox" checked={useBq} onChange={(e) => setUseBq(e.target.checked)} /> Arsip BigQuery (riwayat panjang)</label>
        <label>Cari (nama produk/toko/ID)<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="mis. mukena" /></label>
        <button className="secondary" disabled={!shown.length} onClick={() => downloadCsv(`produk_${source}_${r.from}_${r.to}.csv`, [{ key: "product_id", label: "ID Produk" }, { key: "product_name", label: "Nama Produk" }, { key: "shop_code", label: "Kode Toko" }, { key: "shop_name", label: "Nama Toko" }, { key: "gmv", label: "GMV" }, { key: "gmv_settled", label: "GMV settle" }, { key: "order_count", label: "Order" }, { key: "quantity", label: "Jumlah" }], shown)}>Unduh CSV</button>
      </RangeBar>
      {error && <div className="card err">{error}</div>}
      {r.range && r.valid && (
        <>
          <p className="muted small">{num(shown.length)} produk ditampilkan dari {num(rows.length)} teratas (maks 300) · GMV teratas {rp(total)}</p>
          <div className="tablewrap">
            <table>
              <thead><tr><th>Produk</th><th>Toko</th><th>GMV</th><th>Settle</th><th>Order</th><th>Jumlah</th></tr></thead>
              <tbody>
                {shown.map((x) => (
                  <tr key={x.product_id + x.shop_code}>
                    <td style={{ maxWidth: 420, whiteSpace: "normal" }}>{x.product_name || "(nama belum ada)"}<div className="muted small">{x.product_id}</div></td>
                    <td><Link href={`/shop?code=${encodeURIComponent(x.shop_code)}&source=${source}&from=${r.from}&to=${r.to}`}>{x.shop_name || x.shop_code}</Link></td>
                    <td>{rp(x.gmv)}</td><td>{pct(x.gmv_settled, x.gmv)}</td><td>{num(x.order_count)}</td><td>{num(x.quantity)}</td>
                  </tr>
                ))}
                {!loading && shown.length === 0 && <tr><td colSpan={6} className="muted">Tidak ada data.</td></tr>}
              </tbody>
            </table>
          </div>
          {loading && <p className="muted small">Memuat...</p>}
        </>
      )}
    </>
  );
}

export default function ProductsPage() {
  return <AuthGate><ProductsInner /></AuthGate>;
}
