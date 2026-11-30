-- Hak akses dasar. RLS tetap membatasi baris; grant ini hanya membuka jalur ke tabel.
-- Project ini tidak memberi hak otomatis pada tabel baru, jadi semuanya eksplisit.

grant usage on schema public to authenticated, service_role;

-- Pengguna login: baca semua (dibatasi RLS per peran), tulis terbatas.
grant select on
  public.user_role, public.brand, public.shop, public.shop_name_history, public.product,
  public.upload_batch, public.order_line, public.shop_perf_daily, public.scrape_run
to authenticated;

grant insert, update on public.upload_batch to authenticated;      -- RLS: data/admin
grant insert, update, delete on public.brand to authenticated;     -- RLS: admin
grant update on public.shop to authenticated;                      -- RLS: admin (pemetaan brand)
grant insert, update, delete on public.user_role to authenticated; -- RLS: admin

-- service_role (n8n dan skrip): akses penuh, melewati RLS.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
