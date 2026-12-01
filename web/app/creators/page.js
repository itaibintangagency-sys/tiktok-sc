"use client";
import { useEffect, useMemo, useState } from "react";
import AuthGate from "../../components/AuthGate";
import RangeBar from "../../components/RangeBar";
import { getSupabase } from "../../lib/supabase";
import { useDataRange } from "../../lib/useRange";
import { bqQuery } from "../../lib/bq";
import { downloadCsv } from "../../lib/csv";
import { num, pct, rp } from "../../lib/format";

function CreatorsInner() {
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
        ? await bqQuery({ kind: "creators", source, from: r.from, to: r.to, limit: 300 })
        : await getSupabase().rpc("creator_ranking", { p_source: source, p_from: r.from, p_to: r.to, p_limit: 300 });
      if (!alive) return;
      setLoading(false);
      if (error) { setError(error.message.includes("timeout") ? "Terlalu lama. Pilih rentang tanggal yang lebih pendek." : error.message); setRows([]); return; }
      setRows(data || []);
    })();
    return () => { alive = false; };
  }, [source, r.from, r.to, r.valid, useBq]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? rows.filter((x) => x.creator_username.toLowerCase().includes(t)) : rows;
  }, [rows, q]);
  const total = rows.reduce((a, x) => a + Number(x.gmv), 0);
  const top5 = rows.slice(0, 5).reduce((a, x) => a + Number(x.gmv), 0);

  return (
    <>
      <h1>Performa kreator</h1>
      <RangeBar source={source} setSource={setSource} r={r} note={useBq ? "Riwayat penuh dari arsip BigQuery (maks 93 hari per tampilan)." : "Mode cepat: baris order mentah di database hanya 31 hari terakhir. Aktifkan arsip BigQuery untuk riwayat lebih panjang."}>
        <label><input type="checkbox" checked={useBq} onChange={(e) => setUseBq(e.target.checked)} /> Arsip BigQuery (riwayat panjang)</label>
        <label>Cari username<input value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <button className="secondary" disabled={!shown.length} onClick={() => downloadCsv(`kreator_${source}_${r.from}_${r.to}.csv`, [{ key: "creator_username", label: "Kreator" }, { key: "gmv", label: "GMV" }, { key: "gmv_settled", label: "GMV settle" }, { key: "livestream_gmv", label: "GMV livestream" }, { key: "order_count", label: "Order" }, { key: "shop_count", label: "Toko" }, { key: "product_count", label: "Produk" }, { key: "agency_earnings", label: "Pendapatan agensi" }], shown)}>Unduh CSV</button>
      </RangeBar>
      {error && <div className="card err">{error}</div>}
      {r.range && r.valid && (
        <>
          <p className="muted small">
            {num(rows.length)} kreator · 5 teratas = {pct(top5, total)} dari GMV ({rp(total)}).
            {source === "TAP" && " Kolom pendapatan agensi hanya ada di laporan MCN."}
          </p>
          <div className="tablewrap">
            <table>
              <thead><tr><th>Kreator</th><th>GMV</th><th>Settle</th><th>Livestream</th><th>Order</th><th>Toko</th><th>Produk</th>{source === "MCN" && <th>Pendapatan agensi</th>}</tr></thead>
              <tbody>
                {shown.map((x) => (
                  <tr key={x.creator_username}>
                    <td>{x.creator_username}</td><td>{rp(x.gmv)}</td><td>{pct(x.gmv_settled, x.gmv)}</td><td>{pct(x.livestream_gmv, x.gmv)}</td>
                    <td>{num(x.order_count)}</td><td>{num(x.shop_count)}</td><td>{num(x.product_count)}</td>
                    {source === "MCN" && <td>{rp(x.agency_earnings)}</td>}
                  </tr>
                ))}
                {!loading && shown.length === 0 && <tr><td colSpan={8} className="muted">Tidak ada data.</td></tr>}
              </tbody>
            </table>
          </div>
          {loading && <p className="muted small">Memuat...</p>}
        </>
      )}
    </>
  );
}

export default function CreatorsPage() {
  return <AuthGate><CreatorsInner /></AuthGate>;
}
