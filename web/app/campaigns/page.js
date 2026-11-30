"use client";
import { useCallback, useEffect, useState } from "react";
import Papa from "papaparse";
import AuthGate from "../../components/AuthGate";
import { getSupabase } from "../../lib/supabase";
import { num, rp } from "../../lib/format";

function ImportFromTap({ onDone }) {
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState(null); // [{id, rows, gmv, shops}]
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  async function readFiles(files) {
    setErr(""); setMsg(""); setFound(null); setBusy(true);
    const stat = new Map();
    try {
      for (const file of files) {
        await new Promise((resolve, reject) => {
          let header = null, idx = null, line = 0;
          Papa.parse(file, {
            skipEmptyLines: true,
            step: (res, parser) => {
              line++;
              if (line === 1) {
                header = res.data;
                idx = { c: header.indexOf("Partner campaign ID"), s: header.indexOf("Shop code"), g: header.indexOf("Commission GMV") };
                if (idx.c < 0) { parser.abort(); reject(new Error(`${file.name}: kolom 'Partner campaign ID' tidak ada. Pakai laporan TAP, bukan MCN.`)); }
                return;
              }
              const id = res.data[idx.c];
              if (!id) return;
              const e = stat.get(id) || { id, rows: 0, gmv: 0, shops: new Set() };
              e.rows++; e.gmv += Number(res.data[idx.g]) || 0; e.shops.add(res.data[idx.s]);
              stat.set(id, e);
            },
            complete: () => resolve(),
            error: reject,
          });
        });
      }
      setFound([...stat.values()].map((e) => ({ id: e.id, rows: e.rows, gmv: e.gmv, shops: e.shops.size })).sort((a, b) => b.gmv - a.gmv));
    } catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  }

  async function importAll() {
    setBusy(true); setErr(""); setMsg("");
    const { error } = await getSupabase().from("campaign").upsert(
      found.map((f) => ({ platform: "tiktok", campaign_id: f.id, active: true })),
      { onConflict: "platform,campaign_id", ignoreDuplicates: true });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setMsg(`${found.length} campaign ID dimasukkan (yang sudah ada dibiarkan).`);
    onDone();
  }

  return (
    <div className="card">
      <strong>Impor campaign ID dari laporan TAP</strong>
      <p className="muted small">Pilih satu atau beberapa CSV TAP. Kolom <code>Partner campaign ID</code> dibaca di browser Anda (file tidak diunggah), lalu Anda memilih apakah ID-nya dimasukkan.</p>
      <input type="file" multiple accept=".csv" disabled={busy} onChange={(e) => e.target.files?.length && readFiles(Array.from(e.target.files))} />
      {busy && <p className="muted small">Memproses...</p>}
      {err && <p className="small" style={{ color: "var(--bad)" }}>{err}</p>}
      {found && (
        <>
          <p className="small">{num(found.length)} campaign ID unik ditemukan.</p>
          <div className="tablewrap" style={{ maxHeight: 280, overflow: "auto" }}>
            <table>
              <thead><tr><th>Campaign ID</th><th>Baris</th><th>Toko</th><th>GMV</th></tr></thead>
              <tbody>{found.map((f) => <tr key={f.id}><td>{f.id}</td><td>{num(f.rows)}</td><td>{num(f.shops)}</td><td>{rp(f.gmv)}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="row" style={{ marginTop: 8 }}><button disabled={busy} onClick={importAll}>Masukkan {found.length} ID ke daftar campaign</button></div>
        </>
      )}
      {msg && <p className="small" style={{ color: "var(--ok)" }}>{msg}</p>}
    </div>
  );
}

function CampaignsInner() {
  const [rows, setRows] = useState([]);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabase().from("campaign").select("platform,campaign_id,name,promo_start,promo_end,active,last_synced_at,created_at").order("created_at", { ascending: false }).limit(500);
    if (error) setErr(error.message); else setRows(data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function addText() {
    setErr(""); setMsg("");
    const items = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^(\d{10,25})\s*[,;\t ]?\s*(.*)$/);
      return m ? { platform: "tiktok", campaign_id: m[1], name: m[2] || null, active: true } : null;
    });
    const bad = items.filter((x) => !x).length;
    const ok = items.filter(Boolean);
    if (!ok.length) { setErr("Tidak ada ID yang valid. Tulis satu ID per baris, boleh diikuti nama."); return; }
    const { error } = await getSupabase().from("campaign").upsert(ok, { onConflict: "platform,campaign_id" });
    if (error) { setErr(error.message); return; }
    setMsg(`${ok.length} campaign disimpan${bad ? `, ${bad} baris dilewati (bukan ID)` : ""}.`);
    setText(""); load();
  }

  async function toggle(c) {
    await getSupabase().from("campaign").update({ active: !c.active }).eq("platform", c.platform).eq("campaign_id", c.campaign_id);
    load();
  }

  async function remove(c) {
    if (!confirm(`Hapus campaign ${c.campaign_id}? Produk campaign yang sudah ditarik untuk ID ini ikut terhapus.`)) return;
    await getSupabase().from("campaign").delete().eq("platform", c.platform).eq("campaign_id", c.campaign_id);
    load();
  }

  return (
    <>
      <h1>Campaign</h1>
      <p className="muted small">Daftar campaign TikTok yang akan ditarik produk dan kontaknya oleh workflow n8n (belum aktif). Hanya campaign berstatus aktif yang ditarik.</p>
      <ImportFromTap onDone={load} />
      <div className="card">
        <strong>Tambah manual</strong>
        <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={"7634485389382698772 Nama campaign (opsional)\n7628574887758956309"} />
        <div className="row" style={{ marginTop: 8 }}><button disabled={!text.trim()} onClick={addText}>Simpan</button></div>
        {msg && <p className="small" style={{ color: "var(--ok)" }}>{msg}</p>}
        {err && <p className="small" style={{ color: "var(--bad)" }}>{err}</p>}
      </div>
      <h2>Daftar campaign ({num(rows.length)})</h2>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Campaign ID</th><th>Nama</th><th>Periode promosi</th><th>Aktif</th><th>Terakhir ditarik</th><th></th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.campaign_id}>
                <td>{c.campaign_id}</td><td>{c.name || "-"}</td>
                <td>{c.promo_start ? `${c.promo_start} s.d. ${c.promo_end}` : "-"}</td>
                <td><input type="checkbox" checked={c.active} onChange={() => toggle(c)} /></td>
                <td>{c.last_synced_at ? new Date(c.last_synced_at).toLocaleString("id-ID") : "belum"}</td>
                <td><button className="link" onClick={() => remove(c)}>hapus</button></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="muted">Belum ada campaign.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function CampaignsPage() {
  return <AuthGate allow={["admin", "data"]}><CampaignsInner /></AuthGate>;
}
