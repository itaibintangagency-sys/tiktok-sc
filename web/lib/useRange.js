"use client";
import { useEffect, useState } from "react";
import { getSupabase } from "./supabase";
import { addDays } from "./format";

/** Rentang data tersedia untuk sebuah sumber, dengan default 7 hari terakhir. */
export function useDataRange(source, opts = {}) {
  const [range, setRange] = useState(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      setError("");
      const { data, error } = opts.raw ? await getSupabase().rpc("raw_range") : await getSupabase().rpc("data_range", { p_source: source });
      if (!alive) return;
      if (error) { setError(error.message); return; }
      const r = data?.[0];
      if (!r?.max_day) { setRange(null); setFrom(""); setTo(""); return; }
      setRange(r);
      const start = addDays(r.max_day, -6);
      setFrom(start < r.min_day ? r.min_day : start);
      setTo(r.max_day);
    })();
    return () => { alive = false; };
  }, [source, opts.raw]);

  const days = from && to ? Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000) + 1 : 0;
  return { range, from, to, setFrom, setTo, error, days, tooLong: days > 31, valid: !!from && !!to && to >= from && days <= 31 };
}
