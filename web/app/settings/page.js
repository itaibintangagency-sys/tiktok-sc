"use client";
import { useCallback, useEffect, useState } from "react";
import AuthGate from "../../components/AuthGate";
import { getSupabase } from "../../lib/supabase";
import { redactCurl, stillLooksSensitive } from "../../lib/redact";
import { num } from "../../lib/format";

function CookieCard({ name, title, hint }) {
  const [info, setInfo] = useState(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabase().rpc("scrape_secret_info", { p_name: name });
    if (error) setErr(error.message);
    else setInfo(data);
  }, [name]);

  useEffect(() => { load(); }, [load]);

  async function save() {
    setBusy(true); setMsg(""); setErr("");
    const { data, error } = await getSupabase().rpc("set_scrape_secret", { p_name: name, p_value: value });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setValue("");
    setMsg(`Tersimpan (${num(data.panjang)} karakter). Isi kotak sudah dikosongkan.`);
    load();
  }

  const yn = (v) => (v ? "ada" : "TIDAK ADA");

  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>{title}</h2>
      <p className="muted small">{hint}</p>

      {info && info.tersimpan && (
        <div className="small" style={{ marginBottom: 12 }}>
          <strong>Tersimpan.</strong> Diperbarui {new Date(info.diperbarui).toLocaleString("id-ID")} · {num(info.panjang)} karakter ·
          {" "}{num(info.jumlah_pasangan)} bagian cookie.<br />
          Kunci penting: sessionid {yn(info.ada_sessionid)} · sid_tt {yn(info.ada_sid_tt)} · sid_guard {yn(info.ada_sid_guard)} ·
          msToken {yn(info.ada_mstoken)} · ttwid {yn(info.ada_ttwid)}.<br />
          {info.sesi_berakhir
            ? <span style={{ color: info.sesi_kedaluwarsa ? "var(--bad)" : "var(--ok)" }}>
                Perkiraan sesi berakhir {new Date(info.sesi_berakhir).toLocaleString("id-ID")}{info.sesi_kedaluwarsa ? " — SUDAH KEDALUWARSA, tempel cookie baru." : "."}
              </span>
            : <span className="muted">Tanggal berakhir tidak terbaca dari cookie.</span>}
          {info.panjang < 1000 && <><br /><span style={{ color: "var(--warn)" }}>Cookie ini pendek (kurang dari 1.000 karakter); mungkin terpotong saat disalin.</span></>}
        </div>
      )}
      {info && !info.tersimpan && <p className="small" style={{ color: "var(--warn)" }}><strong>Belum ada cookie tersimpan.</strong></p>}

      <label>Tempel cookie di sini (isi akan tersamarkan dan tidak pernah ditampilkan kembali)
        <textarea className="secret" rows={4} value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      <div className="row" style={{ marginTop: 8 }}>
        <button disabled={busy || value.trim().length < 50} onClick={save}>{busy ? "Menyimpan..." : "Simpan cookie"}</button>
        {value && <span className="muted small">{num(value.length)} karakter di kotak</span>}
      </div>
      {msg && <p className="small" style={{ color: "var(--ok)" }}>{msg}</p>}
      {err && <p className="small" style={{ color: "var(--bad)" }}>{err}</p>}
    </div>
  );
}

function SampleCard() {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [list, setList] = useState([]);

  const load = useCallback(async () => {
    const { data } = await getSupabase().from("scrape_sample").select("id,name,created_at,content").order("created_at", { ascending: false }).limit(5);
    setList(data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  function clean() {
    setErr(""); setMsg("");
    const r = redactCurl(text);
    setPreview(r);
    if (stillLooksSensitive(r)) setErr("Teks masih tampak memuat cookie. Hapus bagian itu secara manual sebelum menyimpan.");
  }

  async function save() {
    setBusy(true); setErr(""); setMsg("");
    const sb = getSupabase();
    const { data: ud } = await sb.auth.getUser();
    const { error } = await sb.from("scrape_sample").insert({ name: "curl-tiktok-partner", content: preview, created_by: ud?.user?.id });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setMsg("Contoh tersimpan (sudah dibersihkan). Kabari Claude agar membacanya.");
    setText(""); setPreview("");
    load();
  }

  async function remove(id) {
    await getSupabase().from("scrape_sample").delete().eq("id", id);
    load();
  }

  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Contoh permintaan API (cURL)</h2>
      <p className="muted small">
        Di Chrome: F12 → Network → klik permintaan ke <code>api-partner-sg.tiktokshop.com</code> yang berstatus 200 → klik kanan →
        Copy → <strong>Copy as cURL (bash)</strong>, lalu tempel di bawah. Cookie dan token dibersihkan <strong>di browser Anda</strong> sebelum
        disimpan; periksa pratinjaunya.
      </p>
      <label>Tempel cURL di sini
        <textarea rows={6} value={text} onChange={(e) => { setText(e.target.value); setPreview(""); }} spellCheck={false} />
      </label>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="secondary" disabled={!text.trim()} onClick={clean}>Bersihkan dan lihat pratinjau</button>
        <button disabled={!preview || busy || !!err} onClick={save}>{busy ? "Menyimpan..." : "Simpan contoh"}</button>
      </div>
      {preview && (
        <>
          <p className="small" style={{ marginBottom: 4 }}>Pratinjau (yang akan disimpan):</p>
          <pre className="preview">{preview}</pre>
        </>
      )}
      {msg && <p className="small" style={{ color: "var(--ok)" }}>{msg}</p>}
      {err && <p className="small" style={{ color: "var(--bad)" }}>{err}</p>}

      {list.length > 0 && (
        <>
          <h2>Contoh tersimpan</h2>
          {list.map((s) => (
            <div key={s.id} className="small" style={{ marginBottom: 6 }}>
              {new Date(s.created_at).toLocaleString("id-ID")} · {num(s.content.length)} karakter{" "}
              <button className="link" onClick={() => remove(s.id)}>hapus</button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <AuthGate allow={["admin"]}>
      <h1>Pengaturan sesi</h1>
      <CookieCard
        name="tiktok_partner_cookie"
        title="Cookie TikTok Partner Center"
        hint="Dipakai workflow n8n untuk menarik produk campaign dan kontak. Disimpan terenkripsi (Supabase Vault) dan hanya bisa dibaca oleh n8n. Ambil dari F12 → Network → permintaan ke api-partner-sg.tiktokshop.com → Request Headers → baris Cookie (salin seluruh nilainya)."
      />
      <SampleCard />
    </AuthGate>
  );
}
