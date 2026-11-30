-- Penutupan batch tidak lagi memindai order_line. File 529 ribu baris masih melewati batas 8 detik karena
-- pemindaian membaca ±48 ribu halaman dari disk. Jumlah baris, GMV, dan rentang tanggal kini dijumlahkan
-- per potongan saat ingest, sehingga finalize_upload bekerja dalam waktu tetap (O(1)).

alter table public.upload_batch
  add column loaded_rows integer not null default 0,
  add column loaded_gmv  numeric(20, 2) not null default 0,
  add column min_day     date,
  add column max_day     date;
comment on column public.upload_batch.loaded_rows is 'Jumlah baris yang ditulis ingest_order_chunk untuk batch ini (dijumlahkan per potongan).';

create or replace function public.ingest_order_chunk(p_batch uuid, p_rows jsonb)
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

  update public.upload_batch set
    loaded_rows = loaded_rows + v_n,
    loaded_gmv  = loaded_gmv + (select coalesce(sum(nullif(commission_gmv, '')::numeric), 0) from pg_temp._src),
    min_day     = least(min_day, (select min(time_created::date) from pg_temp._src)),
    max_day     = greatest(max_day, (select max(time_created::date) from pg_temp._src))
  where id = p_batch;

  return v_n;
end;
$$;

create or replace function public.finalize_upload(p_batch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.user_role();
  b      public.upload_batch%rowtype;
  v_ok   boolean;
  v_err  text;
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

  v_ok := (b.client_row_count is null or b.client_row_count = b.loaded_rows)
      and (b.client_gmv is null or abs(b.client_gmv - b.loaded_gmv) < 1);
  if not v_ok then
    v_err := format('Rekonsiliasi tidak cocok: file %s baris dan GMV %s, tersimpan %s baris dan GMV %s',
                    b.client_row_count, b.client_gmv, b.loaded_rows, b.loaded_gmv);
  end if;

  update public.upload_batch set
    row_count = b.loaded_rows, order_count = b.client_order_count, total_gmv = b.loaded_gmv,
    period_start = b.min_day, period_end = b.max_day,
    status = case when v_ok then 'loaded' else 'failed' end,
    error = v_err, finished_at = now()
  where id = p_batch;

  return jsonb_build_object('ok', v_ok, 'row_count', b.loaded_rows, 'order_count', b.client_order_count,
                            'total_gmv', b.loaded_gmv, 'period_start', b.min_day, 'period_end', b.max_day, 'error', v_err);
end;
$$;
