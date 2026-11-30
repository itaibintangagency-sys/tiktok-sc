"use client";
import { useEffect, useMemo, useState } from "react";
import AuthGate from "../../components/AuthGate";
import { getSupabase } from "../../lib/supabase";
import { recomputeSummary } from "../../lib/uploader";
import { addDays, num, rp } from "../../lib/format";

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

function IntegrityCard() {
  const [rows, setRows] = useState(null);
  const [canFix, setCanFix] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const load = async () => {
    const sb = getSupabase();
    const { data, error: e } = await sb.rpc("integrity_report");
    if (e) { setError(e.message); return; }
    setRows(data || []);
    const { data: u } = await sb.auth.getUser();
    const { data: r } = await sb.from("user_role").select("role").eq("user_id", u?.user?.id).maybeSingle();
    setCanFix(["admin", "data"].includes(r?.role));
  };
  useEffect(() => { load(); }, []);

  async function fix(x) {
    setBusy(x.file_name); setMsg(""); setError("");
    try {
      await recomputeSummary(x.source, x.period_start, x.period_end, (m) => setMsg(`${x.file_name}: ${m}`));
      setMsg(`${x.file_name}: selesai dihitung ulang.`);
      await load();
    } catch (e) { setError(String(e.message || e)); }
    setBusy("");
  }

  if (error && !rows) return <div className="card err">{error}</div>;
  if (!rows) return <div className="card"><p className="muted">Memeriksa data...</p></div>;
  const bad = rows.filter((x) => !x.ok);
  return (
    <div className={`card ${bad.length ? "err" : "okbox"}`}>
      <strong>Pemeriksaan otomatis: {bad.length === 0 ? `semua ${rows.length} file cocok.` : `${bad.length} dari ${rows.length} file tidak cocok.`}</strong>
      <p className="small" style={{ marginBottom: bad.length ? 8 : 0 }}>
        Membandingkan jumlah baris dan GMV tiap file yang diunggah dengan ringkasan harian yang dipakai dashboard.
      </p>
      {bad.map((x) => (
        <div key={x.file_name + x.period_start} className="small" style={{ marginBottom: 6 }}>
          <strong>{x.file_name}</strong> ({x.source}, {x.period_start} s.d. {x.period_end}): file {num(x.rows_batch)} baris, ringkasan {num(x.rows_summary)} baris.{" "}
          {canFix && <button className="link" disabled={!!busy} onClick={() => fix(x)}>{busy === x.file_name ? "Menghitung..." : "Perbaiki otomatis"}</button>}
        </div>
      ))}
      {msg && <p className="small">{msg}</p>}
      {error && <p className="small" style={{ color: "var(--bad)" }}>{error}</p>}
    </div>
  );
}

function CoverageInner() {
  const [source, setSource] = useState("TAP");
  const [days, setDays] = useState([]); // [{day, lines, orders, gmv, shops}]
  const [range, setRange] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true); setError("");
      const sb = getSupabase();
      const { data: r, error: e1 } = await sb.rpc("data_range", { p_source: source });
      if (!alive) return;
      if (e1) { setError(e1.message); setLoading(false); return; }
      const rr = r?.[0];
      if (!rr?.max_day) { setRange(null); setDays([]); setLoading(false); return; }
      setRange(rr);
      const { data, error: e2 } = await sb.rpc("daily_totals", { p_source: source, p_from: rr.min_day, p_to: rr.max_day });
      if (!alive) return;
      setLoading(false);
      if (e2) { setError(e2.message); return; }
      const byDay = new Map((data || []).map((d) => [d.day, d]));
      const out = [];
      for (let d = rr.min_day; d <= rr.max_day; d = addDays(d, 1)) {
        const x = byDay.get(d);
        out.push({ day: d, lines: x ? Number(x.line_count) : 0, orders: x ? Number(x.order_count) : 0, gmv: x ? Number(x.gmv) : 0, shops: x ? Number(x.shop_count) : 0 });
      }
      setDays(out);
    })();
    return () => { alive = false; };
  }, [source]);

  const info = useMemo(() => {
    const med = median(days.filter((d) => d.lines > 0).map((d) => d.lines));
    const missing = days.filter((d) => d.lines === 0).map((d) => d.day);
    const low = days.filter((d) => d.lines > 0 && d.lines < med * 0.4).map((d) => d.day);
    return { med, missing, low };
  }, [days]);

  return (
    <>
      <h1>Kelengkapan data</h1>
      <IntegrityCard />
      <div className="card row">
        <label>Sumber
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="MCN">MCN</option><option value="TAP">TAP</option>
          </select>
        </label>
        {range && <span className="muted small">Data {range.min_day} s.d. {range.max_day} · {days.length} hari · median {num(info.med)} baris per hari</span>}
      </div>
      {error && <div className="card err">{error}</div>}
      {!loading && !range && !error && <div className="card warn">Belum ada data {source}.</div>}
      {range && info.missing.length > 0 && (
        <div className="card err"><strong>{info.missing.length} hari tanpa data:</strong> {info.missing.join(", ")}. Unduh dan unggah ulang periode itu.</div>
      )}
      {range && info.low.length > 0 && (
        <div className="card warn"><strong>{info.low.length} hari jauh di bawah biasanya</strong> (kurang dari 40% median): {info.low.join(", ")}. Bisa jadi file terpotong, atau memang hari sepi.</div>
      )}
      {range && info.missing.length === 0 && info.low.length === 0 && <div className="card okbox">Tidak ada hari yang hilang atau mencurigakan pada rentang ini.</div>}

      {days.length > 0 && (
        <div className="tablewrap">
          <table>
            <thead><tr><th>Tanggal</th><th>Baris</th><th>Order</th><th>Toko</th><th>GMV</th><th>Catatan</th></tr></thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day} style={d.lines === 0 ? { background: "#fef2f2" } : info.low.includes(d.day) ? { background: "#fffbeb" } : undefined}>
                  <td>{d.day}</td><td>{num(d.lines)}</td><td>{num(d.orders)}</td><td>{num(d.shops)}</td><td>{rp(d.gmv)}</td>
                  <td>{d.lines === 0 ? "TIDAK ADA DATA" : info.low.includes(d.day) ? "rendah" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function CoveragePage() {
  return <AuthGate><CoverageInner /></AuthGate>;
}
