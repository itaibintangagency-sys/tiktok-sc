"use client";
import { useCallback, useEffect, useState } from "react";
import AuthGate from "../../components/AuthGate";
import { getSupabase } from "../../lib/supabase";
import { runUpload } from "../../lib/uploader";
import { num, rp } from "../../lib/format";

function UploadInner() {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [history, setHistory] = useState([]);

  const loadHistory = useCallback(async () => {
    const { data } = await getSupabase()
      .from("upload_batch")
      .select("id,source,file_name,header_version,period_start,period_end,row_count,order_count,total_gmv,status,error,created_at")
      .order("created_at", { ascending: false })
      .limit(20);
    setHistory(data || []);
  }, []);

  useEffect(() => { loadHistory(); }, [loadHistory]);

  async function start() {
    setBusy(true); setError(""); setResult(null); setProgress({ stage: "Memulai...", percent: 0 });
    try {
      const res = await runUpload(file, setProgress);
      setResult(res);
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setBusy(false);
      loadHistory();
    }
  }

  return (
    <>
      <h1>Upload laporan</h1>
      <div className="card">
        <p className="muted small" style={{ marginTop: 0 }}>
          Pilih file CSV mentah langsung dari dashboard TikTok (MCN atau TAP). Jangan dibuka atau disimpan ulang di Excel/Sheets
          dulu. Jenis laporan dikenali otomatis dari kolomnya. File yang sama boleh diunggah ulang tanpa membuat data ganda.
        </p>
        <div className="row">
          <label>File CSV
            <input type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => { setFile(e.target.files?.[0] || null); setResult(null); setError(""); }} />
          </label>
          <button disabled={!file || busy} onClick={start}>{busy ? "Mengunggah..." : "Mulai upload"}</button>
        </div>
        {file && <p className="muted small">{file.name} · {(file.size / 1048576).toFixed(1)} MB</p>}
        {progress && busy && (
          <>
            <div className="bar"><div style={{ width: `${progress.percent}%` }} /></div>
            <p className="small">{progress.stage} · {progress.percent}%{progress.rows ? ` · ${num(progress.rows)} baris dibaca, ${num(progress.sent)} tersimpan` : ""}</p>
            <p className="muted small">Jangan tutup halaman ini sampai selesai.</p>
          </>
        )}
      </div>

      {error && <div className="card err"><strong>Gagal.</strong> {error}</div>}

      {result && (
        <div className={`card ${result.ok ? "okbox" : "err"}`}>
          <strong>{result.ok ? "Berhasil dan cocok dengan file." : "Selesai tetapi angka tidak cocok."}</strong>
          <p className="small">
            {result.source} ({result.version}) · {num(result.row_count)} baris · {num(result.order_count)} order unik · GMV {rp(result.total_gmv)}
            · periode {result.period_start} s.d. {result.period_end}
          </p>
          <p className="small">Menurut file: {num(result.client_row_count)} baris · GMV {rp(result.client_gmv)}</p>
          {result.error && <p className="small">{result.error}</p>}
        </div>
      )}

      <h2>Riwayat upload</h2>
      <div className="tablewrap">
        <table>
          <thead><tr><th>File</th><th>Sumber</th><th>Periode</th><th>Baris</th><th>Order</th><th>GMV</th><th>Status</th></tr></thead>
          <tbody>
            {history.map((b) => (
              <tr key={b.id} title={b.error || ""}>
                <td>{b.file_name}</td><td>{b.source}</td>
                <td>{b.period_start ? `${b.period_start} s.d. ${b.period_end}` : "-"}</td>
                <td>{num(b.row_count)}</td><td>{num(b.order_count)}</td><td>{rp(b.total_gmv)}</td>
                <td><span className={`tag ${b.status}`}>{b.status}</span></td>
              </tr>
            ))}
            {history.length === 0 && <tr><td colSpan={7} className="muted">Belum ada upload.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function UploadPage() {
  return <AuthGate allow={["admin", "data"]}><UploadInner /></AuthGate>;
}
