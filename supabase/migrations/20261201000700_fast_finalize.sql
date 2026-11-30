-- Upload besar (>270 ribu baris) gagal menutup batch karena menghitung order unik di server melewati
-- batas waktu pernyataan API (8 detik). Order unik kini dihitung di browser (client_order_count) dan
-- penutupan batch hanya menghitung baris dan GMV, yang jauh lebih ringan.

alter table public.upload_batch add column client_order_count integer;
comment on column public.upload_batch.client_order_count is 'Jumlah order unik menurut file (dihitung di browser). Dipakai sebagai order_count.';

create or replace function public.finalize_upload(p_batch uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role   text := private.user_role();
  b        public.upload_batch%rowtype;
  v_rows   integer;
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

  select count(*), coalesce(sum(commission_gmv), 0), min(order_date), max(order_date)
    into v_rows, v_gmv, v_min, v_max
  from public.order_line where batch_id = p_batch;

  v_ok := (b.client_row_count is null or b.client_row_count = v_rows)
      and (b.client_gmv is null or abs(b.client_gmv - v_gmv) < 1);
  if not v_ok then
    v_err := format('Rekonsiliasi tidak cocok: file %s baris dan GMV %s, tersimpan %s baris dan GMV %s',
                    b.client_row_count, b.client_gmv, v_rows, v_gmv);
  end if;

  update public.upload_batch set
    row_count = v_rows, order_count = b.client_order_count, total_gmv = v_gmv,
    period_start = v_min, period_end = v_max,
    status = case when v_ok then 'loaded' else 'failed' end,
    error = v_err, finished_at = now()
  where id = p_batch;

  return jsonb_build_object('ok', v_ok, 'row_count', v_rows, 'order_count', b.client_order_count,
                            'total_gmv', v_gmv, 'period_start', v_min, 'period_end', v_max, 'error', v_err);
end;
$$;
