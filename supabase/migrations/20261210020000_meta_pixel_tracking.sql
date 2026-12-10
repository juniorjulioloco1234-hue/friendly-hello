-- Pay Now Meta Pixel and Conversions API tracking.
create extension if not exists pgcrypto;

alter table public.products add column if not exists pixel_id text;
alter table public.orders add column if not exists event_source_url text;

-- Keep the Conversions API token in the existing server-only secret store.
create table if not exists public.merchant_secrets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pay_api_key text,
  pay_webhook_secret text,
  pushcut_url text,
  meta_access_token text,
  updated_at timestamptz not null default now()
);
alter table public.merchant_secrets add column if not exists meta_access_token text;
alter table public.merchant_secrets enable row level security;
revoke all on public.merchant_secrets from anon, authenticated;
grant all on public.merchant_secrets to service_role;

create table if not exists public.pixel_settings (
  merchant_id uuid primary key references auth.users(id) on delete cascade,
  pixel_id text not null default '',
  enabled_events jsonb not null default '{"PageView":true,"InitiateCheckout":true,"Purchase":true}'::jsonb,
  test_event_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.pixel_settings enable row level security;
drop policy if exists pixel_settings_owner_all on public.pixel_settings;
create policy pixel_settings_owner_all on public.pixel_settings
  for all to authenticated using (merchant_id=auth.uid()) with check (merchant_id=auth.uid());
grant select,insert,update,delete on public.pixel_settings to authenticated;

create table if not exists public.pixel_event_log (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references auth.users(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  event_name text not null,
  event_id text,
  status text not null default 'processing' check(status in ('processing','ok','error')),
  error text,
  created_at timestamptz not null default now()
);
create index if not exists pixel_event_log_merchant_created_idx on public.pixel_event_log(merchant_id,created_at desc);
create unique index if not exists pixel_event_log_purchase_order_uidx
  on public.pixel_event_log(order_id,event_name) where order_id is not null and event_name='Purchase';
alter table public.pixel_event_log enable row level security;
drop policy if exists pixel_event_log_owner_all on public.pixel_event_log;
create policy pixel_event_log_owner_all on public.pixel_event_log
  for all to authenticated using (merchant_id=auth.uid()) with check (merchant_id=auth.uid());
grant select,insert,update,delete on public.pixel_event_log to authenticated;
grant all on public.pixel_settings, public.pixel_event_log to service_role;

-- Public checkout can retrieve only the public Pixel ID and event switches.
create or replace function public.get_checkout_pixel(p_slug text)
returns table(product_pixel_id text, merchant_pixel_id text, enabled_events jsonb)
language sql
stable
security definer
set search_path=public
as $$
  select p.pixel_id, ps.pixel_id, coalesce(ps.enabled_events,'{"PageView":true,"InitiateCheckout":true,"Purchase":true}'::jsonb)
  from public.products p
  left join public.pixel_settings ps on ps.merchant_id=p.merchant_id
  where p.slug=p_slug and p.is_active=true
  limit 1;
$$;
revoke all on function public.get_checkout_pixel(text) from public;
grant execute on function public.get_checkout_pixel(text) to anon,authenticated;
