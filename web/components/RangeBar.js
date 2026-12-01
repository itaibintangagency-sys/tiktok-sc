"use client";

export default function RangeBar({ source, setSource, r, children, note }) {
  return (
    <>
      <div className="card row">
        <label>Sumber
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="MCN">MCN</option><option value="TAP">TAP</option>
          </select>
        </label>
        <label>Dari<input type="date" value={r.from} min={r.range?.min_day} max={r.range?.max_day} onChange={(e) => r.setFrom(e.target.value)} /></label>
        <label>Sampai<input type="date" value={r.to} min={r.range?.min_day} max={r.range?.max_day} onChange={(e) => r.setTo(e.target.value)} /></label>
        {children}
        {r.range && <span className="muted small">Data tersedia: {r.range.min_day} s.d. {r.range.max_day}</span>}
      </div>
      {note && <p className="muted small">{note}</p>}
      {r.error && <div className="card err">{r.error}</div>}
      {!r.range && !r.error && <div className="card warn">Belum ada data {source}. Unggah laporan di menu Upload.</div>}
      {r.tooLong && <div className="card warn">Rentang {r.days} hari terlalu panjang untuk halaman ini. Pilih paling banyak {r.maxDays || 31} hari.</div>}
    </>
  );
}
