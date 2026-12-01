import crypto from "node:crypto";

// Klien BigQuery minimal (tanpa paket tambahan) untuk dipakai di server (route API).
// Kredensial: akun layanan (service account) dalam env BQ_SERVICE_ACCOUNT_JSON.

const LOCATION = process.env.BQ_LOCATION || "asia-southeast1";
export const BQ_PROJECT = process.env.BQ_PROJECT || "bintang-agency-n8n";
export const BQ_DATASET = process.env.BQ_DATASET || "tiktok_raw";
export const BQ_TABLE = "order_line";

export const bqEnabled = () => Boolean(process.env.BQ_SERVICE_ACCOUNT_JSON);

let cached = null; // { token, exp }

const b64url = (b) => Buffer.from(b).toString("base64url");

async function accessToken() {
  if (cached && cached.exp > Date.now() + 60000) return cached.token;
  const sa = JSON.parse(process.env.BQ_SERVICE_ACCOUNT_JSON);
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/bigquery",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const sig = crypto.createSign("RSA-SHA256").update(`${head}.${claim}`).sign(sa.private_key).toString("base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${sig}` }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Login BigQuery gagal: ${j.error_description || j.error || res.status}`);
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

async function api(path, init = {}) {
  const token = await accessToken();
  const res = await fetch(`https://bigquery.googleapis.com${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`BigQuery: ${j.error?.message || res.status}`);
  return j;
}

async function waitJob(jobId, maxMs = 45000) {
  const t0 = Date.now();
  for (;;) {
    const j = await api(`/bigquery/v2/projects/${BQ_PROJECT}/jobs/${jobId}?location=${LOCATION}`);
    if (j.status?.state === "DONE") {
      if (j.status.errorResult) throw new Error(`BigQuery: ${j.status.errorResult.message}`);
      return j;
    }
    if (Date.now() - t0 > maxMs) throw new Error("BigQuery: pekerjaan belum selesai (batas waktu).");
    await new Promise((r) => setTimeout(r, 700));
  }
}

/** Jalankan query berparameter (hanya SELECT yang dirakit di server) dan kembalikan array objek. */
export async function queryRows(sql, params = {}) {
  const queryParameters = Object.entries(params).map(([name, v]) => {
    const type = v instanceof Date ? "DATE" : typeof v === "number" ? "INT64" : "STRING";
    return { name, parameterType: { type }, parameterValue: { value: String(v) } };
  });
  let j = await api(`/bigquery/v2/projects/${BQ_PROJECT}/queries`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: sql, useLegacySql: false, location: LOCATION, timeoutMs: 40000, parameterMode: "NAMED", queryParameters, maximumBytesBilled: String(2 * 1024 ** 3) }),
  });
  if (j.jobComplete === false) {
    await waitJob(j.jobReference.jobId);
    j = await api(`/bigquery/v2/projects/${BQ_PROJECT}/queries/${j.jobReference.jobId}?location=${LOCATION}`);
  }
  const fields = j.schema?.fields || [];
  return (j.rows || []).map((r) => {
    const o = {};
    fields.forEach((f, i) => {
      const v = r.f[i].v;
      o[f.name] = v === null ? null : ["INTEGER", "FLOAT", "NUMERIC"].includes(f.type) ? Number(v) : v;
    });
    return o;
  });
}

/** Hapus baris sumber+tanggal tertentu (agar unggah ulang tidak menggandakan). */
export async function clearDates(source, dates) {
  if (!dates.length) return;
  const j = await api(`/bigquery/v2/projects/${BQ_PROJECT}/queries`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      query: `DELETE FROM \`${BQ_PROJECT}.${BQ_DATASET}.${BQ_TABLE}\` WHERE source = @s AND order_date IN UNNEST(@d)`,
      useLegacySql: false,
      location: LOCATION,
      timeoutMs: 40000,
      parameterMode: "NAMED",
      queryParameters: [
        { name: "s", parameterType: { type: "STRING" }, parameterValue: { value: source } },
        { name: "d", parameterType: { type: "ARRAY", arrayType: { type: "DATE" } }, parameterValue: { arrayValues: dates.map((x) => ({ value: x })) } },
      ],
    }),
  });
  if (j.jobComplete === false) await waitJob(j.jobReference.jobId);
}

/** Muat baris (sudah dalam bentuk objek tabel) lewat load job (gratis, bukan streaming). */
export async function loadRows(rows) {
  const boundary = `b${crypto.randomBytes(8).toString("hex")}`;
  const meta = {
    jobReference: { location: LOCATION },
    configuration: {
      load: {
        destinationTable: { projectId: BQ_PROJECT, datasetId: BQ_DATASET, tableId: BQ_TABLE },
        sourceFormat: "NEWLINE_DELIMITED_JSON",
        writeDisposition: "WRITE_APPEND",
      },
    },
  };
  const body = [
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n${rows.map((r) => JSON.stringify(r)).join("\n")}\r\n`,
    `--${boundary}--`,
  ].join("");
  const j = await api(`/upload/bigquery/v2/projects/${BQ_PROJECT}/jobs?uploadType=multipart`, {
    method: "POST",
    headers: { "content-type": `multipart/related; boundary=${boundary}` },
    body,
  });
  await waitJob(j.jobReference.jobId);
}
