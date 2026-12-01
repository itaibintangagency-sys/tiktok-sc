"use client";
import { getSupabase } from "./supabase";

/** Panggil route /api/bq-query (query tetap di server). Mengembalikan { data, error } seperti Supabase. */
export async function bqQuery(body) {
  try {
    const { data: s } = await getSupabase().auth.getSession();
    const res = await fetch("/api/bq-query", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${s.session?.access_token}` },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return { data: null, error: { message: j.error || `HTTP ${res.status}` } };
    return { data: j.rows, error: null };
  } catch (e) {
    return { data: null, error: { message: String(e.message || e) } };
  }
}
