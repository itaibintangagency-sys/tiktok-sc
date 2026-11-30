-- Tabel campaign, produk campaign, dan kontak seller (diisi oleh workflow n8n; baca lewat RLS).
-- Kontak (email/WhatsApp) adalah data pribadi: hanya admin yang boleh membaca.

-- Pelengkap untuk katalog produk dan toko
alter table public.product
  add column rating        numeric(3, 1),
  add column sales_count   integer,
  add column enrich_error  text;
alter table public.shop
  add column seller_id text;
comment on column public.shop.seller_id is 'ID seller/brand dari Partner Center (kolom "ID Toko" di sheet DB_TIKTOK_TAPIN).';

create table public.campaign (
  platform       text not null default 'tiktok' check (platform in ('tiktok', 'shopee')),
  campaign_id    text not null,
  name           text,
  promo_start    date,
  promo_end      date,
  active         boolean not null default true,
  last_synced_at timestamptz,
  created_at     timestamptz not null default now(),
  primary key (platform, campaign_id)
);
comment on column public.campaign.active is 'Hanya campaign aktif yang ditarik oleh workflow terjadwal.';

create table public.campaign_product (
  platform              text not null default 'tiktok',
  campaign_id           text not null,
  product_id            text not null,
  status                text not null
                        check (status in ('Pending', 'Approved', 'Rejected', 'Pending closed', 'Closed')),
  product_name          text,
  price_min             numeric(18, 2),
  price_max             numeric(18, 2),
  shop_name             text,
  shop_code             text,
  seller_id             text,
  registered_commission numeric(8, 6),
  open_plan             numeric(8, 6),
  availability          text check (availability in ('Available', 'Unavailable')),
  image_url             text,
  first_seen_at         timestamptz not null default now(),
  synced_at             timestamptz not null default now(),
  primary key (platform, campaign_id, product_id),
  foreign key (platform, campaign_id) references public.campaign (platform, campaign_id) on delete cascade
);
create index campaign_product_product_idx on public.campaign_product (platform, product_id);
create index campaign_product_shop_idx on public.campaign_product (platform, shop_code);

create table public.campaign_product_contact (
  platform    text not null default 'tiktok',
  campaign_id text not null,
  product_id  text not null,
  seller_id   text,
  email       text,
  whatsapp    text,
  updated_at  timestamptz not null default now(),
  primary key (platform, campaign_id, product_id),
  foreign key (platform, campaign_id, product_id)
    references public.campaign_product (platform, campaign_id, product_id) on delete cascade
);

-- RLS
alter table public.campaign enable row level security;
alter table public.campaign_product enable row level security;
alter table public.campaign_product_contact enable row level security;

create policy campaign_read on public.campaign for select to authenticated
  using ((select private.user_role()) in ('admin', 'data', 'viewer'));
create policy campaign_write on public.campaign for all to authenticated
  using ((select private.user_role()) in ('admin', 'data'))
  with check ((select private.user_role()) in ('admin', 'data'));

create policy campaign_product_read on public.campaign_product for select to authenticated
  using ((select private.user_role()) in ('admin', 'data', 'viewer'));

create policy campaign_product_contact_read on public.campaign_product_contact for select to authenticated
  using ((select private.user_role()) = 'admin');

-- Hak akses dasar (RLS membatasi baris). Penulisan produk/kontak hanya oleh service_role (n8n).
grant select on public.campaign, public.campaign_product, public.campaign_product_contact to authenticated;
grant insert, update, delete on public.campaign to authenticated;
grant all on public.campaign, public.campaign_product, public.campaign_product_contact to service_role;
revoke all on public.campaign, public.campaign_product, public.campaign_product_contact from anon;
