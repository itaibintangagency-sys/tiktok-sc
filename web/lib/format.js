const nf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });

export function rp(n) {
  if (n === null || n === undefined || n === "") return "-";
  return "Rp " + nf.format(Number(n));
}

export function num(n) {
  if (n === null || n === undefined || n === "") return "-";
  return nf.format(Number(n));
}

export function pct(part, whole) {
  const w = Number(whole);
  if (!w) return "-";
  return (100 * Number(part) / w).toFixed(1) + "%";
}

export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function missingDays(days, from, to) {
  const have = new Set(days);
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (!have.has(d)) out.push(d);
  return out;
}
