"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import AuthGate from "../../components/AuthGate";
import { getSupabase } from "../../lib/supabase";
import { recomputeSummary, runUpload } from "../../lib/uploader";
import { num, rp } from "../../lib/format";

const STATUS_LABEL = { menunggu: "Menunggu", berjalan: "Berjalan", cocok: "Berhasil & cocok", tidakcocok: "Tidak cocok", gagal: "Gagal", dilewati: "Dilewati" };

function UploadInner() {
  const [queue, setQueue] = useState([]); // {file, status, result, error}
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState(-1);
  const [progress, setProgress] = useState(null);
  const [history, setHistory] = useState([]);
  const stopRef = useRef(false);
  const [recalc, setRecalc] = useState({ id: null, msg: "", err: false });

  async function hitungUlang(b) {
    setRecalc({ id: b.id, msg: "Memulai...", err: false });
    try {
      await recomputeSummary(b.source, b.period_start, b.period_end, (m) => setRecalc({ id: b.id, msg: m, err: false }));
      setRecalc({ id: b.id, msg: "Selesai.", err: false });
      await getSupabase().from("upload_batch").update({ error: null }).eq("id", b.id);
      loadHistory();
    } catch (e) {
      setRecalc({ id: b.id, msg: String(e.message || e), err: true });
    }
  }

  const loadHistory = useCallback(async () => {
    const { data } = await getSupabase()
      .from("upload_batch")
      .select("id,source,file_name,header_version,period_start,period_end,row_count,order_count,total_gmv,status,error,created_at")
      .order("created_at", { ascending: false })
      .limit(30);
    setHistory(data || []);
  }, []);

  useEffect(() => { loadHistory(); }, [loadHistory]);

  function pick(e) {
    const files = Array.from(e.target.files || []);
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    setQueue(files.map((file) => ({ file, status: "menunggu", result: null, error: "" })));
    setProgress(null);
  }

  const patch = (i, p) => setQueue((q) => q.map((it, idx) => (idx === i ? { ...it, ...p } : it)));

  async function start() {
    stopRef.current = false;
    setBusy(true);
    for (let i = 0; i < queue.length; i++) {
      if (queue[i].status === "cocok") continue; // sudah selesai pada putaran sebelumnya
      if (stopRef.current) { patch(i, { status: "dilewati" }); continue; }
      setCurrent(i);
      patch(i, { status: "berjalan", error: "", result: null });
      try {
        const res = await runUpload(queue[i].file, setProgress);
        patch(i, { status: res.ok ? "cocok" : "tidakcocok", result: res });
      } catch (e) {
        patch(i, { status: "gagal", error: String(e.message || e) });
      }
      loadHistory();
    }
    setCurrent(-1);
    setBusy(false);
    setProgress(null);
  }

  const done = queue.filter((q) => ["cocok", "tidakcocok", "gagal", "dilewati"].includes(q.status)).length;
  const canStart = queue.length > 0 && !busy && queue.some((q) => q.status !== "cocok");

  return (
    <>
      <h1>Upload laporan</h1>
      <div className="card">
        <p className="muted small" style={{ marginTop: 0 }}>
          Pilih satu atau banyak file CSV mentah langsung dari dashboard TikTok (MCN atau TAP). Jangan dibuka atau disimpan ulang
          di Excel/Sheets dulu. Jenis laporan dikenali otomatis dari kolomnya. File diproses satu per satu menurut urutan nama.
          File yang sama boleh diunggah ulang tanpa membuat data ganda.
        </p>
        <div className="row">
          <label>File CSV (boleh banyak)
            <input type="file" multiple accept=".csv,text/csv" disabled={busy} onChange={pick} />
          </label>
          <button disabled={!canStart} onClick={start}>
            {busy ? "Mengunggah..." : queue.some((q) => q.status === "gagal" || q.status === "tidakcocok" || q.status === "dilewati") ? "Ulangi yang belum berhasil" : `Mulai upload${queue.length > 1 ? ` (${queue.length} file)` : ""}`}
          </button>
          {busy && <button className="secondary" onClick={() => { stopRef.current = true; }}>Berhenti setelah file ini</button>}
        </div>
        {busy && progress && (
          <>
            <div className="bar"><div style={{ width: `${progress.percent}%` }} /></div>
            <p className="small">
              File {current + 1} dari {queue.length}: <strong>{queue[current]?.file.name}</strong><br />
              {progress.stage} · {progress.percent}%{progress.rows ? ` · ${num(progress.rows)} baris dibaca, ${num(progress.sent)} tersimpan` : ""}
            </p>
            <p className="muted small">Jangan tutup atau muat ulang halaman ini sampai semua file selesai.</p>
          </>
        )}
      </div>

      {queue.length > 0 && (
        <>
          <h2>Antrean ({done}/{queue.length} selesai)</h2>
          <div className="tablewrap">
            <table>
              <thead><tr><th>File</th><th>Ukuran</th><th>Sumber</th><th>Baris</th><th>Order</th><th>GMV</th><th>Status</th></tr></thead>
              <tbody>
                {queue.map((q, i) => (
                  <tr key={q.file.name + i} title={q.error || q.result?.error || ""}>
                    <td>{q.file.name}</td>
                    <td>{(q.file.size / 1048576).toFixed(1)} MB</td>
                    <td>{q.result?.source ?? "-"}</td>
                    <td>{q.result ? num(q.result.row_count) : "-"}</td>
                    <td>{q.result ? num(q.result.order_count) : "-"}</td>
                    <td>{q.result ? rp(q.result.total_gmv) : "-"}</td>
                    <td><span className={`tag ${q.status}`}>{STATUS_LABEL[q.status]}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {queue.filter((q) => q.error || q.result?.error || q.result?.refresh_warning).map((q, i) => (
            <div key={i} className={`card small ${q.result?.refresh_warning && !q.error && !q.result?.error ? "warn" : "err"}`}>
              <strong>{q.file.name}:</strong> {q.error || q.result.error || q.result.refresh_warning}
            </div>
          ))}
        </>
      )}

      <h2>Riwayat upload</h2>
      <div className="tablewrap">
        <table>
          <thead><tr><th>File</th><th>Sumber</th><th>Periode</th><th>Baris</th><th>Order</th><th>GMV</th><th>Status</th><th>Ringkasan</th></tr></thead>
          <tbody>
            {history.map((b) => (
              <tr key={b.id} title={b.error || ""}>
                <td>{b.file_name}</td><td>{b.source}</td>
                <td>{b.period_start ? `${b.period_start} s.d. ${b.period_end}` : "-"}</td>
                <td>{num(b.row_count)}</td><td>{num(b.order_count)}</td><td>{rp(b.total_gmv)}</td>
                <td><span className={`tag ${b.status}`}>{b.status}</span></td>
                <td>
                  {b.status === "loaded" && b.period_start ? (
                    <>
                      <button className="link" disabled={busy || recalc.id === b.id && !recalc.err && recalc.msg !== "Selesai."} onClick={() => hitungUlang(b)}>
                        {b.error ? "Hitung ulang (belum lengkap)" : "Hitung ulang"}
                      </button>
                      {recalc.id === b.id && <div className="small" style={{ color: recalc.err ? "var(--bad)" : "var(--ok)", whiteSpace: "normal" }}>{recalc.msg}</div>}
                    </>
                  ) : "-"}
                </td>
              </tr>
            ))}
            {history.length === 0 && <tr><td colSpan={8} className="muted">Belum ada upload.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function UploadPage() {
  return <AuthGate allow={["admin", "data"]}><UploadInner /></AuthGate>;
}
