"use client";
import { useEffect, useState } from "react";
import { getSupabase } from "./supabase";

/** Peran pengguna login ('admin' | 'data' | 'viewer' | null). */
export function useRole() {
  const [role, setRole] = useState(null);
  useEffect(() => {
    (async () => {
      const sb = getSupabase();
      const { data: u } = await sb.auth.getUser();
      if (!u?.user) return;
      const { data } = await sb.from("user_role").select("role").eq("user_id", u.user.id).maybeSingle();
      setRole(data?.role ?? null);
    })();
  }, []);
  return role;
}
