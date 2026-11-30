"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { getSupabase } from "../../lib/supabase";

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await getSupabase().auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) setError("Email atau kata sandi salah.");
    else router.replace("/shops");
  }

  return (
    <main className="wrap" style={{ maxWidth: 420 }}>
      <h1>Masuk</h1>
      <form className="card" onSubmit={submit}>
        <div className="row" style={{ flexDirection: "column", alignItems: "stretch" }}>
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
          <label>Kata sandi<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
          <button disabled={busy}>{busy ? "Memeriksa..." : "Masuk"}</button>
        </div>
        {error && <p style={{ color: "var(--bad)" }}>{error}</p>}
      </form>
      <p className="muted small">Hanya untuk tim data. Hubungi admin jika belum punya akses.</p>
    </main>
  );
}
