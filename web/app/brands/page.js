"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import AuthGate from "../../components/AuthGate";
import RangeBar from "../../components/RangeBar";
import { getSupabase } from "../../lib/supabase";
import { useDataRange } from "../../lib/useRange";
import { useRole } from "../../lib/useRole";
import { downloadCsv } from "../../lib/csv";
import { num, pct, rp } from "../../lib/format";

function Ranking() {
  const [source, setSource] = useState("MCN");
  const r = useDataRange(source);
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!r.from || !r.to || r.to < r.from) return;
    let alive = true;
    (async () => {
      setLoading(true); setError("");
      const { data, error } = await getSupabase().rpc("brand_ranking", { p_source: source, p_from: r.from, p_to: r.to, p_limit: 300 });
      if (!alive) return;
      setLoading(false);
      if (error) { setError(error.message); return; }
      setRows(data || []);
    })();
    return () => { alive = false; };
  }, [source, r.from, r.to]);

  const total = rows.reduce((a, x) => a + Number(x.gmv), 0);
  const mappedN = rows.filter((x) => x.mapped).length;

  return (
    <>
      <RangeBar source={source} setSource={setSource} r={{ ...r, tooLong: false }}>
        <button className="secondary" disabled={!rows.length} onClick={() => downloadCsv(`brand_${source}_${r.from}_${r.to}.csv`,
          [{ key: "brand_name", label: "Brand" }, { key: "shop_count", label: "Jumlah toko" }, { key: "order_count", label: "Order" },
           { key: "gmv", label: "GMV" }, { key: "gmv_settled", label: "GMV settle" }, { key: "agency_earnings", label: "Pendapatan agensi" }], rows)}>Unduh CSV</button>
      </RangeBar>
      {error && <div className="card err">{error}</div>}
      {r.range && (
        <>
          <p className="muted small">
            {num(rows.length)} brand (200 teratas dari data) · {num(mappedN)} sudah dipetakan, sisanya dihitung sebagai satu toko = satu brand · GMV {rp(total)}
          </p>
          <div className="tablewrap">
            <table>
              <thead><tr><th>Brand</th><th>Toko</th><th>GMV</th><th>Settle</th><th>Order</th>{source === "MCN" && <th>Pendapatan agensi</th>}</tr></thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.brand_key}>
                    <td>{x.brand_name}{x.mapped && <span className="tag" style={{ marginLeft: 6 }}>dipetakan</span>}</td>
                    <td>{num(x.shop_count)}</td><td>{rp(x.gmv)}</td><td>{pct(x.gmv_settled, x.gmv)}</td><td>{num(x.order_count)}</td>
                    {source === "MCN" && <td>{rp(x.agency_earnings)}</td>}
                  </tr>
                ))}
                {!loading && rows.length === 0 && <tr><td colSpan={6} className="muted">Tidak ada data.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function Mapping({ canEdit }) {
  const [brands, setBrands] = useState([]);
  const [q, setQ] = useState("");
  const [shops, setShops] = useState([]);
  const [picked, setPicked] = useState(new Set());
  const [target, setTarget] = useState("");
  const [newName, setNewName] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const loadBrands = useCallback(async () => {
    const { data } = await getSupabase().rpc("brand_summary");
    setBrands(data || []);
  }, []);
  useEffect(() => { loadBrands(); }, [loadBrands]);

  const brandName = useMemo(() => new Map(brands.map((b) => [b.id, b.name])), [brands]);

  async function search() {
    setErr(""); setMsg(""); setPicked(new Set());
    const t = q.trim();
    if (!t) { setShops([]); return; }
    const { data, error } = await getSupabase().from("shop").select("shop_code,shop_name,brand_id")
      .or(`shop_name.ilike.%${t.replace(/[%,]/g, "")}%,shop_code.ilike.%${t.replace(/[%,]/g, "")}%`).order("shop_name").limit(80);
    if (error) { setErr(error.message); return; }
    setShops(data || []);
  }

  const toggle = (code) => setPicked((s) => { const n = new Set(s); n.has(code) ? n.delete(code) : n.add(code); return n; });

  async function assign(brandId) {
    setBusy(true); setErr(""); setMsg("");
    const { error } = await getSupabase().from("shop").update({ brand_id: brandId }).eq("platform", "tiktok").in("shop_code", [...picked]);
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setMsg(`${picked.size} toko dipindahkan.`);
    await Promise.all([search(), loadBrands()]);
  }

  async function createBrand(fromPicked) {
    const name = (newName || "").trim();
    if (!name) { setErr("Isi nama brand dulu."); return; }
    setBusy(true); setErr(""); setMsg("");
    const { data, error } = await getSupabase().from("brand").insert({ name }).select("id").single();
    if (error) { setBusy(false); setErr(error.message.includes("duplicate") ? "Nama brand sudah ada." : error.message); return; }
    setNewName("");
    if (fromPicked && picked.size) await assign(data.id); else { setBusy(false); setMsg("Brand dibuat."); await loadBrands(); }
  }

  async function removeBrand(b) {
    if (!confirm(`Hapus brand "${b.name}"? ${b.shop_count} toko akan kembali tanpa brand (data toko tidak dihapus).`)) return;
    const { error } = await getSupabase().from("brand").delete().eq("id", b.id);
    if (error) setErr(error.message); else { setMsg("Brand dihapus."); await Promise.all([loadBrands(), search()]); }
  }

  return (
    <>
      <h2>Pemetaan toko ke brand</h2>
      {!canEdit && <p className="muted small">Hanya admin yang bisa mengubah pemetaan. Anda bisa melihatnya.</p>}
      <div className="card">
        <strong>Brand ({brands.length})</strong>
        {brands.length === 0 && <p className="muted small">Belum ada brand. Selama kosong, setiap toko dihitung sebagai brand sendiri.</p>}
        <div className="small" style={{ marginTop: 8 }}>
          {brands.map((b) => (
            <div key={b.id}>{b.name} · {num(b.shop_count)} toko {canEdit && <button className="link" onClick={() => removeBrand(b)}>hapus</button>}</div>
          ))}
        </div>
        {canEdit && (
          <div className="row" style={{ marginTop: 12 }}>
            <label>Nama brand baru<input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="mis. REECA" /></label>
            <button className="secondary" disabled={busy || !newName.trim()} onClick={() => createBrand(false)}>Buat brand</button>
            <button disabled={busy || !newName.trim() || picked.size === 0} onClick={() => createBrand(true)}>Buat brand dan masukkan {picked.size} toko terpilih</button>
          </div>
        )}
      </div>

      <div className="card">
        <div className="row">
          <label>Cari toko (nama atau kode)<input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} placeholder="mis. reeca" /></label>
          <button onClick={search}>Cari</button>
          {canEdit && picked.size > 0 && (
            <>
              <label>Pindahkan {picked.size} toko ke
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">pilih brand...</option>
                  {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
              <button disabled={!target || busy} onClick={() => assign(target)}>Pindahkan</button>
              <button className="secondary" disabled={busy} onClick={() => assign(null)}>Lepas dari brand</button>
            </>
          )}
        </div>
        {shops.length > 0 && (
          <div className="tablewrap" style={{ marginTop: 12 }}>
            <table>
              <thead><tr><th>{canEdit && <input type="checkbox" checked={picked.size === shops.length} onChange={(e) => setPicked(e.target.checked ? new Set(shops.map((s) => s.shop_code)) : new Set())} />}</th><th>Toko</th><th>Kode</th><th>Brand</th></tr></thead>
              <tbody>
                {shops.map((s) => (
                  <tr key={s.shop_code}>
                    <td>{canEdit && <input type="checkbox" checked={picked.has(s.shop_code)} onChange={() => toggle(s.shop_code)} />}</td>
                    <td>{s.shop_name || "(tanpa nama)"}</td><td>{s.shop_code}</td><td>{s.brand_id ? brandName.get(s.brand_id) || "?" : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {msg && <p className="small" style={{ color: "var(--ok)" }}>{msg}</p>}
        {err && <p className="small" style={{ color: "var(--bad)" }}>{err}</p>}
      </div>
    </>
  );
}

function BrandsInner() {
  const role = useRole();
  return (
    <>
      <h1>Brand</h1>
      <Ranking />
      <Mapping canEdit={role === "admin"} />
    </>
  );
}

export default function BrandsPage() {
  return <AuthGate><BrandsInner /></AuthGate>;
}
