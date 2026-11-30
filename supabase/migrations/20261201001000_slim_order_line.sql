-- Merampingkan order_line agar muat di paket gratis (500 MB) dan menyimpan baris mentah hanya 31 hari.
-- Ukuran per baris turun dari 462 byte menjadi ±219 byte (diukur): ID jadi bigint, kategori jadi kode (kamus),
-- kolom yang belum dipakai dibuang. Ringkasan harian per toko tetap disimpan selamanya.
-- Tabel lama diganti nama dulu (order_line_old) dan dihapus setelah tabel baru lolos uji.

-- Kamus label -> kode kecil
create table public.dict (
  kind  text not null,
  label text not null,
  id    smallint not null,
  primary key (kind, label),
  unique (kind, id)
);
insert into public.dict (kind, label, id) values
  ('source', 'MCN', 1), ('source', 'TAP', 2),
  ('order_type', 'Affiliate order', 1), ('order_type', 'Shop ads order', 2),
  ('content_type', 'Livestream', 1), ('content_type', 'Video', 2), ('content_type', 'Showcase', 3),
  ('content_type', 'External Traffic Program', 4),
  ('settlement_status', 'Settled', 1), ('settlement_status', 'Pending', 2), ('settlement_status', 'Ineligible', 3),
  ('settlement_status', 'Unpaid by customer', 4), ('settlement_status', 'Frozen', 5);
alter table public.dict enable row level security;
create policy dict_read on public.dict for select to authenticated
  using ((select private.user_role()) in ('admin', 'data', 'viewer'));
grant select on public.dict to authenticated;
grant all on public.dict to service_role;
revoke all on public.dict from anon;

-- Ganti tabel
alter table public.order_line rename to order_line_old;
alter index order_line_pkey rename to order_line_old_pkey;
alter index order_line_shop_date_idx rename to order_line_old_shop_date_idx;
alter index order_line_date_idx rename to order_line_old_date_idx;
alter index order_line_batch_idx rename to order_line_old_batch_idx;

create table public.order_line (
  source            smallint not null,
  order_id          bigint not null,
  sku_id            bigint not null,
  product_id        bigint not null,
  shop_code         text not null,
  creator_username  text,
  order_type        smallint,
  content_type      smallint,
  settlement_status smallint not null,
  refunded          boolean not null default false,
  price             integer,
  quantity          integer,
  commission_gmv    integer not null default 0,
  agency_earnings   integer,
  creator_earnings  integer,
  time_created      timestamp not null,
  order_date        date generated always as (time_created::date) stored,
  primary key (source, order_id, sku_id)
);
comment on table public.order_line is 'Baris order mentah, hanya 31 hari terakhir (lihat purge_order_lines). Kategori disimpan sebagai kode; label ada di public.dict dan view order_line_v.';
create index order_line_shop_date_idx on public.order_line (shop_code, order_date);
create index order_line_date_idx on public.order_line (order_date);

alter table public.order_line enable row level security;
create policy order_line_read on public.order_line for select to authenticated
  using ((select private.user_role()) in ('admin', 'data', 'viewer'));
grant select on public.order_line to authenticated;
grant all on public.order_line to service_role;
revoke all on public.order_line from anon;

-- View berlabel (RLS tabel dasar tetap berlaku)
create view public.order_line_v with (security_invoker = true) as
select s.label  as source,
       o.order_id::text   as order_id,
       o.sku_id::text     as sku_id,
       o.product_id::text as product_id,
       o.shop_code, o.creator_username,
       ot.label as order_type,
       ct.label as content_type,
       st.label as settlement_status,
       o.refunded, o.price, o.quantity, o.commission_gmv, o.agency_earnings, o.creator_earnings,
       o.time_created, o.order_date
from public.order_line o
join public.dict s  on s.kind = 'source' and s.id = o.source
left join public.dict ot on ot.kind = 'order_type' and ot.id = o.order_type
left join public.dict ct on ct.kind = 'content_type' and ct.id = o.content_type
join public.dict st on st.kind = 'settlement_status' and st.id = o.settlement_status;
grant select on public.order_line_v to authenticated;
grant all on public.order_line_v to service_role;
revoke all on public.order_line_v from anon;

-- Ingest
create or replace function public.ingest_order_chunk(p_batch uuid, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.user_role();
  v_src  text;
  v_sid  smallint;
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
  select id into v_sid from public.dict where kind = 'source' and label = v_src;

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
    quantity text, commission_gmv text, agency_earnings text, creator_earnings text,
    time_created text)
  order by r.order_id, r.sku_id, r.time_created desc;

  select count(*) into v_bad from pg_temp._src
  where coalesce(order_id, '') !~ '^[0-9]{1,19}$' or coalesce(sku_id, '') !~ '^[0-9]{1,19}$'
     or coalesce(product_id, '') !~ '^[0-9]{1,19}$'
     or coalesce(shop_code, '') = '' or coalesce(settlement_status, '') = ''
     or coalesce(time_created, '') = '';
  if v_bad > 0 then
    raise exception '% baris tidak valid (ID harus angka; toko, status, dan waktu wajib)', v_bad;
  end if;

  -- label baru masuk kamus
  insert into public.dict (kind, label, id)
  select x.kind, x.label,
         (select coalesce(max(d.id), 0) from public.dict d where d.kind = x.kind)
           + row_number() over (partition by x.kind order by x.label)
  from (
    select 'order_type' as kind, order_type as label from pg_temp._src where coalesce(order_type, '') <> ''
    union select 'content_type', content_type from pg_temp._src where coalesce(content_type, '') <> ''
    union select 'settlement_status', settlement_status from pg_temp._src
  ) x
  where not exists (select 1 from public.dict d where d.kind = x.kind and d.label = x.label)
  on conflict do nothing;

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
    settlement_status, refunded, price, quantity, commission_gmv, agency_earnings, creator_earnings, time_created)
  select
    v_sid, s.order_id::bigint, s.sku_id::bigint, s.product_id::bigint, s.shop_code, nullif(s.creator_username, ''),
    ot.id, ct.id, st.id, lower(coalesce(s.refunded, '')) in ('yes', 'true'),
    nullif(s.price, '')::numeric::integer, nullif(s.quantity, '')::numeric::integer,
    coalesce(nullif(s.commission_gmv, '')::numeric, 0)::integer,
    nullif(s.agency_earnings, '')::numeric::integer, nullif(s.creator_earnings, '')::numeric::integer,
    s.time_created::timestamp
  from pg_temp._src s
  left join public.dict ot on ot.kind = 'order_type' and ot.label = s.order_type
  left join public.dict ct on ct.kind = 'content_type' and ct.label = s.content_type
  join public.dict st on st.kind = 'settlement_status' and st.label = s.settlement_status
  on conflict (source, order_id, sku_id) do update set
    product_id = excluded.product_id, shop_code = excluded.shop_code,
    creator_username = excluded.creator_username, order_type = excluded.order_type,
    content_type = excluded.content_type, settlement_status = excluded.settlement_status,
    refunded = excluded.refunded, price = excluded.price, quantity = excluded.quantity,
    commission_gmv = excluded.commission_gmv, agency_earnings = excluded.agency_earnings,
    creator_earnings = excluded.creator_earnings, time_created = excluded.time_created;
  get diagnostics v_n = row_count;

  update public.upload_batch set
    loaded_rows = loaded_rows + v_n,
    loaded_gmv  = loaded_gmv + (select coalesce(sum(nullif(commission_gmv, '')::numeric), 0) from pg_temp._src),
    min_day     = least(min_day, (select min(time_created::date) from pg_temp._src)),
    max_day     = greatest(max_day, (select max(time_created::date) from pg_temp._src))
  where id = p_batch;

  return v_n;
end;
$$;

-- Ringkasan harian: hanya menghapus hari yang masih punya baris mentah (hari yang sudah dibersihkan tetap utuh)
create or replace function public.refresh_shop_perf_daily(p_source text, p_from date, p_to date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role   text := private.user_role();
  v_n      integer;
  v_sid    smallint;
  v_settled smallint; v_pending smallint; v_inel smallint; v_unpaid smallint;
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

  select id into v_sid from public.dict where kind = 'source' and label = p_source;
  select id into v_settled from public.dict where kind = 'settlement_status' and label = 'Settled';
  select id into v_pending from public.dict where kind = 'settlement_status' and label = 'Pending';
  select id into v_inel    from public.dict where kind = 'settlement_status' and label = 'Ineligible';
  select id into v_unpaid  from public.dict where kind = 'settlement_status' and label = 'Unpaid by customer';

  delete from public.shop_perf_daily d
  where d.source = p_source and d.day between p_from and p_to
    and exists (select 1 from public.order_line o where o.source = v_sid and o.order_date = d.day);

  insert into public.shop_perf_daily (
    platform, shop_code, source, day, order_count, line_count, gmv, gmv_settled, gmv_pending,
    gmv_ineligible, gmv_unpaid, agency_earnings, creator_earnings, refunded_lines, updated_at)
  select
    'tiktok', o.shop_code, p_source, o.order_date,
    count(distinct o.order_id), count(*), sum(o.commission_gmv)::numeric,
    coalesce(sum(o.commission_gmv) filter (where o.settlement_status = v_settled), 0)::numeric,
    coalesce(sum(o.commission_gmv) filter (where o.settlement_status = v_pending), 0)::numeric,
    coalesce(sum(o.commission_gmv) filter (where o.settlement_status = v_inel), 0)::numeric,
    coalesce(sum(o.commission_gmv) filter (where o.settlement_status = v_unpaid), 0)::numeric,
    sum(o.agency_earnings)::numeric, sum(o.creator_earnings)::numeric,
    count(*) filter (where o.refunded), now()
  from public.order_line o
  where o.source = v_sid and o.order_date between p_from and p_to
  group by o.shop_code, o.order_date;
  get diagnostics v_n = row_count;

  return v_n;
end;
$$;

-- Peringkat (memakai view berlabel)
create or replace function public.product_ranking(
  p_source text, p_from date, p_to date, p_shop_code text default null, p_limit integer default 100
)
returns table (
  product_id text, product_name text, shop_code text, shop_name text,
  order_count bigint, quantity bigint, gmv numeric, gmv_settled numeric
)
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_to < p_from or p_to - p_from > 30 then
    raise exception 'rentang tanggal harus 1 sampai 31 hari';
  end if;
  return query
  select o.product_id, pr.product_name, o.shop_code, s.shop_name,
         count(distinct o.order_id)::bigint,
         coalesce(sum(o.quantity), 0)::bigint,
         sum(o.commission_gmv)::numeric,
         coalesce(sum(o.commission_gmv) filter (where o.settlement_status = 'Settled'), 0)::numeric
  from public.order_line_v o
  left join public.product pr on pr.platform = 'tiktok' and pr.product_id = o.product_id
  left join public.shop s on s.platform = 'tiktok' and s.shop_code = o.shop_code
  where o.source = p_source
    and o.order_date between p_from and p_to
    and (p_shop_code is null or o.shop_code = p_shop_code)
  group by o.product_id, pr.product_name, o.shop_code, s.shop_name
  order by sum(o.commission_gmv) desc
  limit least(greatest(p_limit, 1), 1000);
end;
$$;

create or replace function public.creator_ranking(p_source text, p_from date, p_to date, p_limit integer default 100)
returns table (
  creator_username text, order_count bigint, shop_count bigint, product_count bigint,
  gmv numeric, gmv_settled numeric, livestream_gmv numeric, agency_earnings numeric, creator_earnings numeric
)
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_to < p_from or p_to - p_from > 30 then
    raise exception 'rentang tanggal harus 1 sampai 31 hari';
  end if;
  return query
  select o.creator_username,
         count(distinct o.order_id)::bigint,
         count(distinct o.shop_code)::bigint,
         count(distinct o.product_id)::bigint,
         sum(o.commission_gmv)::numeric,
         coalesce(sum(o.commission_gmv) filter (where o.settlement_status = 'Settled'), 0)::numeric,
         coalesce(sum(o.commission_gmv) filter (where o.content_type = 'Livestream'), 0)::numeric,
         sum(o.agency_earnings)::numeric,
         sum(o.creator_earnings)::numeric
  from public.order_line_v o
  where o.source = p_source and o.order_date between p_from and p_to and o.creator_username is not null
  group by o.creator_username
  order by sum(o.commission_gmv) desc
  limit least(greatest(p_limit, 1), 1000);
end;
$$;

-- Rentang baris mentah yang tersedia
create function public.raw_range()
returns table (min_day date, max_day date)
language sql
stable
set search_path = ''
as $$
  select min(o.order_date), max(o.order_date) from public.order_line o
$$;

-- Pembersihan: hapus baris mentah yang lebih tua dari p_keep_days hari (dihitung dari tanggal order terbaru),
-- paling banyak p_batch_days hari per panggilan. Ringkasan harian tidak disentuh.
create function public.purge_order_lines(p_keep_days integer default 31, p_batch_days integer default 3)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.user_role();
  v_min  date;
  v_max  date;
  v_cut  date;
  v_to   date;
  v_n    integer := 0;
begin
  if v_role is null or v_role not in ('admin', 'data') then
    raise exception 'tidak punya izin' using errcode = '42501';
  end if;
  if p_keep_days < 7 then
    raise exception 'p_keep_days minimal 7';
  end if;

  select min(order_date), max(order_date) into v_min, v_max from public.order_line;
  if v_max is null then
    return jsonb_build_object('dihapus', 0, 'selesai', true);
  end if;

  v_cut := v_max - (p_keep_days - 1);
  if v_min >= v_cut then
    return jsonb_build_object('dihapus', 0, 'selesai', true, 'hari_pertama_dipertahankan', v_cut);
  end if;

  v_to := least(v_cut, v_min + greatest(p_batch_days, 1));
  delete from public.order_line where order_date < v_to;
  get diagnostics v_n = row_count;

  return jsonb_build_object('dihapus', v_n, 'selesai', v_to >= v_cut, 'hari_pertama_dipertahankan', v_cut);
end;
$$;

revoke all on function public.raw_range() from public, anon;
revoke all on function public.purge_order_lines(integer, integer) from public, anon;
grant execute on function public.raw_range() to authenticated;
grant execute on function public.purge_order_lines(integer, integer) to authenticated;
