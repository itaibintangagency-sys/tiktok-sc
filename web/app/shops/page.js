"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import AuthGate from "../../components/AuthGate";
import { getSupabase } from "../../lib/supabase";
import { downloadCsv } from "../../lib/csv";
import { addDays, missingDays, num, pct, rp } from "../../lib/format";

function ShopsInner() {
  const [source, setSource] = useState("MCN");
  const [range, setRange] = useState(null); // data tersedia
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rows, setRows] = useState([]);
  const [daily, setDaily] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Saat sumber berganti, tentukan rentang data yang ada dan pilih 7 hari terakhir.
  useEffect(() => {
    let alive = true;
    (async () => {
      setError("");
      const { data, error } = await getSupabase().rpc("data_range", { p_source: source });
      if (!alive) return;
      if (error) { setError(error.message); return; }
      const r = data?.[0];
      if (!r?.max_day) { setRange(null); setRows([]); setDaily([]); setFrom(""); setTo(""); return; }
      setRange(r);
      const start = addDays(r.max_day, -6);
      setFrom(start < r.min_day ? r.min_day : start);
      setTo(r.max_day);
    })();
    return () => { alive = false; };
  }, [source]);

  useEffect(() => {
    if (!from || !to || to < from) return;
    let alive = true;
    (async () => {
      setLoading(true); setError("");
      const sb = getSupabase();
      const [a, b] = await Promise.all([
        sb.rpc("shop_ranking", { p_source: source, p_from: from, p_to: to, p_limit: 200 }),
        sb.rpc("daily_totals", { p_source: source, p_from: from, p_to: to }),
      ]);
      if (!alive) return;
      setLoading(false);
      if (a.error || b.error) { setError((a.error || b.error).message); return; }
      setRows(a.data || []); setDaily(b.data || []);
    })();
    return () => { alive = false; };
  }, [source, from, to]);

  const totals = useMemo(() => {
    const t = { gmv: 0, settled: 0, orders: 0, agency: 0 };
    for (const d of daily) { t.gmv += Number(d.gmv); t.orders += Number(d.order_count); }
    for (const r of rows) { t.settled += Number(r.gmv_settled); t.agency += Number(r.agency_earnings || 0); }
    return t;
  }, [rows, daily]);

  const gaps = useMemo(() => (from && to && to >= from ? missingDays(daily.map((d) => d.day), from, to) : []), [daily, from, to]);

  return (
    <>
      <h1>Performa toko</h1>
      <div className="card row">
        <label>Sumber
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="MCN">MCN</option><option value="TAP">TAP</option>
          </select>
        </label>
        <label>Dari<input type="date" value={from} min={range?.min_day} max={range?.max_day} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>Sampai<input type="date" value={to} min={range?.min_day} max={range?.max_day} onChange={(e) => setTo(e.target.value)} /></label>
        <button className="secondary" disabled={!rows.length} onClick={() => downloadCsv(`toko_${source}_${from}_${to}.csv`, [{ key: "shop_code", label: "Kode Toko" }, { key: "shop_name", label: "Nama Toko" }, { key: "gmv", label: "GMV" }, { key: "gmv_settled", label: "GMV settle" }, { key: "gmv_pending", label: "GMV pending" }, { key: "gmv_ineligible", label: "GMV ineligible" }, { key: "gmv_unpaid", label: "GMV unpaid" }, { key: "order_count", label: "Order" }, { key: "agency_earnings", label: "Pendapatan agensi" }], rows)}>Unduh CSV</button>
        {range && <span className="muted small">Data tersedia: {range.min_day} s.d. {range.max_day}</span>}
      </div>

      {error && <div className="card err">{error}</div>}
      {!range && !error && <div className="card warn">Belum ada data {source}. Unggah laporan di menu Upload.</div>}
      {gaps.length > 0 && (
        <div className="card warn">
          <strong>Periode tidak lengkap:</strong> tidak ada data pada {gaps.length} hari ({gaps.slice(0, 10).join(", ")}{gaps.length > 10 ? ", ..." : ""}).
          Angka di bawah belum mencakup hari-hari itu.
        </div>
      )}

      {range && (
        <>
          <div className="cards">
            <div className="stat"><span className="muted small">GMV komisi</span><b>{rp(totals.gmv)}</b></div>
            <div className="stat"><span className="muted small">Sudah settle</span><b>{rp(totals.settled)}</b><span className="muted small">{pct(totals.settled, totals.gmv)} dari GMV</span></div>
            <div className="stat"><span className="muted small">Order</span><b>{num(totals.orders)}</b></div>
            {source === "MCN" && <div className="stat"><span className="muted small">Pendapatan agensi</span><b>{rp(totals.agency)}</b></div>}
            <div className="stat"><span className="muted small">Toko aktif</span><b>{num(rows.length)}</b><span className="muted small">teratas (maks 200)</span></div>
          </div>

          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Toko</th><th>GMV</th><th>Settled</th><th>Pending</th><th>Ineligible</th><th>Unpaid</th><th>Order</th>
                  {source === "MCN" && <th>Pendapatan agensi</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.shop_code}>
                    <td>
                      <Link href={`/shop?code=${encodeURIComponent(r.shop_code)}&source=${source}&from=${from}&to=${to}`}>{r.shop_name || r.shop_code}</Link>
                      <div className="muted small">{r.shop_code}</div>
                    </td>
                    <td>{rp(r.gmv)}</td><td>{rp(r.gmv_settled)}</td><td>{rp(r.gmv_pending)}</td>
                    <td>{rp(r.gmv_ineligible)}</td><td>{rp(r.gmv_unpaid)}</td><td>{num(r.order_count)}</td>
                    {source === "MCN" && <td>{rp(r.agency_earnings)}</td>}
                  </tr>
                ))}
                {!loading && rows.length === 0 && <tr><td colSpan={8} className="muted">Tidak ada data pada rentang ini.</td></tr>}
              </tbody>
            </table>
          </div>
          {loading && <p className="muted small">Memuat...</p>}
        </>
      )}
    </>
  );
}

export default function ShopsPage() {
  return <AuthGate><ShopsInner /></AuthGate>;
}
