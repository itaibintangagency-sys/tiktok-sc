"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSupabase } from "../lib/supabase";

/**
 * Membungkus halaman yang butuh login. `allow` = daftar peran yang boleh membuka halaman.
 * Data tetap dilindungi RLS di database; ini hanya untuk pengalaman pengguna.
 */
export default function AuthGate({ allow = ["admin", "data", "viewer"], children }) {
  const router = useRouter();
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    let alive = true;
    (async () => {
      const sb = getSupabase();
      const { data } = await sb.auth.getSession();
      if (!data.session) {
        router.replace("/login");
        return;
      }
      const { data: r } = await sb.from("user_role").select("role").eq("user_id", data.session.user.id).maybeSingle();
      if (alive) setState({ loading: false, email: data.session.user.email, role: r?.role ?? null });
    })();
    return () => { alive = false; };
  }, [router]);

  async function logout() {
    await getSupabase().auth.signOut();
    router.replace("/login");
  }

  if (state.loading) return <main className="wrap"><p className="muted">Memuat...</p></main>;

  const allowed = state.role && allow.includes(state.role);
  return (
    <>
      <header className="nav">
        <strong>tiktok-sc</strong>
        <nav>
          <Link href="/shops">Toko</Link>
          <Link href="/brands">Brand</Link>
          <Link href="/products">Produk</Link>
          <Link href="/creators">Kreator</Link>
          <Link href="/coverage">Kelengkapan</Link>
          {["admin", "data"].includes(state.role) && <Link href="/upload">Upload</Link>}
          {["admin", "data"].includes(state.role) && <Link href="/campaigns">Campaign</Link>}
          {state.role === "admin" && <Link href="/settings">Pengaturan</Link>}
        </nav>
        <span className="muted small">{state.email} · {state.role ?? "tanpa peran"}</span>
        <button className="link" onClick={logout}>Keluar</button>
      </header>
      <main className="wrap">
        {!state.role && (
          <div className="card warn">Akun ini belum diberi peran. Hubungi admin untuk mendapatkan akses.</div>
        )}
        {state.role && !allowed && <div className="card warn">Peran "{state.role}" tidak boleh membuka halaman ini.</div>}
        {allowed && children}
      </main>
    </>
  );
}
