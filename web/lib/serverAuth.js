/** Pastikan pemanggil login dan memiliki salah satu peran yang diizinkan. Dipakai route API di server. */
export async function authorized(req, roles = ["admin", "data"]) {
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
  return roles.includes(row?.role);
}
