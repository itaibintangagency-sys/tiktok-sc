-- Peringkat brand dan ringkasan pemetaan. SECURITY INVOKER: RLS tetap berlaku.
-- Toko yang belum dipetakan dihitung sebagai "brand" sendiri (satu toko = satu brand), sesuai keputusan awal.

create function public.brand_ranking(p_source text, p_from date, p_to date, p_limit integer default 200)
returns table (
  brand_key        text,
  brand_name       text,
  mapped           boolean,
  shop_count       bigint,
  order_count      bigint,
  gmv              numeric,
  gmv_settled      numeric,
  agency_earnings  numeric
)
language sql
stable
set search_path = ''
as $$
  select coalesce(b.id::text, 'toko:' || d.shop_code),
         coalesce(max(b.name), max(s.shop_name), max(d.shop_code)),
         bool_or(b.id is not null),
         count(distinct d.shop_code),
         sum(d.order_count)::bigint,
         sum(d.gmv),
         sum(d.gmv_settled),
         sum(d.agency_earnings)
  from public.shop_perf_daily d
  left join public.shop s on s.platform = d.platform and s.shop_code = d.shop_code
  left join public.brand b on b.id = s.brand_id
  where d.source = p_source and d.day between p_from and p_to
  group by coalesce(b.id::text, 'toko:' || d.shop_code)
  order by sum(d.gmv) desc
  limit least(greatest(p_limit, 1), 1000)
$$;

create function public.brand_summary()
returns table (id uuid, name text, shop_count bigint)
language sql
stable
set search_path = ''
as $$
  select b.id, b.name, count(s.shop_code)
  from public.brand b
  left join public.shop s on s.brand_id = b.id
  group by b.id, b.name
  order by count(s.shop_code) desc, b.name
$$;

revoke all on function public.brand_ranking(text, date, date, integer) from public, anon;
revoke all on function public.brand_summary() from public, anon;
grant execute on function public.brand_ranking(text, date, date, integer) to authenticated;
grant execute on function public.brand_summary() to authenticated;
