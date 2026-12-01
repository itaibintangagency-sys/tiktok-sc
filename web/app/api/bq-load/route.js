import { bqEnabled, loadRows } from "../../../lib/bigquery.js";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_ROWS = 6000;
const toInt = (v) => (v === null || v === undefined || v === "" ? null : Math.round(Number(v)));
// ID TikTok 19 digit melebihi batas angka JavaScript (2^53), jadi dikirim sebagai teks utuh (BigQuery menerima teks angka untuk INT64).
const toId = (v) => {
  const s = String(v ?? "").trim();
  if (!/^\d{1,19}$/.test(s)) throw new Error(`ID tidak valid: ${s.slice(0, 30)}`);
  return s;
};

/** Pastikan pemanggil login dan berperan admin/data. Mengembalikan true/false. */
async function authorized(req) {
  const auth = req.headers.get("authorization") || "";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!auth.startsWith("Bearer ") || !url || !key) return false;
  const h = { apikey: key, authorization: auth };
  const u = await fetch(`${url}/auth/v1/user`, { headers: h });
  if (!u.ok) return false;
  const { id } = await u.json();
  const r = await fetch(`${url}/rest/v1/user_role?user_id=eq.${id}&select=role`, { headers: h });
  if (!r.ok) return false;
  const [row] = await r.json();
  return ["admin", "data"].includes(row?.role);
}

export async function GET() {
  return Response.json({ enabled: bqEnabled() });
}

export async function POST(req) {
  if (!bqEnabled()) return Response.json({ error: "BigQuery belum dikonfigurasi (BQ_SERVICE_ACCOUNT_JSON)." }, { status: 503 });
  if (!(await authorized(req))) return Response.json({ error: "Tidak diizinkan." }, { status: 401 });
  try {
    const { source, clear = [], rows = [] } = await req.json();
    if (!["MCN", "TAP"].includes(source)) return Response.json({ error: "Sumber tidak valid." }, { status: 400 });
    if (!Array.isArray(rows) || rows.length > MAX_ROWS) return Response.json({ error: `Maksimal ${MAX_ROWS} baris per permintaan.` }, { status: 400 });
    if (!Array.isArray(clear) || clear.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) return Response.json({ error: "Tanggal tidak valid." }, { status: 400 });

    // Hanya menambah baris (tanpa DELETE, karena sandbox melarang DML). Duplikat akibat unggah ulang
    // dibuang oleh view order_line_latest (versi terbaru per source+order_id+sku_id).
    if (rows.length) {
      const now = new Date().toISOString();
      await loadRows(rows.map((r) => ({
        source,
        order_id: toId(r.order_id),
        sku_id: toId(r.sku_id),
        product_id: toId(r.product_id),
        product_name: r.product_name ?? null,
        shop_code: r.shop_code ?? null,
        shop_name: r.shop_name ?? null,
        creator_username: r.creator_username ?? null,
        order_type: r.order_type ?? null,
        content_type: r.content_type ?? null,
        settlement_status: r.settlement_status ?? null,
        refunded: ["yes", "true"].includes(String(r.refunded ?? "").toLowerCase()),
        price: toInt(r.price),
        quantity: toInt(r.quantity),
        commission_gmv: toInt(r.commission_gmv),
        agency_earnings: toInt(r.agency_earnings),
        creator_earnings: toInt(r.creator_earnings),
        time_created: r.time_created,
        order_date: String(r.time_created).slice(0, 10),
        loaded_at: now,
      })));
    }
    return Response.json({ ok: true, loaded: rows.length });
  } catch (e) {
    return Response.json({ error: String(e.message || e) }, { status: 500 });
  }
}
