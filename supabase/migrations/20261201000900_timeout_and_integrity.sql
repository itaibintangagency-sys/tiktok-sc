-- Batas waktu pernyataan untuk pengguna login dinaikkan dari 8 detik menjadi 30 detik, supaya langkah
-- berat (ringkasan harian, penutupan batch) tidak dibatalkan oleh batas API. Diuji lewat REST: panggilan
-- 10 detik gagal pada batas 3 detik dan berhasil setelah batas peran dinaikkan.
alter role authenticated set statement_timeout = '30s';
notify pgrst, 'reload config';

-- Pemeriksaan satu klik: bandingkan baris dan GMV tiap batch dengan ringkasan harian untuk periodenya.
create or replace function public.integrity_report()
returns table (
  file_name       text,
  source          text,
  period_start    date,
  period_end      date,
  rows_batch      integer,
  rows_summary    bigint,
  gmv_batch       numeric,
  gmv_summary     numeric,
  ok              boolean
)
language sql
stable
set search_path = ''
as $$
  select b.file_name, b.source, b.period_start, b.period_end, b.row_count,
         coalesce(s.rows, 0), b.total_gmv, coalesce(s.gmv, 0),
         (b.row_count = coalesce(s.rows, 0) and abs(b.total_gmv - coalesce(s.gmv, 0)) < 1)
  from public.upload_batch b
  left join lateral (
    select sum(d.line_count) as rows, sum(d.gmv) as gmv
    from public.shop_perf_daily d
    where d.source = b.source and d.day between b.period_start and b.period_end
  ) s on true
  where b.status = 'loaded' and b.period_start is not null
  order by b.source, b.period_start
$$;

revoke all on function public.integrity_report() from public, anon;
grant execute on function public.integrity_report() to authenticated;
