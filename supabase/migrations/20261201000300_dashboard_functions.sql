-- Fungsi baca untuk dashboard. SECURITY INVOKER: RLS tetap berlaku (hanya peran admin/data/viewer).

create function public.shop_ranking(p_source text, p_from date, p_to date, p_limit integer default 100)
returns table (
  shop_code        text,
  shop_name        text,
  order_count      bigint,
  gmv              numeric,
  gmv_settled      numeric,
  gmv_pending      numeric,
  gmv_ineligible   numeric,
  gmv_unpaid       numeric,
  agency_earnings  numeric,
  creator_earnings numeric
)
language sql
stable
set search_path = ''
as $$
  select d.shop_code, s.shop_name,
         sum(d.order_count)::bigint, sum(d.gmv), sum(d.gmv_settled), sum(d.gmv_pending),
         sum(d.gmv_ineligible), sum(d.gmv_unpaid), sum(d.agency_earnings), sum(d.creator_earnings)
  from public.shop_perf_daily d
  left join public.shop s on s.platform = d.platform and s.shop_code = d.shop_code
  where d.source = p_source and d.day between p_from and p_to
  group by d.shop_code, s.shop_name
  order by sum(d.gmv) desc
  limit least(greatest(p_limit, 1), 1000)
$$;

create function public.daily_totals(p_source text, p_from date, p_to date)
returns table (day date, shop_count bigint, order_count bigint, line_count bigint, gmv numeric)
language sql
stable
set search_path = ''
as $$
  select d.day, count(*)::bigint, sum(d.order_count)::bigint, sum(d.line_count)::bigint, sum(d.gmv)
  from public.shop_perf_daily d
  where d.source = p_source and d.day between p_from and p_to
  group by d.day
  order by d.day
$$;

create function public.data_range(p_source text)
returns table (min_day date, max_day date)
language sql
stable
set search_path = ''
as $$
  select min(d.day), max(d.day) from public.shop_perf_daily d where d.source = p_source
$$;

revoke all on function public.shop_ranking(text, date, date, integer) from public, anon;
revoke all on function public.daily_totals(text, date, date) from public, anon;
revoke all on function public.data_range(text) from public, anon;
grant execute on function public.shop_ranking(text, date, date, integer) to authenticated;
grant execute on function public.daily_totals(text, date, date) to authenticated;
grant execute on function public.data_range(text) to authenticated;
