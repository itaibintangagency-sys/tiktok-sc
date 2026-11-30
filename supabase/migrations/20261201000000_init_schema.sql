-- Skema awal: database toko, produk, dan performa (TikTok dulu, Shopee menyusul).
-- Semua tabel memakai RLS. Penulisan data order hanya lewat fungsi ingest (migrasi berikutnya).

-- =========================
-- Schema privat (tidak diekspos ke API)
-- =========================
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- =========================
-- Peran pengguna
-- =========================
create table public.user_role (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  role       text not null check (role in ('admin', 'data', 'viewer')),
  created_at timestamptz not null default now()
);
comment on table public.user_role is 'Peran akses: admin (kelola), data (upload + lihat), viewer (lihat).';

create function private.user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.user_role where user_id = (select auth.uid())
$$;
revoke all on function private.user_role() from public, anon;
grant execute on function private.user_role() to authenticated;

-- =========================
-- Brand dan toko
-- =========================
create table public.brand (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  created_at timestamptz not null default now()
);
comment on table public.brand is 'Brand. Awalnya 1 toko = 1 brand; pemetaan diisi setelah daftar dari tim tersedia.';

create table public.shop (
  platform    text not null default 'tiktok' check (platform in ('tiktok', 'shopee')),
  shop_code   text not null,
  shop_name   text,
  brand_id    uuid references public.brand(id) on delete set null,
  shop_type   text,
  city        text,
  shop_rating numeric(3, 1),
  first_seen  date,
  last_seen   date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (platform, shop_code)
);
comment on table public.shop is 'Toko. Kunci = shop_code (nama toko bisa berubah).';
create index shop_brand_idx on public.shop (brand_id);

create table public.shop_name_history (
  platform   text not null,
  shop_code  text not null,
  shop_name  text not null,
  first_seen date,
  last_seen  date,
  primary key (platform, shop_code, shop_name),
  foreign key (platform, shop_code) references public.shop (platform, shop_code) on delete cascade
);

-- =========================
-- Produk
-- =========================
create table public.product (
  platform        text not null default 'tiktok' check (platform in ('tiktok', 'shopee')),
  product_id      text not null,
  shop_code       text,
  product_name    text,
  category_l1     text,
  category_l2     text,
  category_l3     text,
  category_source text check (category_source in ('scrape', 'classifier', 'manual')),
  price           numeric(18, 2),
  image_url       text,
  enriched_at     timestamptz,
  first_seen      date,
  last_seen       date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (platform, product_id),
  foreign key (platform, shop_code) references public.shop (platform, shop_code) on delete set null (shop_code)
);
create index product_shop_idx on public.product (platform, shop_code);

-- =========================
-- Riwayat upload
-- =========================
create table public.upload_batch (
  id               uuid primary key default gen_random_uuid(),
  source           text not null check (source in ('MCN', 'TAP')),
  file_name        text not null,
  file_size        bigint,
  header_version   text,
  period_start     date,
  period_end       date,
  client_row_count integer,
  client_gmv       numeric(20, 2),
  row_count        integer,
  order_count      integer,
  total_gmv        numeric(20, 2),
  status           text not null default 'uploading'
                   check (status in ('uploading', 'validating', 'loaded', 'failed', 'rejected')),
  error            text,
  uploaded_by      uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  finished_at      timestamptz
);
comment on column public.upload_batch.client_row_count is 'Jumlah baris menurut file (dihitung di browser), untuk rekonsiliasi.';
comment on column public.upload_batch.client_gmv is 'Total Commission GMV menurut file (dihitung di browser), untuk rekonsiliasi.';
comment on column public.upload_batch.row_count is 'Jumlah baris yang benar-benar tersimpan (dihitung di server).';
create index upload_batch_created_idx on public.upload_batch (created_at desc);

-- =========================
-- Order (satu baris per Order ID + SKU ID per sumber)
-- =========================
create table public.order_line (
  source                      text not null check (source in ('MCN', 'TAP')),
  order_id                    text not null,
  sku_id                      text not null,
  platform                    text not null default 'tiktok',
  product_id                  text not null,
  shop_code                   text not null,
  creator_username            text,
  order_type                  text,
  content_type                text,
  settlement_status           text not null,
  refunded                    boolean not null default false,
  price                       numeric(18, 2),
  quantity                    integer,
  commission_gmv              numeric(18, 2) not null default 0,
  est_base_commission         numeric(18, 2),
  commission_base             numeric(18, 2),
  agency_earnings             numeric(18, 2),
  agency_earnings_before_tax  numeric(18, 2),
  creator_earnings            numeric(18, 2),
  est_partner_commission      numeric(18, 2),
  est_creator_commission      numeric(18, 2),
  partner_commission          numeric(18, 2),
  creator_commission          numeric(18, 2),
  invitation_id               text,
  payment_status              text,
  time_created                timestamp not null,
  time_delivered              timestamp,
  order_date                  date generated always as (time_created::date) stored,
  batch_id                    uuid references public.upload_batch(id) on delete set null,
  updated_at                  timestamptz not null default now(),
  primary key (source, order_id, sku_id)
);
comment on table public.order_line is 'Status settle disimpan per sumber (MCN dan TAP menilai status berbeda); jangan digabung.';
comment on column public.order_line.time_created is 'Waktu lokal WIB sesuai laporan (tanpa zona waktu).';
create index order_line_shop_date_idx on public.order_line (shop_code, order_date);
create index order_line_date_idx on public.order_line (order_date);
create index order_line_batch_idx on public.order_line (batch_id);

-- =========================
-- Ringkasan performa per toko
-- =========================
create table public.shop_perf_period (
  platform         text not null default 'tiktok',
  shop_code        text not null,
  source           text not null check (source in ('MCN', 'TAP')),
  period_type      text not null check (period_type in ('week', 'month')),
  period_start     date not null,
  order_count      integer not null default 0,
  line_count       integer not null default 0,
  gmv              numeric(20, 2) not null default 0,
  gmv_settled      numeric(20, 2) not null default 0,
  gmv_pending      numeric(20, 2) not null default 0,
  gmv_ineligible   numeric(20, 2) not null default 0,
  gmv_unpaid       numeric(20, 2) not null default 0,
  agency_earnings  numeric(20, 2),
  creator_earnings numeric(20, 2),
  refunded_lines   integer not null default 0,
  updated_at       timestamptz not null default now(),
  primary key (platform, shop_code, source, period_type, period_start)
);
create index shop_perf_period_idx on public.shop_perf_period (period_type, period_start);

-- =========================
-- Log skrip
-- =========================
create table public.scrape_run (
  id            bigint generated always as identity primary key,
  job           text not null,
  status        text not null default 'running'
                check (status in ('running', 'ok', 'failed', 'paused_captcha', 'cookie_expired')),
  rows_written  integer,
  message       text,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz
);
create index scrape_run_started_idx on public.scrape_run (started_at desc);

-- =========================
-- RLS
-- =========================
alter table public.user_role enable row level security;

create policy user_role_select on public.user_role for select to authenticated
  using (user_id = (select auth.uid()) or (select private.user_role()) = 'admin');
create policy user_role_admin_write on public.user_role for all to authenticated
  using ((select private.user_role()) = 'admin')
  with check ((select private.user_role()) = 'admin');

do $$
declare t text;
begin
  foreach t in array array[
    'upload_batch', 'order_line', 'shop', 'shop_name_history',
    'brand', 'product', 'shop_perf_period', 'scrape_run'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select private.user_role()) in (''admin'', ''data'', ''viewer''))',
      t || '_read', t);
  end loop;
end $$;

-- Upload: peran data/admin membuat batch miliknya; admin boleh mengubah semua.
create policy upload_batch_insert on public.upload_batch for insert to authenticated
  with check ((select private.user_role()) in ('admin', 'data') and uploaded_by = (select auth.uid()));
create policy upload_batch_update on public.upload_batch for update to authenticated
  using ((select private.user_role()) = 'admin'
         or ((select private.user_role()) = 'data' and uploaded_by = (select auth.uid())))
  with check ((select private.user_role()) = 'admin'
         or ((select private.user_role()) = 'data' and uploaded_by = (select auth.uid())));

-- Pemetaan brand: hanya admin.
create policy brand_admin_write on public.brand for all to authenticated
  using ((select private.user_role()) = 'admin')
  with check ((select private.user_role()) = 'admin');
create policy shop_admin_update on public.shop for update to authenticated
  using ((select private.user_role()) = 'admin')
  with check ((select private.user_role()) = 'admin');

-- Hak akses dasar: anon tidak punya akses; pengguna login tidak boleh truncate dsb.
revoke all on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
