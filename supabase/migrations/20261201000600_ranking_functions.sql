-- Peringkat produk dan kreator dari order_line. SECURITY INVOKER: RLS tetap berlaku.
-- Rentang dibatasi 31 hari supaya tidak melewati batas waktu pernyataan API (8 detik).

create function public.product_ranking(
  p_source text, p_from date, p_to date, p_shop_code text default null, p_limit integer default 100
)
returns table (
  product_id    text,
  product_name  text,
  shop_code     text,
  shop_name     text,
  order_count   bigint,
  quantity      bigint,
  gmv           numeric,
  gmv_settled   numeric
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
         sum(o.commission_gmv),
         coalesce(sum(o.commission_gmv) filter (where o.settlement_status = 'Settled'), 0)
  from public.order_line o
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

create function public.creator_ranking(p_source text, p_from date, p_to date, p_limit integer default 100)
returns table (
  creator_username text,
  order_count      bigint,
  shop_count       bigint,
  product_count    bigint,
  gmv              numeric,
  gmv_settled      numeric,
  livestream_gmv   numeric,
  agency_earnings  numeric,
  creator_earnings numeric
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
         sum(o.commission_gmv),
         coalesce(sum(o.commission_gmv) filter (where o.settlement_status = 'Settled'), 0),
         coalesce(sum(o.commission_gmv) filter (where o.content_type = 'Livestream'), 0),
         sum(o.agency_earnings),
         sum(o.creator_earnings)
  from public.order_line o
  where o.source = p_source and o.order_date between p_from and p_to and o.creator_username is not null
  group by o.creator_username
  order by sum(o.commission_gmv) desc
  limit least(greatest(p_limit, 1), 1000);
end;
$$;

revoke all on function public.product_ranking(text, date, date, text, integer) from public, anon;
revoke all on function public.creator_ranking(text, date, date, integer) from public, anon;
grant execute on function public.product_ranking(text, date, date, text, integer) to authenticated;
grant execute on function public.creator_ranking(text, date, date, integer) to authenticated;
