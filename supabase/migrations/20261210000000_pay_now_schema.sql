-- Pay Now: tenant-isolated core schema. Apply with Supabase migrations.
create extension if not exists pgcrypto;
create table if not exists public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 store_name text not null default 'Minha Loja',
 email text,
 phone text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.merchant_integrations (
 merchant_id uuid primary key references auth.users(id) on delete cascade,
 pay_merchant_id text,
 pay_wallet_id text,
 pay_api_key text,
 pay_webhook_secret text,
 pushcut_url text,
 pushcut_enabled boolean not null default false,
 paystack_public_key text,
 paystack_secret_key text,
 updated_at timestamptz not null default now()
);
create table if not exists public.products (
 id uuid primary key default gen_random_uuid(),
 merchant_id uuid not null references auth.users(id) on delete cascade,
 name text not null,
 description text,
 slug text not null unique,
 currency text not null check(currency in ('MZN','ZAR','USD','NGN')),
 price numeric(12,2) not null check(price > 0 and price <= 10000000),
 image_url text,
 banner_url text,
 checkout_language text not null default 'pt',
 mzn_provider text,
 redirect_url text,
 delivery_url text,
 countdown_minutes integer,
 recovery_enabled boolean not null default false,
 is_active boolean not null default true,
 created_at timestamptz not null default now()
);
create table if not exists public.order_bumps (
 id uuid primary key default gen_random_uuid(),
 merchant_id uuid not null references auth.users(id) on delete cascade,
 product_id uuid not null references public.products(id) on delete cascade,
 name text not null,
 price numeric(12,2) not null check(price > 0),
 created_at timestamptz not null default now()
);
create table if not exists public.customers (
 id uuid primary key default gen_random_uuid(),
 merchant_id uuid not null references auth.users(id) on delete cascade,
 name text not null,
 email text not null,
 phone text,
 total_spent numeric(14,2) not null default 0,
 purchases integer not null default 0,
 created_at timestamptz not null default now(),
 unique(merchant_id,email)
);
create table if not exists public.orders (
 id uuid primary key default gen_random_uuid(),
 merchant_id uuid not null references auth.users(id) on delete cascade,
 product_id uuid not null references public.products(id),
 customer_id uuid references public.customers(id),
 reference text unique,
 idempotency_key text not null,
 method text not null,
 currency text not null,
 amount numeric(12,2) not null,
 fee numeric(12,2) not null default 0,
 net numeric(12,2) not null default 0,
 state text not null default 'created',
 checkout_url text,
 bumps jsonb not null default '[]',
 customer_name text not null,
 customer_email text not null,
 customer_contact text,
 paid_at timestamptz,
 created_at timestamptz not null default now(),
 unique(merchant_id,idempotency_key)
);
create table if not exists public.payouts (
 id uuid primary key default gen_random_uuid(),
 merchant_id uuid not null references auth.users(id) on delete cascade,
 pay_reference text,
 amount numeric(12,2) not null check(amount >= 1000),
 state text not null default 'pending_manual_approval',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.webhook_events (
 id uuid primary key default gen_random_uuid(),
 event_id text not null unique,
 event text not null,
 payload jsonb not null,
 received_at timestamptz not null default now()
);
create table if not exists public.notification_settings (
 merchant_id uuid primary key references auth.users(id) on delete cascade,
 title text not null default '💰 VENDA REALIZADA from Pay Now',
 body text not null default 'Você recebeu {amount}',
 monthly_goal numeric(14,2) not null default 100000
);
create table if not exists public.notification_logs (
 id uuid primary key default gen_random_uuid(),
 merchant_id uuid not null references auth.users(id) on delete cascade,
 destination text,
 status_code integer,
 error text,
 created_at timestamptz not null default now()
);
create index if not exists products_merchant_idx on public.products(merchant_id);
create index if not exists orders_merchant_created_idx on public.orders(merchant_id,created_at desc);
create index if not exists orders_state_idx on public.orders(state);
create index if not exists customers_merchant_idx on public.customers(merchant_id);
alter table public.profiles enable row level security;
alter table public.merchant_integrations enable row level security;
alter table public.products enable row level security;
alter table public.order_bumps enable row level security;
alter table public.customers enable row level security;
alter table public.orders enable row level security;
alter table public.payouts enable row level security;
alter table public.webhook_events enable row level security;
alter table public.notification_settings enable row level security;
alter table public.notification_logs enable row level security;
-- Merchant-owned records are scoped to the authenticated user.
do $$ declare t text; begin
 foreach t in array array['products','order_bumps','customers','orders','payouts','notification_settings','notification_logs'] loop
  execute format('drop policy if exists merchant_isolation on public.%I',t);
  execute format('create policy merchant_isolation on public.%I for all using (merchant_id = auth.uid()) with check (merchant_id = auth.uid())',t);
 end loop;
end $$;
-- Secrets are deliberately not readable or writable from browser sessions.
drop policy if exists no_client_secrets on public.merchant_integrations;
create policy no_client_secrets on public.merchant_integrations for select using (false);
create policy no_client_secret_writes on public.merchant_integrations for all using (false) with check (false);
-- Webhook events are service-role only.
drop policy if exists webhook_service_only on public.webhook_events;
create policy webhook_service_only on public.webhook_events for all using (false) with check (false);
-- Public checkout may read active product metadata and bumps only.
drop policy if exists public_active_product_read on public.products;
create policy public_active_product_read on public.products for select using (is_active = true);
drop policy if exists public_active_bump_read on public.order_bumps;
create policy public_active_bump_read on public.order_bumps for select using (
 exists(select 1 from public.products p where p.id=product_id and p.is_active=true)
);

-- Profiles are keyed by auth.users.id (not merchant_id).
drop policy if exists merchant_isolation on public.profiles;
drop policy if exists profiles_select_own on public.profiles;
drop policy if exists profiles_insert_own on public.profiles;
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_select_own on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_insert_own on public.profiles for insert to authenticated with check (id = auth.uid());
create policy profiles_update_own on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Create the merchant profile automatically when a Supabase Auth user registers.
create or replace function public.handle_new_paynow_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, store_name, email, phone)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'store_name'), ''), 'Minha Loja'),
    new.email,
    nullif(trim(new.raw_user_meta_data ->> 'phone'), '')
  )
  on conflict (id) do update set
    email = excluded.email,
    store_name = excluded.store_name,
    phone = excluded.phone;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_paynow on auth.users;
create trigger on_auth_user_created_paynow
after insert on auth.users
for each row execute procedure public.handle_new_paynow_user();
