"use client";
import { createClient } from "@supabase/supabase-js";

let client = null;

/** Klien Supabase untuk browser. Hanya memakai kunci publik (publishable); data dilindungi RLS. */
export function getSupabase() {
  if (!client) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) {
      throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY belum diisi");
    }
    client = createClient(url, key);
  }
  return client;
}
