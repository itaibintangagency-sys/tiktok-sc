-- Fungsi ingest: browser mengirim potongan baris (maks 5000), server memeriksa dan upsert.
-- Ringkasan performa memakai tabel harian supaya penjumlahan per minggu/bulan cepat dan tidak
-- menyentuh batas waktu pernyataan (8 detik) pada API.

-- Ganti ringkasan mingguan/bulanan dengan harian (tabel masih kosong).
drop table if exists public.shop_perf_period;

create table public.shop_perf_daily (
  platform         text not null default 'tiktok',
  shop_code        text not null,
  source           text not null check (source in ('MCN', 'TAP')),
  day              date not null,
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
  primary key (platform, shop_code, source, day)
);
comment on table public.shop_perf_daily is
  'Ringkasan harian per toko. Order dihitung pada hari order dibuat, jadi order_count bisa dijumlahkan antar hari.';
create index shop_perf_daily_day_idx on public.shop_perf_daily (day);

alter table public.shop_perf_daily enable row level security;
create policy shop_perf_daily_read on public.shop_perf_daily for select to authenticated
  using ((select private.user_role()) in ('admin', 'data', 'viewer'));
revoke all on public.shop_perf_daily from anon;
revoke truncate, references, trigger on public.shop_perf_daily from authenticated;

-- =========================
-- Ingest satu potongan baris
-- =========================
create function public.ingest_order_chunk(p_batch uuid, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.user_role();
  v_src  text;
  v_bad  integer;
  v_n    integer;
begin
  if v_role is null or v_role not in ('admin', 'data') then
    raise exception 'tidak punya izin upload' using errcode = '42501';
  end if;

  select b.source into v_src
  from public.upload_batch b
  where b.id = p_batch
    and b.status = 'uploading'
    and (v_role = 'admin' or b.uploaded_by = (select auth.uid()));
  if v_src is null then
    raise exception 'batch tidak ditemukan atau sudah ditutup';
  end if;

  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 5000 then
    raise exception 'rows harus array berisi 1 sampai 5000 baris';
  end if;

  drop table if exists pg_temp._src;
  create temp table _src on commit drop as
  select distinct on (r.order_id, r.sku_id) r.*
  from jsonb_to_recordset(p_rows) as r(
    order_id text, sku_id text, product_id text, product_name text,
    shop_code text, shop_name text, creator_username text, order_type text,
    content_type text, settlement_status text, refunded text, price text,
    quantity text, commission_gmv text, est_base_commission text, commission_base text,
    agency_earnings text, agency_earnings_before_tax text, creator_earnings text,
    est_partner_commission text, est_creator_commission text, partner_commission text,
    creator_commission text, invitation_id text, payment_status text,
    time_created text, time_delivered text)
  order by r.order_id, r.sku_id, r.time_created desc;

  select count(*) into v_bad from pg_temp._src
  where coalesce(order_id, '') = '' or coalesce(sku_id, '') = '' or coalesce(product_id, '') = ''
     or coalesce(shop_code, '') = '' or coalesce(settlement_status, '') = ''
     or coalesce(time_created, '') = '';
  if v_bad > 0 then
    raise exception '% baris tidak punya kolom wajib (order, sku, produk, toko, status, waktu)', v_bad;
  end if;

  -- toko dan riwayat nama (harus lebih dulu: produk mengacu ke toko)
  insert into public.shop (platform, shop_code, shop_name, first_seen, last_seen)
  select 'tiktok', x.shop_code, x.shop_name, x.d_min, x.d_max
  from (
    select distinct on (shop_code) shop_code, nullif(shop_name, '') as shop_name,
           min(time_created::date) over (partition by shop_code) as d_min,
           max(time_created::date) over (partition by shop_code) as d_max
    from pg_temp._src order by shop_code, time_created desc
  ) x
  on conflict (platform, shop_code) do update set
    shop_name  = case when excluded.shop_name is not null
                       and excluded.last_seen >= coalesce(public.shop.last_seen, date '-infinity')
                      then excluded.shop_name else public.shop.shop_name end,
    first_seen = least(public.shop.first_seen, excluded.first_seen),
    last_seen  = greatest(public.shop.last_seen, excluded.last_seen),
    updated_at = now();

  insert into public.shop_name_history (platform, shop_code, shop_name, first_seen, last_seen)
  select 'tiktok', shop_code, shop_name, min(time_created::date), max(time_created::date)
  from pg_temp._src where coalesce(shop_name, '') <> ''
  group by shop_code, shop_name
  on conflict (platform, shop_code, shop_name) do update set
    first_seen = least(public.shop_name_history.first_seen, excluded.first_seen),
    last_seen  = greatest(public.shop_name_history.last_seen, excluded.last_seen);

  insert into public.product (platform, product_id, shop_code, product_name, price, first_seen, last_seen)
  select 'tiktok', x.product_id, x.shop_code, x.product_name, x.price, x.d_min, x.d_max
  from (
    select distinct on (product_id) product_id, shop_code,
           nullif(product_name, '') as product_name,
           nullif(price, '')::numeric as price,
           min(time_created::date) over (partition by product_id) as d_min,
           max(time_created::date) over (partition by product_id) as d_max
    from pg_temp._src order by product_id, time_created desc
  ) x
  on conflict (platform, product_id) do update set
    shop_code    = excluded.shop_code,
    product_name = coalesce(excluded.product_name, public.product.product_name),
    price        = coalesce(excluded.price, public.product.price),
    first_seen   = least(public.product.first_seen, excluded.first_seen),
    last_seen    = greatest(public.product.last_seen, excluded.last_seen),
    updated_at   = now();

  insert into public.order_line (
    source, order_id, sku_id, product_id, shop_code, creator_username, order_type, content_type,
    settlement_status, refunded, price, quantity, commission_gmv, est_base_commission, commission_base,
    agency_earnings, agency_earnings_before_tax, creator_earnings, est_partner_commission,
    est_creator_commission, partner_commission, creator_commission, invitation_id, payment_status,
    time_created, time_delivered, batch_id, updated_at)
  select
    v_src, s.order_id, s.sku_id, s.product_id, s.shop_code, nullif(s.creator_username, ''),
    nullif(s.order_type, ''), nullif(s.content_type, ''), s.settlement_status,
    lower(coalesce(s.refunded, '')) in ('yes', 'true'),
    nullif(s.price, '')::numeric, nullif(s.quantity, '')::numeric::integer,
    coalesce(nullif(s.commission_gmv, '')::numeric, 0),
    nullif(s.est_base_commission, '')::numeric, nullif(s.commission_base, '')::numeric,
    nullif(s.agency_earnings, '')::numeric, nullif(s.agency_earnings_before_tax, '')::numeric,
    nullif(s.creator_earnings, '')::numeric, nullif(s.est_partner_commission, '')::numeric,
    nullif(s.est_creator_commission, '')::numeric, nullif(s.partner_commission, '')::numeric,
    nullif(s.creator_commission, '')::numeric, nullif(s.invitation_id, ''), nullif(s.payment_status, ''),
    s.time_created::timestamp, nullif(s.time_delivered, '')::timestamp, p_batch, now()
  from pg_temp._src s
  on conflict (source, order_id, sku_id) do update set
    product_id = excluded.product_id, shop_code = excluded.shop_code,
    creator_username = excluded.creator_username, order_type = excluded.order_type,
    content_type = excluded.content_type, settlement_status = excluded.settlement_status,
    refunded = excluded.refunded, price = excluded.price, quantity = excluded.quantity,
    commission_gmv = excluded.commission_gmv, est_base_commission = excluded.est_base_commission,
    commission_base = excluded.commission_base, agency_earnings = excluded.agency_earnings,
    agency_earnings_before_tax = excluded.agency_earnings_before_tax,
    creator_earnings = excluded.creator_earnings, est_partner_commission = excluded.est_partner_commission,
    est_creator_commission = excluded.est_creator_commission, partner_commission = excluded.partner_commission,
    creator_commission = excluded.creator_commission, invitation_id = excluded.invitation_id,
    payment_status = excluded.payment_status, time_created = excluded.time_created,
    time_delivered = excluded.time_delivered, batch_id = excluded.batch_id, updated_at = now();
  get diagnostics v_n = row_count;

  return v_n;
end;
$$;

-- =========================
-- Tutup upload: hitung ulang dari database dan cocokkan dengan angka dari file
-- =========================
create function public.finalize_upload(p_batch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role   text := private.user_role();
  b        public.upload_batch%rowtype;
  v_rows   integer;
  v_orders integer;
  v_gmv    numeric;
  v_min    date;
  v_max    date;
  v_ok     boolean;
  v_err    text;
begin
  if v_role is null or v_role not in ('admin', 'data') then
    raise exception 'tidak punya izin upload' using errcode = '42501';
  end if;

  select * into b from public.upload_batch
  where id = p_batch and status = 'uploading'
    and (v_role = 'admin' or uploaded_by = (select auth.uid()))
  for update;
  if not found then
    raise exception 'batch tidak ditemukan atau sudah ditutup';
  end if;

  select count(*), count(distinct order_id), coalesce(sum(commission_gmv), 0), min(order_date), max(order_date)
    into v_rows, v_orders, v_gmv, v_min, v_max
  from public.order_line where batch_id = p_batch;

  v_ok := (b.client_row_count is null or b.client_row_count = v_rows)
      and (b.client_gmv is null or abs(b.client_gmv - v_gmv) < 1);
  if not v_ok then
    v_err := format('Rekonsiliasi tidak cocok: file %s baris dan GMV %s, tersimpan %s baris dan GMV %s',
                    b.client_row_count, b.client_gmv, v_rows, v_gmv);
  end if;

  update public.upload_batch set
    row_count = v_rows, order_count = v_orders, total_gmv = v_gmv,
    period_start = v_min, period_end = v_max,
    status = case when v_ok then 'loaded' else 'failed' end,
    error = v_err, finished_at = now()
  where id = p_batch;

  return jsonb_build_object('ok', v_ok, 'row_count', v_rows, 'order_count', v_orders,
                            'total_gmv', v_gmv, 'period_start', v_min, 'period_end', v_max, 'error', v_err);
end;
$$;

-- =========================
-- Hitung ulang ringkasan harian (maks 7 hari per panggilan)
-- =========================
create function public.refresh_shop_perf_daily(p_source text, p_from date, p_to date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.user_role();
  v_n    integer;
begin
  if v_role is null or v_role not in ('admin', 'data') then
    raise exception 'tidak punya izin' using errcode = '42501';
  end if;
  if p_source not in ('MCN', 'TAP') then
    raise exception 'sumber tidak dikenal';
  end if;
  if p_to < p_from or p_to - p_from > 6 then
    raise exception 'rentang harus 1 sampai 7 hari';
  end if;

  delete from public.shop_perf_daily
  where source = p_source and day between p_from and p_to;

  insert into public.shop_perf_daily (
    platform, shop_code, source, day, order_count, line_count, gmv, gmv_settled, gmv_pending,
    gmv_ineligible, gmv_unpaid, agency_earnings, creator_earnings, refunded_lines, updated_at)
  select
    'tiktok', shop_code, source, order_date,
    count(distinct order_id), count(*), sum(commission_gmv),
    coalesce(sum(commission_gmv) filter (where settlement_status = 'Settled'), 0),
    coalesce(sum(commission_gmv) filter (where settlement_status = 'Pending'), 0),
    coalesce(sum(commission_gmv) filter (where settlement_status = 'Ineligible'), 0),
    coalesce(sum(commission_gmv) filter (where settlement_status = 'Unpaid by customer'), 0),
    sum(agency_earnings), sum(creator_earnings),
    count(*) filter (where refunded), now()
  from public.order_line
  where source = p_source and order_date between p_from and p_to
  group by shop_code, source, order_date;
  get diagnostics v_n = row_count;

  return v_n;
end;
$$;

revoke all on function public.ingest_order_chunk(uuid, jsonb) from public, anon;
revoke all on function public.finalize_upload(uuid) from public, anon;
revoke all on function public.refresh_shop_perf_daily(text, date, date) from public, anon;
grant execute on function public.ingest_order_chunk(uuid, jsonb) to authenticated;
grant execute on function public.finalize_upload(uuid) to authenticated;
grant execute on function public.refresh_shop_perf_daily(text, date, date) to authenticated;
