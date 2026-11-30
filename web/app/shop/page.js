"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import AuthGate from "../../components/AuthGate";
import { getSupabase } from "../../lib/supabase";
import { addDays, num, pct, rp } from "../../lib/format";

function ShopInner() {
  const q = useSearchParams();
  const code = q.get("code");
  const source = q.get("source") === "TAP" ? "TAP" : "MCN";
  const from = q.get("from") || "";
  const to = q.get("to") || "";
  const [shop, setShop] = useState(null);
  const [names, setNames] = useState([]);
  const [days, setDays] = useState([]);
  const [prods, setProds] = useState([]);
  const [prodNote, setProdNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!code || !from || !to) return;
    // Peringkat produk dibatasi 31 hari terakhir dari rentang yang dipilih.
    (async () => {
      const sb = getSupabase();
      const { data: rr } = await sb.rpc("raw_range");
      const rawMin = rr?.[0]?.min_day;
      let start = addDays(to, -30) > from ? addDays(to, -30) : from;
      if (rawMin && start < rawMin) start = rawMin;
      if (start > to) { setProds([]); setProdNote("Baris order untuk rentang ini sudah dibersihkan (hanya 31 hari terakhir yang disimpan)."); return; }
      setProdNote(start > from ? `Produk dihitung ${start} s.d. ${to} (baris order hanya disimpan 31 hari terakhir).` : "");
      const { data } = await sb.rpc("product_ranking", { p_source: source, p_from: start, p_to: to, p_shop_code: code, p_limit: 20 });
      setProds(data || []);
    })();
  }, [code, source, from, to]);

  useEffect(() => {
    if (!code) return;
    (async () => {
      const sb = getSupabase();
      let dq = sb.from("shop_perf_daily").select("*").eq("shop_code", code).eq("source", source).order("day");
      if (from) dq = dq.gte("day", from);
      if (to) dq = dq.lte("day", to);
      const [s, n, d] = await Promise.all([
        sb.from("shop").select("*").eq("shop_code", code).maybeSingle(),
        sb.from("shop_name_history").select("shop_name,first_seen,last_seen").eq("shop_code", code).order("last_seen", { ascending: false }),
        dq,
      ]);
      if (s.error || n.error || d.error) { setError((s.error || n.error || d.error).message); return; }
      setShop(s.data); setNames(n.data || []); setDays(d.data || []);
    })();
  }, [code, source, from, to]);

  const t = days.reduce((a, d) => ({
    gmv: a.gmv + Number(d.gmv), settled: a.settled + Number(d.gmv_settled), orders: a.orders + Number(d.order_count),
    agency: a.agency + Number(d.agency_earnings || 0),
  }), { gmv: 0, settled: 0, orders: 0, agency: 0 });

  return (
    <>
      <p><Link href="/shops">← Semua toko</Link></p>
      <h1>{shop?.shop_name || code}</h1>
      <p className="muted small">
        {code} · {source} · {from} s.d. {to}
        {shop?.shop_type ? ` · ${shop.shop_type}` : ""}{shop?.city ? ` · ${shop.city}` : ""}
      </p>
      {error && <div className="card err">{error}</div>}
      <div className="cards">
        <div className="stat"><span className="muted small">GMV komisi</span><b>{rp(t.gmv)}</b></div>
        <div className="stat"><span className="muted small">Sudah settle</span><b>{rp(t.settled)}</b></div>
        <div className="stat"><span className="muted small">Order</span><b>{num(t.orders)}</b></div>
        {source === "MCN" && <div className="stat"><span className="muted small">Pendapatan agensi</span><b>{rp(t.agency)}</b></div>}
      </div>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Tanggal</th><th>GMV</th><th>Settled</th><th>Pending</th><th>Ineligible</th><th>Unpaid</th><th>Order</th>{source === "MCN" && <th>Pendapatan agensi</th>}</tr></thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day}>
                <td>{d.day}</td><td>{rp(d.gmv)}</td><td>{rp(d.gmv_settled)}</td><td>{rp(d.gmv_pending)}</td>
                <td>{rp(d.gmv_ineligible)}</td><td>{rp(d.gmv_unpaid)}</td><td>{num(d.order_count)}</td>
                {source === "MCN" && <td>{rp(d.agency_earnings)}</td>}
              </tr>
            ))}
            {days.length === 0 && <tr><td colSpan={8} className="muted">Tidak ada data pada rentang ini.</td></tr>}
          </tbody>
        </table>
      </div>
      {prods.length > 0 && (
        <>
          <h2>Produk teratas toko</h2>
          {prodNote && <p className="muted small">{prodNote}</p>}
          <div className="tablewrap">
            <table>
              <thead><tr><th>Produk</th><th>GMV</th><th>Settle</th><th>Order</th><th>Jumlah</th></tr></thead>
              <tbody>
                {prods.map((x) => (
                  <tr key={x.product_id}>
                    <td style={{ maxWidth: 460, whiteSpace: "normal" }}>{x.product_name || "(nama belum ada)"}<div className="muted small">{x.product_id}</div></td>
                    <td>{rp(x.gmv)}</td><td>{pct(x.gmv_settled, x.gmv)}</td><td>{num(x.order_count)}</td><td>{num(x.quantity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {names.length > 1 && (
        <>
          <h2>Riwayat nama toko</h2>
          <ul className="small">{names.map((n) => <li key={n.shop_name}>{n.shop_name} <span className="muted">({n.first_seen} s.d. {n.last_seen})</span></li>)}</ul>
        </>
      )}
    </>
  );
}

export default function ShopPage() {
  return (
    <AuthGate>
      <Suspense fallback={<p className="muted">Memuat...</p>}><ShopInner /></Suspense>
    </AuthGate>
  );
}
