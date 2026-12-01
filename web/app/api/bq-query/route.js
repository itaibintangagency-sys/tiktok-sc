import { bqEnabled, queryRows, BQ_PROJECT, BQ_DATASET } from "../../../lib/bigquery.js";
import { authorized } from "../../../lib/serverAuth.js";

export const runtime = "nodejs";
export const maxDuration = 60;

const V = `\`${BQ_PROJECT}.${BQ_DATASET}.order_line_latest\``;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Hanya query yang sudah ditentukan di sini yang bisa dijalankan; pemanggil tidak bisa mengirim SQL sendiri.
const QUERIES = {
  range: () => ({
    sql: `SELECT MIN(order_date) AS min_day, MAX(order_date) AS max_day FROM ${V} WHERE source = @source`,
  }),
  products: () => ({
    sql: `SELECT CAST(product_id AS STRING) AS product_id, ANY_VALUE(product_name) AS product_name, shop_code, ANY_VALUE(shop_name) AS shop_name,
            COUNT(DISTINCT order_id) AS order_count, SUM(quantity) AS quantity, SUM(commission_gmv) AS gmv,
            SUM(IF(settlement_status = 'Settled', commission_gmv, 0)) AS gmv_settled
          FROM ${V} WHERE source = @source AND order_date BETWEEN DATE(@from) AND DATE(@to)
          GROUP BY product_id, shop_code ORDER BY gmv DESC LIMIT @limit`,
  }),
  creators: () => ({
    sql: `SELECT creator_username, COUNT(DISTINCT order_id) AS order_count, COUNT(DISTINCT shop_code) AS shop_count,
            COUNT(DISTINCT product_id) AS product_count, SUM(commission_gmv) AS gmv,
            SUM(IF(settlement_status = 'Settled', commission_gmv, 0)) AS gmv_settled,
            SUM(IF(content_type = 'Livestream', commission_gmv, 0)) AS livestream_gmv,
            SUM(agency_earnings) AS agency_earnings, SUM(creator_earnings) AS creator_earnings
          FROM ${V} WHERE source = @source AND order_date BETWEEN DATE(@from) AND DATE(@to) AND creator_username IS NOT NULL
          GROUP BY creator_username ORDER BY gmv DESC LIMIT @limit`,
  }),
};

export async function POST(req) {
  if (!bqEnabled()) return Response.json({ error: "BigQuery belum dikonfigurasi." }, { status: 503 });
  if (!(await authorized(req, ["admin", "data", "viewer"]))) return Response.json({ error: "Tidak diizinkan." }, { status: 401 });
  try {
    const { kind, source, from, to, limit } = await req.json();
    if (!QUERIES[kind]) return Response.json({ error: "Jenis query tidak dikenal." }, { status: 400 });
    if (!["MCN", "TAP"].includes(source)) return Response.json({ error: "Sumber tidak valid." }, { status: 400 });
    const params = { source };
    if (kind !== "range") {
      if (!DATE_RE.test(from || "") || !DATE_RE.test(to || "") || to < from) return Response.json({ error: "Tanggal tidak valid." }, { status: 400 });
      params.from = from;
      params.to = to;
      params.limit = Math.min(Math.max(Number(limit) || 300, 1), 1000);
    }
    const rows = await queryRows(QUERIES[kind]().sql, params);
    return Response.json({ rows });
  } catch (e) {
    return Response.json({ error: String(e.message || e) }, { status: 500 });
  }
}
