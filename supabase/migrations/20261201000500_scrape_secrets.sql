-- Cookie sesi untuk workflow n8n disimpan di Supabase Vault (terenkripsi).
-- Nilainya TIDAK pernah dikembalikan ke browser: halaman web hanya bisa menyimpan dan melihat
-- ringkasan (panjang, kunci penting, perkiraan kedaluwarsa). Hanya service_role (n8n) yang bisa membacanya.

create function public.set_scrape_secret(p_name text, p_value text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role  text := private.user_role();
  v_id    uuid;
  v_clean text;
begin
  if v_role is distinct from 'admin' then
    raise exception 'hanya admin yang boleh menyimpan cookie' using errcode = '42501';
  end if;
  if p_name not in ('tiktok_partner_cookie', 'shopee_mcn_cookie') then
    raise exception 'nama rahasia tidak dikenal';
  end if;

  v_clean := regexp_replace(btrim(coalesce(p_value, '')), '^cookie:\s*', '', 'i');
  v_clean := regexp_replace(v_clean, '[\r\n]+', '', 'g');
  if length(v_clean) < 50 then
    raise exception 'isi terlalu pendek untuk sebuah cookie (% karakter)', length(v_clean);
  end if;
  if v_clean ~* '^curl\s' then
    raise exception 'yang ditempel adalah perintah cURL, bukan cookie';
  end if;

  select id into v_id from vault.secrets where name = p_name;
  if v_id is null then
    perform vault.create_secret(v_clean, p_name, 'Cookie sesi untuk workflow n8n');
  else
    perform vault.update_secret(v_id, v_clean, p_name, 'Cookie sesi untuk workflow n8n');
  end if;

  return jsonb_build_object('ok', true, 'panjang', length(v_clean));
end;
$$;

create function public.scrape_secret_info(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.user_role();
  r      record;
  m      text[];
  v_end  timestamptz;
begin
  if v_role is distinct from 'admin' then
    raise exception 'hanya admin' using errcode = '42501';
  end if;

  select s.updated_at, d.decrypted_secret as v
    into r
  from vault.secrets s
  join vault.decrypted_secrets d on d.id = s.id
  where s.name = p_name;

  if not found then
    return jsonb_build_object('tersimpan', false);
  end if;

  m := regexp_match(r.v, 'sid_guard=[^;]*?%7C(\d+)%7C(\d+)%7C');
  if m is not null then
    v_end := to_timestamp(m[1]::bigint + m[2]::bigint);
  end if;

  return jsonb_build_object(
    'tersimpan', true,
    'diperbarui', r.updated_at,
    'panjang', length(r.v),
    'jumlah_pasangan', array_length(string_to_array(r.v, ';'), 1),
    'ada_sessionid', position('sessionid=' in r.v) > 0,
    'ada_sid_tt', position('sid_tt=' in r.v) > 0,
    'ada_sid_guard', position('sid_guard=' in r.v) > 0,
    'ada_mstoken', position('msToken=' in r.v) > 0,
    'ada_ttwid', position('ttwid=' in r.v) > 0,
    'sesi_berakhir', v_end,
    'sesi_kedaluwarsa', coalesce(v_end < now(), null)
  );
end;
$$;

-- Dibaca n8n lewat service_role saat workflow berjalan.
create function public.get_scrape_secret(p_name text)
returns text
language sql
security definer
set search_path = ''
as $$
  select d.decrypted_secret
  from vault.decrypted_secrets d
  where d.name = p_name
$$;

revoke all on function public.set_scrape_secret(text, text) from public, anon;
revoke all on function public.scrape_secret_info(text) from public, anon;
revoke all on function public.get_scrape_secret(text) from public, anon, authenticated;
grant execute on function public.set_scrape_secret(text, text) to authenticated;
grant execute on function public.scrape_secret_info(text) to authenticated;
grant execute on function public.get_scrape_secret(text) to service_role;

-- Contoh permintaan (cURL) yang sudah dibersihkan dari cookie/token, untuk menyesuaikan workflow.
create table public.scrape_sample (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  content    text not null check (length(content) <= 100000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.scrape_sample enable row level security;
create policy scrape_sample_admin on public.scrape_sample for all to authenticated
  using ((select private.user_role()) = 'admin')
  with check ((select private.user_role()) = 'admin' and created_by = (select auth.uid()));
grant select, insert, delete on public.scrape_sample to authenticated;
grant all on public.scrape_sample to service_role;
revoke all on public.scrape_sample from anon;
