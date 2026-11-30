// Membersihkan perintah cURL dari data sesi sebelum disimpan. Dijalankan di browser,
// sehingga cookie dan token tidak pernah dikirim ke server.
const SENSITIVE_HEADER = /^(cookie|authorization|proxy-authorization|set-cookie|x-[\w-]*(token|csrf|auth|session|sign|bogus)[\w-]*)$/i;
const SENSITIVE_PARAM = /(token|bogus|signature|sign|verify|fp|ticket|session|secret|key|csrf)/i;
const SENSITIVE_JSON = /("[^"\\]*(?:token|cookie|password|secret|sign|session|ticket)[^"\\]*"\s*:\s*)"[^"]*"/gi;

export function redactCurl(text) {
  let s = String(text ?? "");
  // -b '...' / --cookie '...'
  s = s.replace(/(\s(?:-b|--cookie)\s+)(\$?'[^']*'|"[^"]*"|\S+)/g, "$1'XXX'");
  // -H 'nama: nilai'
  s = s.replace(/(-H\s+\$?)(['"])([^:'"\n]+):\s*([^'"]*)\2/g, (m, pre, q, name) =>
    SENSITIVE_HEADER.test(name.trim()) ? `${pre}${q}${name}: XXX${q}` : m);
  // parameter query yang menyerupai token/tanda tangan
  s = s.replace(/([?&])([A-Za-z0-9_\-.]+)=([^&'"\s]*)/g, (m, sep, name) =>
    SENSITIVE_PARAM.test(name) ? `${sep}${name}=XXX` : m);
  // isian JSON bersifat sensitif
  s = s.replace(SENSITIVE_JSON, '$1"XXX"');
  return s;
}

/** True bila teks masih tampak memuat cookie panjang setelah dibersihkan. */
export function stillLooksSensitive(redacted) {
  return /(sessionid|sid_tt|sid_guard|uid_tt)=[0-9a-f]{16,}/i.test(redacted);
}
